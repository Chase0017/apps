'use strict';
/**
 * sound.js - iDrive's own Engine sound setting, used as a burble switch (Chase: on an MHD tune "Reduced" stops the
 * burbles, "Sporty" and "Depending on driving mode" bring them back).
 *
 * The signal names come from the car's own list (Light Controls, Car signals, Chase's photos of Dec 25 2026):
 *   de.bmw.powertrain.enginesound.EngineSoundConfiguration . operationIndividualizationEngineSound
 *   de.bmw.infotainment.vehicle.VSGSwitch . personalizationASD      only its description is shown here, never sent
 * The same list says what a value can be (its enum's names) and whether the car lets it be read: a getter with id 0 is
 * none, so this one may be write-only. Which name is which iDrive choice isn't published: the driver tries each once
 * and checks iDrive's menu (Settings, Burble). Nothing is sent but a name from that list, and only on a press. Where the
 * car can't be asked, the page says what was sent, not what the car has.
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
// where the stepper starts, by name; it counts for nothing until the driver has tried it
const LIKELY = { reduced: /redu|leise|quiet|dezent/i, sport: /sport/i, auto: /fahrerleb|driving|auto|mod(e|us)/i };
const EMPTY = /unbefuellt|unfilled|ungueltig|invalid|reserv|unknown|undefin|not_?used|nicht_?/i;      // "no value" names: never offered
const NO_VALUE = /unbefuellt|unfilled/i;
const READ_MS = 5000, CHECK = [300, 700, 1500, 2500];
const errText = (e) => String((e && e.message) || e);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

/**
 * What the head unit's list says about a field: { access 'r' 's' 'w', values [names], make(name) -> what to send, pick(value) -> name,
 * text (for a photo), why (it can't be used, or null) }.
 */
function describe(cat, iface, field) {
    const out = { access: '', values: [], make: null, pick: () => null, text: '', why: null }, types = (cat && cat.datatypes) || {};
    const f = cat && cat.interfaces && cat.interfaces[iface] && cat.interfaces[iface].fields && cat.interfaces[iface].fields[field];
    if (!isObj(f)) { out.why = 'not in this car\'s list'; return out; }
    const has = (o) => !!o && !(isObj(o) && Number(o.id) === 0 && o.id !== undefined);
    out.access = (has(f.getter) ? 'r' : '') + (has(f.notifier) ? 's' : '') + (has(f.setter) ? 'w' : '');
    const type = (ref) => { let d = types[ref]; for (let i = 0; d && d.type === 'typedef' && i < 9; i++) d = types[d.dataRef || d.baseType]; return d; };
    const items = (d, n) => Object.assign({}, d.extends && types[d.extends] && n < 9 ? items(types[d.extends], n + 1) : {}, d.items);
    const members = (d, n) => (d.extends && types[d.extends] && n < 9 ? members(types[d.extends], n + 1) : []).concat(d.members || []);
    const say = (ref) => { const d = type(ref); return !d ? String(ref) : d.type === 'enum' ? Object.keys(items(d, 0)).map((k) => k + '=' + items(d, 0)[k]).join(', ') : d.type || '?'; };
    const top = type(f.dataRef);
    const use = (d) => { const it = items(d, 0); out.values = Object.keys(it).filter((k) => !EMPTY.test(k)); return (v) => (it[v] !== undefined ? v : Object.keys(it).find((k) => Number(it[k]) === Number(v)) || null); };
    if (top && top.type === 'enum') {
        out.text = say(f.dataRef); out.pick = use(top); out.make = (v) => v;
    } else if (top && top.type === 'struct') {
        const ms = members(top, 0), enums = ms.filter((m) => { const d = type(m.dataRef); return d && d.type === 'enum'; });
        out.text = ms.map((m) => m.name + ': ' + say(m.dataRef)).join(' · ');
        // one enum is the setting; with more parts, each other one must have a "no value" name of its own
        const main = enums.length === 1 ? enums[0] : enums.find((m) => /sound|asd/i.test(m.name)), rest = {};
        const ok = main && ms.every((m) => {
            if (m === main) return true;
            const d = type(m.dataRef), none = d && d.type === 'enum' ? Object.keys(items(d, 0)).find((k) => NO_VALUE.test(k)) : undefined;
            if (none) rest[m.name] = none;
            return !!none;
        });
        if (ok) { const p = use(type(main.dataRef)); out.pick = (v) => (isObj(v) ? p(v[main.name]) : null); out.make = (v) => Object.assign({}, rest, { [main.name]: v }); }
    } else out.text = String(f.dataRef || 'no description');
    if (out.access.indexOf('w') < 0) out.why = 'the car doesn\'t let it be set';
    else if (!out.make || out.values.length < 2) out.why = 'its values aren\'t a plain list of names';
    return out;
}

class Sound {
    constructor(ctx, opts) {
        opts = opts || {};
        this.ctx = ctx; this.log = ctx.log;
        this.file = path.join(ctx.dataDir || '.', 'engine_sound.json');
        this.catalog = opts.catalog || CATALOG;
        this.sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.saved = {};            // choice -> the value name the driver tried for it
        try { const o = JSON.parse(fs.readFileSync(this.file, 'utf8')); CHOICES.forEach((c) => { if (o && typeof o[c[0]] === 'string') this.saved[c[0]] = o[c[0]]; }); } catch (e) { /* not set up yet */ }
        this.at = {};               // choice -> the name its stepper shows
        this.d = null; this.asd = null; this.p = null; this.error = 'reading the car\'s list';
        this.value = null;          // what the car reads back, where it can be asked
        this.sent = null;           // the last name the car took from here, since the app started
        this.pending = null; this.note = null; this.warn = false;
    }
    kick() { if (this.onChange) this.onChange(); }

    async start() {
        let cat;
        try { cat = JSON.parse(await new Promise((res, rej) => fs.readFile(this.catalog, 'utf8', (e, s) => (e ? rej(e) : res(s))))); }
        catch (e) { this.error = 'the car\'s signal list can\'t be read (' + errText(e) + ')'; this.log.warn('engine sound: ' + this.error); this.kick(); return; }
        this.d = describe(cat, IFACE, FIELD); this.asd = describe(cat, ASD_IFACE, ASD_FIELD);
        this.log.info('engine sound: ' + FIELD + ' [' + this.d.access + '] ' + this.d.text);
        this.log.info('engine sound: ' + ASD_FIELD + ' [' + this.asd.access + '] ' + this.asd.text);
        CHOICES.forEach((c) => {
            const hits = this.d.values.filter((v) => LIKELY[c[0]].test(v));
            if (this.saved[c[0]] !== undefined && this.d.values.indexOf(this.saved[c[0]]) < 0) delete this.saved[c[0]];
            this.at[c[0]] = this.saved[c[0]] || hits[0] || this.d.values[0] || null;
        });
        this.error = this.d.why;
        if (!this.error) {
            const ids = (cat.instanceIDs || {})[IFACE] || {}, list = Object.keys(ids).filter((k) => ids[k]), inst = !list.length || list.indexOf('1') >= 0 ? '1' : list[0];
            try {
                this.p = await this.ctx.signals.proxy(IFACE, inst);
                this.error = 'the car doesn\'t answer';
                await this.ctx.signals.onAvailable(this.p, (on) => { this.error = on ? null : 'the car doesn\'t answer'; if (on) this._read(); this.kick(); });
            } catch (e) {
                // what the build left out because this head unit's installer would refuse the app with it (kit/tools/build.py)
                let gone = null;
                try { gone = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, 'kit', 'missing-interfaces.json'), 'utf8'))).filter((k) => k.indexOf(IFACE) === 0).pop() || null; } catch (x) { /* nothing */ }
                this.error = gone ? 'left out at install (' + (gone.slice(IFACE.length + 2) || 'not on this car') + ')' : errText(e);
                this.log.warn('engine sound: ' + this.error);
            }
            if (this.p && this.readable()) this._timer = setInterval(() => { if (this.pending === null) this._read(); }, READ_MS);
        }
        this.kick();
    }
    readable() { return !!this.d && this.d.access.indexOf('r') >= 0; }

    /** Asks the car, where it can be asked. A failed read clears the value: an old one must not pass for the setting. */
    async _read() {
        if (!this.p || !this.readable() || this._busy) return;
        this._busy = true;
        const was = this.value;
        try { this.value = this.d.pick(await this.p.getValue(FIELD, 3000)); } catch (e) { this.value = null; }
        this._busy = false;
        if (this.value !== was) { this.log.info('engine sound: the car reads ' + this.value); this.kick(); }
    }

    onChoice() { return this.ctx.settings.get('burbleOn') === 'auto' ? 'auto' : 'sport'; }
    /** Which choice is on now: from the car where it can be asked, else the last one sent. 'other' or null too. */
    current() {
        const v = this.readable() ? this.value : this.sent;
        if (!v) return null;
        const hit = CHOICES.find((c) => this.saved[c[0]] === v);
        return hit ? hit[0] : 'other';
    }
    /** Why the switch can't be used, or null. */
    block() {
        if (this.error) return 'Engine sound: ' + this.error;
        if (!this.saved.reduced || !this.saved[this.onChoice()]) return 'Set up once in Settings, Burble';
        return null;
    }

    /** The stepper of a choice: the next (or previous) name in the car's list. */
    step(id, by) {
        const vs = (this.d && this.d.values) || [], i = vs.indexOf(this.at[id]);
        if (!vs.length || this.pending !== null) return;
        this.at[id] = vs[(i + by + vs.length) % vs.length];
        if (this.saved[id] && this.saved[id] !== this.at[id]) { delete this.saved[id]; this._store(); }
        this.kick();
    }
    /** Sends the name a choice's stepper shows and keeps it for that choice; the driver checks iDrive's menu. */
    async tryIt(id) {
        const v = this.at[id];
        if (!NAME[id] || !v || this.error || this.pending !== null) return;
        const same = CHOICES.find((c) => c[0] !== id && this.saved[c[0]] === v);
        if (same) { this._say('Already used for ' + same[1] + '. Step to another one', true); return; }
        if (await this._send(v, id)) { this.saved[id] = v; this._store(); this._say('Sent. iDrive\'s Engine sound should now be ' + CHOICES.find((c) => c[0] === id)[1] + '. If not, step to the next', false); }
    }
    forget() { this.saved = {}; this._store(); this._say(null, false); }
    _store() { try { fs.writeFileSync(this.file, JSON.stringify(this.saved)); } catch (e) { this.log.warn('engine sound: not saved: ' + errText(e)); } }
    _say(s, warn) { this.note = s; this.warn = !!warn; this.kick(); }

    /** Burbles on or off. */
    async set(on) {
        const why = this.block();
        if (this.pending !== null) return;
        if (why) { this._say(why, true); return; }
        const id = on ? this.onChoice() : 'reduced';
        await this._send(this.saved[id], id);
    }

    /** One write. True when the car took it (and, where it can be asked, has it). */
    async _send(v, id) {
        this.pending = id; this._say(null, false);
        let bad = null;
        try {
            this.log.info('engine sound: sending ' + v);
            await this.ctx.signals.set(this.p, FIELD, this.d.make(v), 4000);
        } catch (e) { bad = errText(e); }
        if (this.readable()) {          // what the car reads decides, also after a late or missing reply
            for (const ms of CHECK) { await this.sleep(ms); await this._read(); if (this.value === v) break; }
            bad = this.value === v ? null : bad || 'it still has its old setting';
        }
        this.pending = null;
        if (!bad) this.sent = v;
        else this.log.warn('engine sound: ' + v + ': ' + bad);
        this._say(bad ? 'The car didn\'t take it: ' + bad : null, !!bad);
        return !bad;
    }

    view() {
        const cur = this.current(), text = (d) => (d ? '[' + (d.access || 'no access') + '] ' + d.text : null);
        return {
            on: cur === 'reduced' ? false : cur === 'sport' || cur === 'auto' ? true : null,
            name: cur === 'other' ? 'another choice' : cur ? (this.readable() ? '' : 'sent: ') + NAME[cur] : null,
            pending: this.pending === null ? null : this.pending !== 'reduced', note: this.note, warn: this.warn, block: this.block(), error: this.error,
            saved: this.saved, at: this.at, values: (this.d && this.d.values) || [], cur, text: text(this.d), asd: text(this.asd) || (this.asd && this.asd.why),
        };
    }
}

module.exports = { Sound, describe, CHOICES, NAME, IFACE, FIELD, ASD_IFACE, ASD_FIELD };
