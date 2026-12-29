'use strict';
/**
 * setup.js - Apex DME Controls' settings page (design/dme-controls-v1/), opened with the header's Settings tab and
 * closed with it or the rail's Controls tab. The GT3 look of shared/gt3ui.js, as the other Apex apps.
 *
 *   Tuning           the tuning software on the DME (Off / MHD / BM3), confirm before a map switch
 *   Maps             a name for each of the four maps (picked from a list: typing is no good in a car)
 *   Units            US / Metric, then temperature and speed each
 *   Valve & cooling  the valve at every start, hold, the close limit; what Max Cooling needs
 *   Burble           what On means, and trying iDrive's Engine sound choices once (sound.js)
 *   System           box colour, demo data, about, BMW's plain list
 *
 * draw(cv, bottom, v, u): v = Control.view(), u = { sp, tf } (US units or not).
 */
const gt3 = require('./gt3ui');
const tz = require('./tz');
const { CHOICES } = require('./sound');

const CX = 288, CR = 1584, CW = CR - CX;
const TABS = [['back', 'Controls', 'back'], ['tuning', 'Tuning', 'cog'], ['maps', 'Maps', 'lines'], ['units', 'Units', 'units'], ['valve', 'Valve & cooling', 'alert'], ['burble', 'Burble', 'cog'], ['system', 'System', 'screen']];
const TUNER = { off: 'Off', mhd: 'MHD', bm3: 'BM3', mgf: 'MG Flasher' };
const MAP_BASES = ['stage1', 'stage2', 'stage3', 'custom'];   // map names with variations (app.json map1-4: stage1, stage193, stage1e85, ...)

class Setup {
    /** opts: { kick(), close(), openList() } */
    constructor(ctx, opts) { this.ctx = ctx; this.opts = opts; this.tab = 'tuning'; }
    get(k) { return this.ctx.settings.get(k); }
    item(k) { return this.ctx.settings.item(k); }
    set(k, v) { if (this.ctx.settings.get(k) !== v) this.ctx.settings.set(k, v); this.opts.kick(); }
    label(k) { return this.ctx.settings.display(k); }

    draw(cv, bottom, v, u) {
        const P = this.P = gt3.palette(this.get('boxColour'));
        cv.clear(P.bg);
        const lim = this.get('closeLimit');
        const value = {
            back: 'map, valve, Max Cooling', tuning: TUNER[v.tuner] + (v.tuner === 'off' ? ' · valve, burble' : v.tuner === 'mgf' ? ' · own page' : ''),
            maps: this.label('map1') + ' and 3 more', units: (u.tf ? '°F' : '°C') + ' · ' + (u.sp ? 'mph' : 'km/h'),
            valve: 'start ' + this.label('valveStart') + ' · closed to ' + (lim === 'off' ? 'any rpm' : lim + ' rpm'),
            burble: this.opts.sound.view().block ? 'not ready' : 'on is ' + (this.get('burbleOn') === 'auto' ? 'driving mode' : 'sporty'),
            system: 'v' + this.ctx.spec.version + ' · ' + P.name.toLowerCase() + ' boxes',
        };
        gt3.rail(cv, P, 16, 50, 252, bottom, TABS.map((t) => ({ id: t[0], name: t[1], icon: t[2], value: value[t[0]] })), this.tab,
            (id) => { if (id === 'back') this.opts.close(); else { this.tab = id; this.opts.kick(); } });
        const body = { tuning: this.tuning, maps: this.maps, units: this.units, valve: this.valveTab, burble: this.burble, system: this.system }[this.tab];
        if (body) body.call(this, cv, bottom, v, u);
    }

    tuning(cv, bottom, v) {
        const P = this.P, w = (CW - 16) / 2, x = CX;
        let y = gt3.section(cv, P, x, 50, w, 30 + 2 * 70, 'Tuning software', 'on the engine unit');
        let cy = gt3.row(cv, P, x, y, w, 70, 'Software', 'The flash on your DME', true);
        gt3.seg(cv, P, x + w - 14, cy, [['off', 'Off'], ['mhd', 'MHD'], ['bm3', 'BM3'], ['mgf', 'MG Flasher']], v.tuner, (t) => this.set('tuner', t), 'tuner', 21);
        cy = gt3.row(cv, P, x, y + 70, w, 70, 'Confirm map switch', 'Ask before a map is sent');
        gt3.toggle(cv, P, x + w - 14, cy, this.get('confirmMap') !== false, () => this.set('confirmMap', this.get('confirmMap') === false), 'confirmMap');
        gt3.note(cv, P, x + 4, 50 + 30 + 140 + 30, [
            'Pick what is flashed: MHD and BM3 can\'t be told apart from here.',
            v.tuner === 'bm3' ? (v.bm3Rom ? 'BM3 ROM ' + v.bm3Rom + ' found on the DME.' : 'BM3: the ROM is read from the DME at start.') : '',
            v.tuner === 'mgf' ? 'MG Flasher: its own page with every Live Control function, read back.' : '',
            v.tuner === 'mgf' ? 'Maps stay on its Custom Code Menu (cruise buttons).' : '',
        ].filter(Boolean));
        const rx = x + w + 16;
        y = gt3.section(cv, P, rx, 50, w, 30 + 4 * 70, 'What each one does');
        [['Off', 'Exhaust valve (BMW\'s own job, any DME), burble'], ['MHD', 'Engine map 1 to 4, valve, burble, Max Cooling'],
            ['BM3', 'Engine map 1 to 4 (read back), exhaust valve'], ['MG Flasher', 'Valve, burble, cooling, ethanol, valet; map on the wheel']].forEach((r, i) => {
            gt3.row(cv, P, rx, y + i * 70, w, 70, r[0], r[1], !i);
        });
    }

    maps(cv, bottom, v) {
        const P = this.P, w = 760, x = CX;
        const y = gt3.section(cv, P, x, 50, w, 30 + 4 * 70, 'Map names', 'shown on the map tiles');
        for (let i = 1; i <= 4; i++) {
            // two steppers: the name (Stock, Stage 1, ..., Custom, Track, ...) and, for Stage 1-3 and Custom, its
            // variation (91, E85, Kill, Shotgun, ...): ~60 names would take too many taps through one list
            const k = 'map' + i, it = this.item(k), opts = (it && it.options) || [], cur = this.get(k);
            const fams = [], fam = (key) => MAP_BASES.find((b) => key.indexOf(b) === 0) || key;
            opts.forEach((o) => { if (fams.indexOf(fam(o[0])) < 0) fams.push(fam(o[0])); });
            const f = fam(cur || ''), fi = Math.max(0, fams.indexOf(f)), vars = opts.filter((o) => fam(o[0]) === f);
            const vi = Math.max(0, vars.findIndex((o) => o[0] === cur)), wrap = (n, len) => (n + len) % len;
            const cy = gt3.row(cv, P, x, y + (i - 1) * 70, w, 70, 'Map ' + i, v.map.active === i ? 'Active now' : '', i === 1);
            const famStep = (d) => () => this.set(k, fams[wrap(fi + d, fams.length)]);
            const varStep = (d) => () => this.set(k, vars[wrap(vi + d, vars.length)][0]);
            let xr = x + w - 14;
            if (vars.length > 1) {
                const base = (opts.find((o) => o[0] === f) || [f, f])[1];
                const vt = vi ? vars[vi][1].slice(base.length).trim() : 'None';
                xr = gt3.stepper(cv, P, xr, cy, gt3.up(vt), varStep(-1), varStep(1), k + ':var', 150) - 28;
                gt3.stepper(cv, P, xr, cy, gt3.up(base), famStep(-1), famStep(1), k, 130);
            } else gt3.stepper(cv, P, xr, cy, gt3.up(this.label(k)), famStep(-1), famStep(1), k, 150);
        }
        const rx = x + w + 16, rw = CR - rx;
        const y2 = gt3.section(cv, P, rx, 50, rw, 30 + 2 * 70, 'Switching');
        gt3.row(cv, P, rx, y2, rw, 70, 'On the fly', 'Moving or stopped, engine running', true);
        gt3.row(cv, P, rx, y2 + 70, rw, 70, 'Confirm', 'Ask first: Tuning, Confirm map switch');
    }

    units(cv, bottom, v, u) {
        const P = this.P, lw = 760, x = CX;
        const pre = u.sp && u.tf ? 'us' : !u.sp && !u.tf ? 'metric' : 'custom';
        let y = gt3.section(cv, P, x, 50, lw, 30 + 3 * 66, 'Units');
        let cy = gt3.row(cv, P, x, y, lw, 66, 'Preset', pre === 'custom' ? 'Your own mix, set below' : 'Sets both below', true);
        gt3.seg(cv, P, x + lw - 14, cy, [['us', 'US'], ['metric', 'Metric'], ['custom', 'Custom']], pre, (val) => {
            if (val === 'custom') return;
            this.set('units', val);
            ['unitSpeed', 'unitTemp'].forEach((k) => this.set(k, 'auto'));
        }, 'preset', 21);
        y += 66;
        [['Temperature', 'unitTemp', [['f', '°F'], ['c', '°C']], u.tf], ['Speed', 'unitSpeed', [['mph', 'mph'], ['kmh', 'km/h']], u.sp]].forEach(([n, k, opts, on]) => {
            cy = gt3.row(cv, P, x, y, lw, 66, n);
            gt3.seg(cv, P, x + lw - 14, cy, opts, on ? opts[0][0] : opts[1][0], (val) => this.set(k, val), 'unit:' + k);
            y += 66;
        });
        const px = x + lw + 16, pw = CR - px;
        y = gt3.section(cv, P, px, 50, pw, 30 + 2 * 66, 'Preview');
        gt3.row(cv, P, px, y, pw, 66, 'Coolant 96 °C', null, true);
        gt3.txt(cv, u.tf ? '205°' : '96°', px + pw - 16, y + 44, 34, P.text, { align: 'right' });
        gt3.row(cv, P, px, y + 66, pw, 66, 'Maps switch under');
        gt3.txt(cv, u.sp ? '3 MPH' : '5 KM/H', px + pw - 16, y + 66 + 44, 34, P.text, { align: 'right' });
    }

    valveTab(cv) {
        const P = this.P, w = (CW - 16) / 2, x = CX;
        let y = gt3.section(cv, P, x, 50, w, 30 + 3 * 74, 'Exhaust valve');
        let cy = gt3.row(cv, P, x, y, w, 74, 'At every start', 'Sent once the car is on', true);
        gt3.seg(cv, P, x + w - 14, cy, [['oem', 'OEM'], ['open', 'Open'], ['closed', 'Closed']], this.get('valveStart'), (val) => this.set('valveStart', val), 'valveStart');
        cy = gt3.row(cv, P, x, y + 74, w, 74, 'Hold open / closed', this.get('hold') === 'off' ? 'Off: the car takes over after ~20 s' : 'Sent again every 15 s');
        gt3.toggle(cv, P, x + w - 14, cy, this.get('hold') !== 'off', () => this.set('hold', this.get('hold') === 'off' ? 'on' : 'off'), 'hold');
        cy = gt3.row(cv, P, x, y + 148, w, 74, 'Closed: back to OEM above', 'Resumes 500 rpm below it');
        const it = this.item('closeLimit'), opts = (it && it.options) || [], cur = this.get('closeLimit'), j = opts.findIndex((o) => o[0] === cur);
        gt3.stepper(cv, P, x + w - 14, cy, cur === 'off' ? 'NEVER' : cur + ' RPM',
            j > 0 ? () => this.set('closeLimit', opts[j - 1][0]) : null, j < opts.length - 1 ? () => this.set('closeLimit', opts[j + 1][0]) : null, 'closeLimit', 150);
        const rx = x + w + 16;
        y = gt3.section(cv, P, rx, 50, w, 30 + 2 * 74, 'Max cooling');
        gt3.row(cv, P, rx, y, w, 74, 'Needs', 'MHD or MG Flasher, and the engine running (over 500 rpm)', true);
        gt3.row(cv, P, rx, y + 74, w, 74, 'Off', 'Always allowed');
    }

    /** iDrive's Engine sound as the burble switch: what On means, which signal, and which of the car's names is which choice. */
    burble(cv, bottom, v) {
        const P = this.P, w = 800, x = CX, S = this.opts.sound, s = S.view(), H = 56, h = 30 + 5 * H, ready = !s.error && s.pending === null, idle = s.pending === null;
        const y = gt3.section(cv, P, x, 50, w, h, 'Burble switch', 'MHD and Off pages');
        const cy = gt3.row(cv, P, x, y, w, H, 'On means', 'Off is always Reduced', true);
        gt3.seg(cv, P, x + w - 14, cy, [['sport', 'Sporty'], ['auto', 'Driving mode']], S.onChoice(), (val) => this.set('burbleOn', val), 'burbleOn', 21);
        const sy = gt3.row(cv, P, x, y + H, w, H, 'Car signal', ' ');
        gt3.fit(cv, s.source ? s.source + (s.error ? '' : s.up ? ' · on offer' : ' · not on offer') : 'none', x + 16, y + H + 47, 17, w - 270, s.up ? P.ok : P.dim);
        gt3.stepper(cv, P, x + w - 14, sy, s.sources ? (s.sourceAt + 1) + ' / ' + s.sources : '--', idle && s.sources > 1 ? () => S.stepSource(-1) : null, idle && s.sources > 1 ? () => S.stepSource(1) : null, 'burbleSource', 90);
        CHOICES.forEach((c, i) => {
            const id = c[0], got = !!s.saved[id], ry = y + (i + 2) * H, n = s.values.indexOf(s.at[id]);
            const cy2 = gt3.row(cv, P, x, ry, w, H, c[1], ' ');
            gt3.fit(cv, s.at[id] ? (got ? 'Tried: ' : 'Not tried: ') + s.at[id] : 'No value yet', x + 16, ry + 47, 17, w - 380, got ? P.ok : P.dim);
            const bw = gt3.tw(cv, 'TRY IT', 19) + 36;
            gt3.button(cv, P, x + w - 14 - bw, ry + 8, 'Try it', ready && n >= 0 ? () => { S.tryIt(id); } : null, 'try:' + id, got, 19);
            gt3.stepper(cv, P, x + w - 14 - bw - 20, cy2, n < 0 ? '--' : (n + 1) + ' / ' + s.values.length, idle && n >= 0 ? () => S.step(id, -1) : null, idle && n >= 0 ? () => S.step(id, 1) : null, 'burble:' + id, 90);
        });
        const ny = 50 + h + 26, msg = s.pending !== null ? 'Sending...' : s.note || (s.error ? 'Not available: ' + s.error : null);
        if (msg) gt3.fit(cv, msg, x + 4, ny, 21, w - 8, s.pending === null && (s.warn || (s.error && !s.note)) ? P.warm : P.ok);
        gt3.txt(cv, 'THIS SIGNAL IN THE CAR\'S LIST', x + 4, ny + 26, 17, P.dim);
        this.raw(cv, s.text || 'not read', x + 4, ny + 47, w - 8, P.text, 4);
        const rx = x + w + 16, rw = CR - rx;
        gt3.section(cv, P, rx, 50, rw, h, 'Set up once');
        ['1. Tap Try it next to Reduced.', '2. Look at Engine sound in iDrive.', '3. Not Reduced? Next value with +,', '    then try again.', '4. None of them works? Take the', '    next Car signal with +.', '5. Then Sporty and Driving mode.'].forEach((t, i) => gt3.fit(cv, t, rx + 16, 50 + 30 + 30 + i * 27, 20, rw - 32, P.text));
        if (Object.keys(s.saved).length) gt3.button(cv, P, rx + 16, 50 + h - 48, 'Start over', () => S.forget(), 'burbleForget', true, 17);
        gt3.txt(cv, 'VEHICLE TONE, AS THE CAR REPORTS IT', rx + 4, ny + 26, 17, P.dim);
        this.raw(cv, s.tone, rx + 4, ny + 47, rw - 8, P.text, 4);
    }
    /** A car value as it came, broken anywhere to fit w. */
    raw(cv, s, x, y, w, c, max) {
        let line = '', n = 0;
        for (const ch of s) {
            if (gt3.tw(cv, line + ch, 18) > w) { gt3.txt(cv, line, x, y + n * 22, 18, c); line = ''; if (++n >= max) return; }
            line += ch;
        }
        if (line) gt3.txt(cv, line, x, y + n * 22, 18, c);
    }

    system(cv, bottom, v) {
        let cy;
        const P = this.P, w = (CW - 16) / 2, x = CX;
        let y = gt3.section(cv, P, x, 50, w, 30 + 64 * 3, 'Display');
        cy = gt3.row(cv, P, x, y, w, 64, 'Box colour', P.name, true);
        gt3.swatches(cv, P, x + w - 14, cy, P.key, (val) => this.set('boxColour', val));
        // night dimming as Apex Telemetry's: the whole screen to 60 % after sunset (main.js, shared night.js)
        cy = gt3.row(cv, P, x, y + 64, w, 64, 'Night dimming', this.opts.isNight && this.opts.isNight() ? 'Dimmed now' : 'Dimmer after sunset');
        gt3.seg(cv, P, x + w - 14, cy, [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], this.get('pageDim') || 'auto', (val) => this.set('pageDim', val), 'pageDim');
        cy = gt3.row(cv, P, x, y + 128, w, 64, 'Time zone', 'Where sunset is worked out');
        gt3.stepSetting(cv, P, x + w - 14, cy, this.item('timeZone'), this.get('timeZone'), (val) => this.set('timeZone', val), (val) => tz.name(val), 200);
        gt3.note(cv, P, x + 4, 50 + 30 + 64 * 3 + 34, ['A value the car stops sending stays, dimmed with an amber dot,', 'held until the car answers again.']);
        const rx = x + w + 16, spec = this.ctx.spec;
        y = gt3.section(cv, P, rx, 50, w, 30 + 200, 'About');
        gt3.txt(cv, spec.title, rx + 16, y + 40, 32, P.text);
        gt3.txt(cv, 'v' + spec.version, rx + 24 + gt3.tw(cv, spec.title, 32), y + 40, 20, P.dim);
        gt3.txt(cv, 'Commands from cauliflowermossgrape\'s Engine Config', rx + 16, y + 74, 20, P.text);
        gt3.txt(cv, 'Car data: ' + (v.live ? 'live' : 'waiting for the car') + ' · link ' + (v.link ? 'up' : 'down'), rx + 16, y + 102, 20, v.live && v.link ? P.ok : P.warm);
        gt3.txt(cv, 'Back to the controls: Settings again, or the Controls tab.', rx + 16, y + 130, 17, P.dim);
        if (this.opts.openList) gt3.button(cv, P, rx + 16, y + 146, 'Every setting as a list', () => this.opts.openList(), 'list', true, 17);
    }
}

module.exports = Setup;
