'use strict';
/**
 * lamps.js - Apex Light Controls' lamps: the strobe (strobe.js) plus Ghost mode and Normal. Ghost mode is adapted from
 * Ambient config's Stealth (idrive7-apps, MIT; after Paget96's Exterior Lights, PR #254; see NOTICE).
 *
 *   ghost()      the two LED headlight units dark: every channel at 0 mA, 0 % (31 01 3000, FLM01 and FLE units), the
 *                session kept with 3E 00. At the end the channels as they were are written back and the session left
 *                (10 01): the headlights are the car's again. FLM02 units give a channel back after 2 s, one channel a
 *                request, so they can't be held dark (ghostWhy says so). Only the front headlights: nothing here
 *                touches the tail or brake lights.
 *   normal()     stops whatever runs; with nothing running, leaves the diagnostic session on every lamp unit.
 *
 * allowed() (main.js) is asked before every run and again on every step: P and standing still, or the run ends.
 */
const { Strobe, HEAD, SIDES } = require('./strobe');

const GHOST_MS = 10 * 60000;        // at most this long a press
const STEP_MS = 200;

class Lamps extends Strobe {
    /** The headlight units (reads only): which kind answers. */
    async findHeads() {
        if (this.running) return this.headKind;
        const seen = [];
        const kind = await this._headPair(['flm', 'fle', 'flm2'], seen);
        this.headSeen = seen;
        this.headKind = kind || null;
        this.headSides = kind ? SIDES : [];
        this.log.info('lamps: ' + (kind ? HEAD[kind].name + ' for Ghost mode' : 'no headlight unit for Ghost mode (' + seen.join(', ') + ')'));
        this.emit('change');
        return this.headKind;
    }

    async ghost() {
        if (this.running) return;
        const why = ghostWhy(this) || this.allowed('ghost');
        if (why) { this._say('Ghost mode not started: ' + why, 'warn'); return; }
        const keep = { kind: this.kind, sides: this.sides };
        this.kind = this.headKind; this.sides = this.headSides;
        this.running = 'ghost'; this._stop = false; this._say('Ghost mode starting...');
        const t0 = this.now(), before = {};
        let end = null, touched = false;
        try {
            if (!(await this._sessions(0x03))) { end = ['Ghost mode: the headlights refused the diagnostic session', 'warn']; return; }
            for (const a of this.sides) {
                before[a] = await this._channels(a);
                if (!before[a]) { end = ['Ghost mode: no reading from the headlight ' + a.toString(16).toUpperCase(), 'warn']; return; }
            }
            for (const a of this.sides) {
                const blocked = this.allowed('ghost');
                if (blocked) { end = ['Ghost mode stopped: ' + blocked, 'warn']; return; }
                touched = true;
                const r = await this._setChannels(a, before[a].map(() => ({ cur: 0, pwm: 0 })));
                if (r !== true) { end = ['Ghost mode stopped: refused (' + r + ')', 'warn']; return; }
            }
            this.ghostUntil = t0 + GHOST_MS;
            this._say('Ghost mode on: front headlights dark');
            const t = { keep: this.now() };
            while (!this._stop) {
                const blocked = this.allowed('ghost');
                if (blocked) { end = ['Ghost mode stopped: ' + blocked, 'warn']; break; }
                if (this.now() - t0 > GHOST_MS) { end = ['Ghost mode done (' + GHOST_MS / 60000 + ' min at most)', 'dim']; break; }
                await this._keep(t);
                await this.sleep(STEP_MS);
            }
            if (!end) end = ['Lights back to normal', 'dim'];
        } finally {
            if (touched) for (const a of this.sides) if (before[a]) await this._setChannels(a, before[a]);
            await this._sessions(0x01);
            this.running = null; this.ghostUntil = null;
            this.kind = keep.kind; this.sides = keep.sides;
            this.log.info('lamps: ' + (end ? end[0] : 'ghost mode ended'));
            this._say(end ? end[0] : 'Ghost mode stopped', end ? end[1] : 'dim');
        }
    }

    async normal() {
        if (this.running) { this.stop(); return; }
        const units = [];
        [this.fnAt].concat(this.sides, this.headSides).forEach((a) => { if (a && units.indexOf(a) < 0) units.push(a); });
        if (!units.length) { this._say('No lamp unit found, so nothing was changed'); return; }
        let ok = true;
        for (const a of units) { const r = await this._ask(a, 0x10, [0x01]); ok = ok && !!(r && r[0] === 0x50); }
        this._say(ok ? 'Lights back to normal' : 'Asked for normal, but not every lamp unit answered', ok ? 'dim' : 'warn');
    }
}

/** Why Ghost mode can't run on this car, or null. */
function ghostWhy(l) {
    if (!l.headKind) {
        // what they said: silence, or an answer we have no commands for (the photo of it says which)
        const said = (l.headSeen || []).filter((s) => !/ none$/.test(s));
        return said.length ? 'the headlight units answer, but not as a type we know (' + said.join(', ') + ')' : 'the headlight units (43, 44) don\'t answer at all';
    }
    if (l.headKind === 'flm2') return 'these headlights (FLM02) can\'t be held dark';
    return null;
}

module.exports = { Lamps, ghostWhy, GHOST_MS };
