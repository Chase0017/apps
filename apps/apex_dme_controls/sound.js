'use strict';
/**
 * sound.js - iDrive's own Engine sound setting, used as a burble switch (Chase: on an MHD tune "Reduced" stops the
 * burbles, "Sporty" and "Depending on driving mode" bring them back).
 *
 * Which signal the menu uses isn't published. Two in the car's own list fit (Chase's photos, Dec 25 and 29 2026), both
 * write-only on his X3:
 *   de.bmw.infotainment.vehicle.VSGSwitch . personalizationASD                 ASD off, base sound 1 to 4
 *   de.bmw.powertrain.enginesound.EngineSoundConfiguration . operationIndividualizationEngineSound
 *                                                      silent to maximal, a part each for start-up and driving; no
 *                                                      provider had shown up for it when he looked (0.7.2)
 * So the driver picks the signal, tries each value once and checks iDrive's menu (Settings, Burble). Nothing is sent
 * but a name from the car's list, and only on a press. Whether the car offers a signal is shown but doesn't lock it: a
 * send nobody takes ends in an error. Where the car can't be asked, the page says what was sent, not what the car has.
 * VSGSwitch.statusVehicleTone is only shown, as it comes: it may turn out to be the setting's read side.
 *
 * Plain Node 8.
 */
const fs = require('fs');
const path = require('path');

const IFACE = 'de.bmw.powertrain.enginesound.EngineSoundConfiguration', FIELD = 'operationIndividualizationEngineSound';
const ASD_IFACE = 'de.bmw.infotainment.vehicle.VSGSwitch', ASD_FIELD = 'personalizationASD', TONE = 'statusVehicleTone';
const SIGNALS = [[ASD_IFACE, ASD_FIELD], [IFACE, FIELD]];
const CATALOG = '/etc/oap/someip/someip-interfaces.json';
const CHOICES = [['reduced', 'Reduced'], ['sport', 'Sporty'], ['auto', 'Depending on driving mode']];
const NAME = { reduced: 'Reduced', sport: 'Sporty', auto: 'Driving mode' };
// where the stepper starts, by name; it counts for nothing until the driver has tried it
const LIKELY = { reduced: /redu|leise|quiet|dezent|^minimal/i, sport: /sport|^prominent/i, auto: /fahrerleb|driving|auto|mod(e|us)/i };
const LAST = /deaktiv|silent|_off$|^off$/i;           // offered, but not where a stepper starts
const NO_CHANGE = /keine_?aenderung|no_?change/i, UNFILLED = /unbefuellt|unfilled/i;
const EMPTY = /keine_?aenderung|no_?change|unbefuellt|unfilled|ungueltig|invalid|reserv|unknown|undefin|not_?used|nicht_?/i;   // never offered
const READ_MS = 5000, CHECK = [300, 700, 1500, 2500], SEND_MS = 4000;
const NOT_LISTED = 'not in this car\'s list';
const errText = (e) => String((e && e.message) || e);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

/**
 * What the head unit's list says about a field: { access 'r' 's' 'w', values [names], make(name) -> what to send, pick(value) -> name,
 * text (for a photo), parts (the members with a list of names), why (it can't be used, or null) }. part = which member is
 * the setting; the others are filled with their own "no change" name.
 */
function describe(cat, iface, field, part) {
    const out = { access: '', values: [], parts: [], make: null, pick: () => null, text: '', why: null }, types = (cat && cat.datatypes) || {};
    const f = cat && cat.interfaces && cat.interfaces[iface] && cat.interfaces[iface].fields && cat.interfaces[iface].fields[field];
    if (!isObj(f)) { out.why = NOT_LISTED; return out; }
    const has = (o) => !!o && !(isObj(o) && Number(o.id) === 0 && o.id !== undefined);
    out.access = (has(f.getter) ? 'r' : '') + (has(f.notifier) ? 's' : '') + (has(f.setter) ? 'w' : '');
    const type = (ref) => { let d = types[ref]; for (let i = 0; d && d.type === 'typedef' && i < 9; i++) d = types[d.dataRef || d.baseType]; return d; };
    const items = (d, n) => Object.assign({}, d.extends && types[d.extends] && n < 9 ? items(types[d.extends], n + 1) : {}, d.items);
    const members = (d, n) => (d.extends && types[d.extends] && n < 9 ? members(types[d.extends], n + 1) : []).concat(d.members || []);
    const say = (ref) => { const d = type(ref); return !d ? String(ref) : d.type === 'enum' ? Object.keys(items(d, 0)).map((k) => k + '=' + items(d, 0)[k]).join(', ') : d.type || '?'; };
    const top = type(f.dataRef);
    const use = (d) => { const it = items(d, 0); out.values = Object.keys(it).filter((k) => !EMPTY.test(k)).sort((x, y) => it[x] - it[y]); return (v) => (it[v] !== undefined ? v : Object.keys(it).find((k) => Number(it[k]) === Number(v)) || null); };
    if (top && top.type === 'enum') {
        out.text = say(f.dataRef); out.pick = use(top); out.make = (v) => v;
    } else if (top && top.type === 'struct') {
        const ms = members(top, 0), enums = ms.filter((m) => { const d = type(m.dataRef); return d && d.type === 'enum'; });
        out.text = ms.map((m) => m.name + ': ' + say(m.dataRef)).join(' · ');
        out.parts = enums.map((m) => m.name);
        const main = part ? enums.find((m) => m.name === part) : enums[0], rest = {};
        const ok = main && ms.every((m) => {
            if (m === main) return true;
            const d = type(m.dataRef), names = d && d.type === 'enum' ? Object.keys(items(d, 0)) : [];
            const none = names.find((k) => NO_CHANGE.test(k)) || names.find((k) => UNFILLED.test(k));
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
        this.use = null;            // the signal the driver picked (a source's key)
        this.picks = {};            // source key -> { choice: the value name the driver tried for it }
        try { const o = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (isObj(o.picks)) { this.picks = o.picks; this.use = typeof o.use === 'string' ? o.use : null; } } catch (e) { /* not set up yet */ }
        this.sources = [];          // { key, iface, field, part, d, p, up, error, at, value, sent }
        this.error = 'reading the car\'s list';
        this.tone = null;           // statusVehicleTone as the car last reported it
        this.pending = null; this.note = null; this.warn = false;
    }
    kick() { if (this.onChange) this.onChange(); }

    async start() {
        let cat;
        try { cat = JSON.parse(await new Promise((res, rej) => fs.readFile(this.catalog, 'utf8', (e, s) => (e ? rej(e) : res(s))))); }
        catch (e) { this.error = 'the car\'s signal list can\'t be read (' + errText(e) + ')'; this.log.warn('engine sound: ' + this.error); this.kick(); return; }
        SIGNALS.forEach(([iface, field]) => {
            const all = describe(cat, iface, field);
            this.log.info('engine sound: ' + field + ' [' + all.access + '] ' + (all.text || all.why));
            (all.parts.length ? all.parts : [null]).forEach((part) => {
                const d = part ? describe(cat, iface, field, part) : all, key = field + (part ? '.' + part : '');
                if (d.why === NOT_LISTED) return;
                const src = { key, iface, field, part, d, p: null, up: false, error: d.why || 'starting', at: {}, value: null, sent: null };
                const saved = this.saved(src), used = [];
                CHOICES.forEach((c) => { if (saved[c[0]] !== undefined && d.values.indexOf(saved[c[0]]) < 0) delete saved[c[0]]; else if (saved[c[0]]) used.push(saved[c[0]]); });
                CHOICES.forEach((c) => {
                    const free = d.values.filter((v) => used.indexOf(v) < 0);
                    src.at[c[0]] = saved[c[0]] || free.find((v) => LIKELY[c[0]].test(v)) || free.find((v) => !LAST.test(v)) || d.values[0] || null;
                    used.push(src.at[c[0]]);
                });
                this.sources.push(src);
            });
        });
        this.error = this.sources.length ? null : NOT_LISTED;
        this.kick();
        for (const [iface] of SIGNALS) await this._connect(cat, iface);
        this._timer = setInterval(() => { if (this.pending === null) this._read(); }, READ_MS);
        this.kick();
    }

    /** One proxy per interface, shared by its sources. */
    async _connect(cat, iface) {
        const mine = this.sources.filter((s) => s.iface === iface && !s.d.why);
        if (!mine.length) return;
        const ids = (cat.instanceIDs || {})[iface] || {}, list = Object.keys(ids).filter((k) => ids[k]), inst = !list.length || list.indexOf('1') >= 0 ? '1' : list[0];
        try {
            const p = await this.ctx.signals.proxy(iface, inst);
            mine.forEach((s) => { s.p = p; s.error = null; });
            this.log.info('engine sound: ' + iface.split('.').pop() + ' instance ' + inst + ' of ' + (list.join(', ') || 'none listed'));
            if (iface === ASD_IFACE) await this._watchTone(cat, p);
            await this.ctx.signals.onAvailable(p, (on) => {
                this.log.info('engine sound: ' + iface.split('.').pop() + (on ? ' offered' : ' not offered'));
                mine.forEach((s) => { s.up = on; if (!on) s.value = null; });
                if (on) this._read();
                this.kick();
            });
        } catch (e) {
            // what the build left out because this head unit's installer would refuse the app with it (kit/tools/build.py)
            let gone = null;
            try { gone = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, 'kit', 'missing-interfaces.json'), 'utf8'))).filter((k) => k.indexOf(iface) === 0).pop() || null; } catch (x) { /* nothing */ }
            const why = gone ? 'left out at install (' + (gone.slice(iface.length + 2) || 'not on this car') + ')' : errText(e);
            mine.forEach((s) => { if (!s.p) s.error = why; });
            this.log.warn('engine sound: ' + iface.split('.').pop() + ': ' + why);
        }
    }
    /** The vehicle tone status: only shown and logged. */
    async _watchTone(cat, p) {
        const a = describe(cat, ASD_IFACE, TONE).access;
        this._toneP = a.indexOf('r') >= 0 ? p : null;
        this.toneText = a ? 'nothing reported yet' : 'not in this car\'s list';
        if (a.indexOf('s') < 0) return;
        try { await this.ctx.signals.on(p, TONE, (v) => this._tone(v), this.log); } catch (e) { this.log.warn('engine sound: ' + TONE + ': ' + errText(e)); }
    }
    _tone(v) {
        let t;
        try { t = isObj(v) ? Object.keys(v).map((k) => k + '=' + (isObj(v[k]) ? JSON.stringify(v[k]) : v[k])).join(', ') : String(v); } catch (e) { t = String(v); }
        if (t === this.tone) return;
        this.tone = t; this.log.info('engine sound: ' + TONE + ' ' + t); this.kick();
    }

    /** The source in use: the driver's pick, else the first one the car offers, else the first that could be sent. */
    src() {
        const s = this.sources;
        return s.find((x) => x.key === this.use) || s.find((x) => x.up && !x.error) || s.find((x) => !x.error) || s[0] || null;
    }
    saved(src) { return isObj(this.picks[src.key]) ? this.picks[src.key] : (this.picks[src.key] = {}); }
    readable(s) { return !!s && s.d.access.indexOf('r') >= 0; }

    /** Asks the car, where it can be asked. A failed read clears the value: an old one must not pass for the setting. */
    async _read() {
        const s = this.src();
        if (this._busy) return;
        this._busy = true;
        if (s && s.p && s.up && this.readable(s)) {
            const was = s.value;
            try { s.value = s.d.pick(await s.p.getValue(s.field, 3000)); } catch (e) { s.value = null; }
            if (s.value !== was) { this.log.info('engine sound: the car reads ' + s.value); this.kick(); }
        }
        if (this._toneP && this.sources.some((x) => x.iface === ASD_IFACE && x.up)) { try { this._tone(await this._toneP.getValue(TONE, 3000)); } catch (e) { /* the last report stays */ } }
        this._busy = false;
    }

    onChoice() { return this.ctx.settings.get('burbleOn') === 'auto' ? 'auto' : 'sport'; }
    /** Which choice is on now: from the car where it can be asked, else the last one sent. 'other' or null too. */
    current() {
        const s = this.src(), v = !s ? null : this.readable(s) ? s.value : s.sent;
        if (!v) return null;
        const hit = CHOICES.find((c) => this.saved(s)[c[0]] === v);
        return hit ? hit[0] : 'other';
    }
    problem() { const s = this.src(); return this.error || (s && s.error) || null; }
    /** Why the switch can't be used, or null. */
    block() {
        const why = this.problem();
        if (why) return 'Engine sound: ' + why;
        const saved = this.saved(this.src());
        if (!saved.reduced || !saved[this.onChoice()]) return 'Set up once in Settings, Burble';
        return null;
    }

    /** The next (or previous) signal. Each keeps its own tried names. */
    stepSource(by) {
        const n = this.sources.length, i = this.sources.indexOf(this.src());
        if (n < 2 || this.pending !== null) return;
        this.use = this.sources[(i + by + n) % n].key; this._store(); this._say(null, false);
    }
    /** The stepper of a choice: the next (or previous) name in the car's list. */
    step(id, by) {
        const s = this.src(), vs = (s && s.d.values) || [], i = s ? vs.indexOf(s.at[id]) : -1;
        if (!vs.length || this.pending !== null) return;
        s.at[id] = vs[(i + by + vs.length) % vs.length];
        const saved = this.saved(s);
        if (saved[id] && saved[id] !== s.at[id]) { delete saved[id]; this._store(); }
        this.kick();
    }
    /** Sends the name a choice's stepper shows and keeps it for that choice; the driver checks iDrive's menu. */
    async tryIt(id) {
        const s = this.src(), v = s && s.at[id];
        if (!NAME[id] || !v || this.problem() || this.pending !== null) return;
        const same = CHOICES.find((c) => c[0] !== id && this.saved(s)[c[0]] === v);
        if (same) { this._say('Already used for ' + same[1] + '. Step to another one', true); return; }
        if (await this._send(v, id)) { this.use = s.key; this.saved(s)[id] = v; this._store(); this._say('Sent. iDrive\'s Engine sound should now be ' + CHOICES.find((c) => c[0] === id)[1] + '. If not, step to the next', false); }
    }
    forget() { this.picks = {}; this.use = null; this._store(); this._say(null, false); }
    _store() { try { fs.writeFileSync(this.file, JSON.stringify({ use: this.use, picks: this.picks })); } catch (e) { this.log.warn('engine sound: not saved: ' + errText(e)); } }
    _say(s, warn) { this.note = s; this.warn = !!warn; this.kick(); }

    /** Burbles on or off. */
    async set(on) {
        const why = this.block();
        if (this.pending !== null) return;
        if (why) { this._say(why, true); return; }
        const id = on ? this.onChoice() : 'reduced';
        await this._send(this.saved(this.src())[id], id);
    }

    /** One write. True when the car took it (and, where it can be asked, has it). */
    async _send(v, id) {
        const s = this.src();
        this.pending = id; this._say(null, false);
        let bad = null, t;
        try {
            this.log.info('engine sound: sending ' + s.key + ' ' + v + (s.up ? '' : ' (not offered)'));
            await Promise.race([this.ctx.signals.set(s.p, s.field, s.d.make(v), SEND_MS), new Promise((res, rej) => { t = setTimeout(() => rej(new Error('no reply')), SEND_MS * 2); })]);
        } catch (e) { bad = errText(e); }
        clearTimeout(t);
        if (this.readable(s) && s.up) {          // what the car reads decides, also after a late or missing reply
            for (const ms of CHECK) { await this.sleep(ms); await this._read(); if (s.value === v) break; }
            bad = s.value === v ? null : bad || 'it still has its old setting';
        }
        this.pending = null;
        if (!bad) s.sent = v;
        else this.log.warn('engine sound: ' + v + ': ' + bad);
        this._say(bad ? 'The car didn\'t take it: ' + bad : null, !!bad);
        return !bad;
    }

    view() {
        const cur = this.current(), s = this.src();
        return {
            on: cur === 'reduced' ? false : cur === 'sport' || cur === 'auto' ? true : null,
            name: cur === 'other' ? 'another choice' : cur ? (this.readable(s) ? '' : 'sent: ') + NAME[cur] : null,
            pending: this.pending === null ? null : this.pending !== 'reduced', note: this.note, warn: this.warn, block: this.block(), error: this.problem(),
            saved: s ? this.saved(s) : {}, at: s ? s.at : {}, values: s ? s.d.values : [], cur, text: s ? '[' + (s.d.access || 'no access') + '] ' + s.d.text : null,
            source: s ? s.part || s.field : null, sourceAt: this.sources.indexOf(s), sources: this.sources.length, up: !!s && s.up, tone: this.tone || this.toneText || 'not in this car\'s list',
        };
    }
}

module.exports = { Sound, describe, CHOICES, NAME, IFACE, FIELD, ASD_IFACE, ASD_FIELD, TONE };
