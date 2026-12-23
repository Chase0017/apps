'use strict';
/**
 * setup.js - Apex Light Controls' settings page: Car signals (finder.js: the head unit's own list searched for the
 * iDrive settings we don't know the names of yet) and System. The GT3 look of shared/gt3ui.js.
 */
const gt3 = require('./gt3ui');
const tz = require('./tz');
const finder = require('./finder');
const { wrap } = require('./draw');

const CX = 288, CR = 1584, CW = CR - CX, ROWS = 7;

class Setup {
    /** opts: { kick(), close(), openList(), isNight() } */
    constructor(ctx, opts) { this.ctx = ctx; this.opts = opts; this.tab = 'signals'; this.topic = 'sound'; this.page = 0; this.pick = null; this.hits = null; this.state = null; }
    get(k) { return this.ctx.settings.get(k); }
    set(k, v) { if (this.get(k) !== v) this.ctx.settings.set(k, v); this.opts.kick(); }

    search() {
        if (this.state === 'busy') return;
        this.state = 'busy'; this.hits = null; this.pick = null; this.opts.kick();
        // once the page has said it is reading: the list is big, and parsing it holds the app for a moment
        setTimeout(() => finder.read().then((h) => {
            this.hits = h; this.state = null;
            finder.TOPICS.forEach((t) => h[t.id].forEach((x) => this.ctx.log.info('signal ' + t.id + ': ' + x.iface + '.' + x.name + ' ' + x.kind + ' ' + x.access + ' @' + x.inst + ' ' + x.raw)));
        }).catch((e) => { this.state = String(e && e.message || e); }).then(() => this.opts.kick()), 400);
    }

    draw(cv, bottom, link) {
        const P = this.P = gt3.palette(this.get('boxColour'));
        cv.clear(P.bg);
        const n = this.hits ? finder.TOPICS.reduce((a, t) => a + this.hits[t.id].length, 0) : null;
        const tabs = [{ id: 'back', name: 'Controls', icon: 'back', value: 'strobe, ghost, normal' },
            { id: 'signals', name: 'Car signals', icon: 'data', value: n === null ? 'not searched yet' : n + ' found' },
            { id: 'system', name: 'System', icon: 'screen', value: 'v' + this.ctx.spec.version }];
        gt3.rail(cv, P, 16, 50, 252, bottom, tabs, this.tab, (id) => { if (id === 'back') this.opts.close(); else { this.tab = id; this.opts.kick(); } });
        if (this.tab === 'system') this.system(cv, link); else this.signals(cv, bottom);
    }

    signals(cv, bottom) {
        const P = this.P, x = CX, w = CW;
        const y = gt3.section(cv, P, x, 50, w, bottom - 50, 'Car signals', 'names only, nothing is changed');
        if (!this.hits) {
            const busy = this.state === 'busy';
            const ny = wrap(cv, 'Searches the head unit\'s own list for three things nobody has published: the exhaust sound setting (for a burble switch), the daytime driving lights setting, and the car\'s clock. Take a photo of what it finds, then tap the likely ones and photograph their details.', x + 16, y + 40, w - 32, 23, P.text);
            gt3.button(cv, P, x + 16, ny + 10, busy ? 'Reading the list...' : 'Search the list', busy ? null : () => this.search(), 'search', false, 26);
            if (this.state && !busy) wrap(cv, 'It didn\'t work: ' + this.state + '.', x + 16, ny + 100, w - 32, 23, P.warm);
            return;
        }
        if (this.pick) { this.details(cv, bottom, x, y, w); return; }
        gt3.seg(cv, P, x + w - 14, y + 28, finder.TOPICS.map((t) => [t.id, t.name + ' ' + this.hits[t.id].length]), this.topic, (t) => { this.topic = t; this.page = 0; this.opts.kick(); }, 'topic', 21);
        const list = this.hits[this.topic], pages = Math.max(1, Math.ceil(list.length / ROWS));
        gt3.txt(cv, 'TAP ONE FOR ITS DETAILS · GREEN CAN BE SET', x + 16, y + 36, 19, P.dim);
        if (!list.length) gt3.txt(cv, 'Nothing by that name in the list. A photo of this helps too.', x + 16, y + 100, 23, P.warm);
        list.slice(this.page * ROWS, (this.page + 1) * ROWS).forEach((h, i) => {
            const ry = y + 58 + i * 42;
            cv.fillRect(x + 2, ry, w - 4, 1, P.line);
            gt3.fit(cv, h.name, x + 16, ry + 28, 22, 560, h.access.indexOf('w') >= 0 ? P.ok : P.text);
            gt3.fit(cv, h.iface.replace(/^de\.bmw\./, ''), x + 596, ry + 28, 18, 540, P.dim);
            gt3.txt(cv, h.kind + (h.access ? ' ' + h.access : ''), x + w - 16, ry + 28, 18, P.dim, { align: 'right' });
            cv.target(x + 2, ry, w - 4, 42, () => { this.pick = h; this.opts.kick(); }, 'hit:' + (this.page * ROWS + i), 3);
        });
        if (pages > 1) {
            gt3.stepper(cv, P, x + w - 14, bottom - 24, (this.page + 1) + ' / ' + pages, this.page > 0 ? () => { this.page--; this.opts.kick(); } : null,
                this.page < pages - 1 ? () => { this.page++; this.opts.kick(); } : null, 'page', 90);
        }
    }

    details(cv, bottom, x, y, w) {
        const P = this.P, h = this.pick, size = 19;
        gt3.fit(cv, h.iface, x + 16, y + 34, 22, w - 200, P.dim);
        gt3.fit(cv, h.name, x + 16, y + 70, 32, w - 200, P.text);
        gt3.fit(cv, h.kind + (h.access ? ' · ' + h.access : '') + (h.inst ? ' · instance ' + h.inst : ''), x + 16, y + 98, 20, w - 32, P.dim);
        gt3.button(cv, P, x + w - 130, y + 14, 'Back', () => { this.pick = null; this.opts.kick(); }, 'pickBack', true, 24);
        // broken anywhere: the description has hardly a space in it
        let line = '', ly = y + 132;
        for (const ch of h.raw) {
            if (gt3.tw(cv, line + ch, size) > w - 32) { gt3.txt(cv, line, x + 16, ly, size, P.text); ly += 23; line = ''; if (ly > bottom - 12) return; }
            line += ch;
        }
        if (line) gt3.txt(cv, line, x + 16, ly, size, P.text);
    }

    system(cv, link) {
        const P = this.P, w = (CW - 16) / 2, x = CX, item = (k) => this.ctx.settings.item(k);
        let y = gt3.section(cv, P, x, 50, w, 30 + 64 * 3, 'Display');
        let cy = gt3.row(cv, P, x, y, w, 64, 'Box colour', P.name, true);
        gt3.swatches(cv, P, x + w - 14, cy, P.key, (v) => this.set('boxColour', v));
        cy = gt3.row(cv, P, x, y + 64, w, 64, 'Night dimming', this.opts.isNight && this.opts.isNight() ? 'Dimmed now' : 'Dimmer after sunset');
        gt3.seg(cv, P, x + w - 14, cy, [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], this.get('pageDim') || 'auto', (v) => this.set('pageDim', v), 'pageDim');
        cy = gt3.row(cv, P, x, y + 128, w, 64, 'Time zone', 'Where sunset is worked out');
        gt3.stepSetting(cv, P, x + w - 14, cy, item('timeZone'), this.get('timeZone'), (v) => this.set('timeZone', v), (v) => tz.name(v), 200);
        const rx = x + w + 16, spec = this.ctx.spec;
        y = gt3.section(cv, P, rx, 50, w, 30 + 200, 'About');
        gt3.txt(cv, spec.title, rx + 16, y + 40, 32, P.text);
        gt3.txt(cv, 'v' + spec.version, rx + 24 + gt3.tw(cv, spec.title, 32), y + 40, 20, P.dim);
        gt3.txt(cv, 'Lamp commands from cauliflowermossgrape\'s Ambient config', rx + 16, y + 74, 20, P.text);
        gt3.txt(cv, 'Diagnostic link ' + (link ? 'up' : 'down'), rx + 16, y + 102, 20, link ? P.ok : P.warm);
        gt3.txt(cv, 'Off-road and show use only. Works in Park, standing still.', rx + 16, y + 130, 17, P.dim);
        if (this.opts.openList) gt3.button(cv, P, rx + 16, y + 146, 'Every setting as a list', () => this.opts.openList(), 'list', true, 17);
    }
}

module.exports = Setup;
