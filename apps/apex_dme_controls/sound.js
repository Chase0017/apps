'use strict';
/**
 * sound.js - iDrive's own Engine sound setting, used as a burble switch (Chase: on an MHD tune "Reduced" stops the
 * burbles, "Sporty" and "Depending on driving mode" bring them back).
 *
 * The signal names come from the car's own list (Light Controls, Car signals, Chase's photos of Dec 25 2026):
 *   de.bmw.powertrain.enginesound.EngineSoundConfiguration . operationIndividualizationEngineSound   field, r w
 *   de.bmw.infotainment.vehicle.VSGSwitch . personalizationASD                                       field, r w (only read here)
 * What a value looks like is not published, so nothing is guessed: the driver picks each choice in iDrive once and
 * saves what the car reports for it (Settings, Burble). Only a value the car itself gave is ever written back, only on
 * a press, and the page shows what the car reads afterwards, not what was asked for.
 *
 * Plain Node 8.
 */
const fs = require('fs');
const path = require('path');

const IFACE = 'de.bmw.powertrain.enginesound.EngineSoundConfiguration', FIELD = 'operationIndividualizationEngineSound';
const ASD_IFACE = 'de.bmw.infotainment.vehicle.VSGSwitch', ASD_FIELD = 'personalizationASD';
const CATALOG = '/etc/oap/someip/someip-interfaces.json';
const CHOICES = [['reduced', 'Reduced'], ['sport', 'Sporty'], ['auto', 'Depending on driving mode']];
const NAME = { reduced: 'Reduced', sport: 'Sporty', auto: 'Driving mode' };
const READ_MS = 5000, CHECK = [300, 700, 1500, 2500];     // after a write: read back after each of these

/** The same value always gives the same text, whatever the order of its parts. */
function key(v) {
    if (Array.isArray(v)) return '[' + v.map(key).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => k + ':' + key(v[k])).join(',') + '}';
    return String(JSON.stringify(v));
}
const errText = (e) => String((e && e.message) || e);

class Sound {
    constructor(ctx, opts) {
        opts = opts || {};
        this.ctx = ctx; this.log = ctx.log;
        this.file = path.join(ctx.dataDir || '.', 'engine_sound.json');
        this.catalog = opts.catalog || CATALOG;
        this.sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.learned = {};
        try { const o = JSON.parse(fs.readFileSync(this.file, 'utf8')); CHOICES.forEach((c) => { if (o && o[c[0]] !== undefined) this.learned[c[0]] = o[c[0]]; }); } catch (e) { /* not set up yet */ }
        this.main = { iface: IFACE, field: FIELD, p: null, up: false, value: undefined, error: 'not asked yet' };
        this.asd = { iface: ASD_IFACE, field: ASD_FIELD, p: null, up: false, value: undefined, error: 'not asked yet' };
        this.pending = null; this.note = null; this.warn = false;
    }
    kick() { if (this.onChange) this.onChange(); }

    async start() {
        let ids = {};
        try { ids = JSON.parse(await new Promise((res, rej) => fs.readFile(this.catalog, 'utf8', (e, s) => (e ? rej(e) : res(s))))).instanceIDs || {}; } catch (e) { this.log.warn('engine sound: signal list: ' + errText(e)); }
        // what the build left out because this head unit's installer would refuse the app with it (kit/tools/build.py)
        let left = [];
        try { left = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, 'kit', 'missing-interfaces.json'), 'utf8'))); } catch (e) { /* nothing */ }
        for (const s of [this.main, this.asd]) {
            const gone = left.find((k) => k.indexOf(s.iface) === 0);
            if (gone) { s.error = 'left out at install, ' + (gone.slice(s.iface.length + 2) || 'not on this head unit'); this.log.warn('engine sound: ' + s.field + ' ' + s.error); continue; }
            const named = ids[s.iface] || {}, list = Object.keys(named).filter((k) => named[k]), inst = !list.length || list.indexOf('1') >= 0 ? '1' : list[0];
            try {
                s.p = await this.ctx.signals.proxy(s.iface, inst);
                s.error = 'no answer yet';
                this.log.info('engine sound: ' + s.field + ' @' + inst);
                await this.ctx.signals.onAvailable(s.p, (on) => { s.up = !!on; if (on) this._read(s); else { s.value = undefined; s.error = 'the car took it away'; } this.kick(); });
            } catch (e) { s.error = errText(e); this.log.warn('engine sound: ' + s.field + ': ' + s.error); }
        }
        this._timer = setInterval(() => { if (this.pending === null) { this._read(this.main); this._read(this.asd); } }, READ_MS);
        this.kick();
    }

    /** Reads one of the two; a failed read clears the value: an old one must not pass for the car's setting. */
    async _read(s) {
        if (!s.p || s.busy) return;
        s.busy = true;
        const was = s.value === undefined ? s.error : key(s.value);
        try {
            const v = await s.p.getValue(s.field, 3000);
            if (v === undefined || v === null) throw new Error('empty answer');
            s.value = v; s.error = null; s.up = true;
        } catch (e) { s.value = undefined; s.error = errText(e); }
        s.busy = false;
        const now = s.value === undefined ? s.error : key(s.value);
        if (now !== was) { this.log.info('engine sound: ' + s.field + ' = ' + now); this.kick(); }
    }

    /** Which saved choice the car has now: 'reduced', 'sport', 'auto', 'other' (saved values, none fits) or null. */
    current() {
        if (this.main.value === undefined) return null;
        const k = key(this.main.value), hit = CHOICES.find((c) => this.learned[c[0]] !== undefined && key(this.learned[c[0]]) === k);
        return hit ? hit[0] : Object.keys(this.learned).length ? 'other' : null;
    }
    onChoice() { return this.ctx.settings.get('burbleOn') === 'auto' ? 'auto' : 'sport'; }

    /** Why the switch can't be used, or null. */
    block() {
        const on = this.onChoice();
        if (this.learned.reduced === undefined || this.learned[on] === undefined) return 'Set up once in Settings, Burble';
        if (this.main.value === undefined) return 'No engine sound setting from the car';
        return null;
    }

    /** Saves the car's value now as this choice (the driver has just picked it in iDrive). */
    learn(id) {
        if (!NAME[id] || this.pending !== null) return;
        if (this.main.value === undefined) { this._say('Nothing to save: the car doesn\'t report the setting', true); return; }
        const k = key(this.main.value), same = CHOICES.find((c) => c[0] !== id && this.learned[c[0]] !== undefined && key(this.learned[c[0]]) === k);
        if (same) { this._say('Same value as ' + same[1] + '. Change it in iDrive first, wait 5 s, then save', true); return; }
        this.learned[id] = JSON.parse(JSON.stringify(this.main.value));
        this._store();
        this._say(NAME[id] + ' saved', false);
    }
    forget() { this.learned = {}; this._store(); this._say(null, false); }
    _store() {
        try { fs.writeFileSync(this.file, JSON.stringify(this.learned)); } catch (e) { this.log.warn('engine sound: not saved: ' + errText(e)); }
    }
    _say(s, warn) { this.note = s; this.warn = !!warn; this.kick(); }

    /** Burbles on or off. Resolves once the car reads the new value back, or didn't. */
    async set(on) {
        const why = this.block();
        if (this.pending !== null) return;
        if (why) { this._say(why, true); return; }
        const id = on ? this.onChoice() : 'reduced', want = this.learned[id];
        this.pending = !!on; this._say(null, false);
        let refused = null;
        try {
            this.log.info('engine sound: writing ' + id + ' ' + key(want));
            try { await this.ctx.signals.set(this.main.p, FIELD, want, 4000); } catch (e) { refused = errText(e); }
            for (const ms of CHECK) {       // a late reply is no failure: what the car reads back decides
                await this.sleep(ms);
                await this._read(this.main);
                if (this.current() === id) break;
            }
        } catch (e) { refused = refused || errText(e); }
        this.pending = null;
        const ok = this.current() === id;
        this._say(ok ? null : refused ? 'The car refused it: ' + refused : 'Sent, but the car still reads its old setting', !ok);
        if (!ok) this.log.warn('engine sound: ' + this.note);
    }

    view() {
        const cur = this.current();
        return {
            on: cur === 'reduced' ? false : cur === 'sport' || cur === 'auto' ? true : null, name: cur === 'other' ? 'Another choice' : cur ? NAME[cur] : null,
            pending: this.pending, note: this.note, warn: this.warn, block: this.block(), learned: this.learned, cur,
            value: this.main.value === undefined ? null : key(this.main.value), error: this.main.error,
            asd: this.asd.value === undefined ? null : key(this.asd.value), asdError: this.asd.error,
        };
    }
}

module.exports = { Sound, key, CHOICES, NAME, IFACE, FIELD, ASD_IFACE, ASD_FIELD };
