'use strict';
/**
 * finder.js - looks through the head unit's own list of signals (every interface an app can ask for, the file the
 * installer checks each app against) for the iDrive settings we don't know the names of yet. Names and types only: the
 * file holds no values and nothing about the owner, and nothing is written or sent anywhere.
 *
 *   find(catalog) -> { topic: [{ iface, name, kind, access, inst, raw }] }
 *     kind 'field' | 'method' | 'event'; access r = can be read, s = sent on change, w = can be written
 *     why 'menu': found by the menu's own choices, not by its name
 *     raw: how the list describes it, with the types it names (what an app needs to use it)
 *   read(file) -> Promise of find()
 */
const fs = require('fs');

const FILE = '/etc/oap/someip/someip-interfaces.json';
const TOPICS = [
    { id: 'sound', name: 'Engine sound', re: /exhaust|(engine|motor|vehicle|drive|driving|active|sport|interior|powertrain)_?(sound|noise|acoustic)|(sound|acoustic)_?(design|setting|control|mode|character|generator|profile|level|type)|abgas|auspuff|akustik/i, re2: /ASD(?![a-z])/,
        // iDrive's menu (Chase's photo, Dec 24 2026): Depending on driving mode, Sporty, Balanced, Reduced
        menu: [/balanced|ausgewogen/i, /reduced|reduziert/i] },
    { id: 'drl', name: 'Exterior lights', re: /day_?time_?(run|driv|light)|day_?(light|running|driving)|tagfahr|(driving|running)_?light|(exterior|external|outside|outer)_?light|aussenlicht/i, re2: /DRL|TFL/,
        // its neighbours in Exterior lighting: One-touch turn signal, Welcome and goodbye, Door handle lights
        near: /(one_?touch|comfort|tip|triple)_?(turn|blink|flash|indicat)|tipp?blink|(welcome|goodbye)_?(light|scen)|door_?handle_?(light|illum)|(light|illum)\w*door_?handle/i },
    { id: 'clock', name: 'Car clock', re: /time_?zone|local_?time|date_?(and_?)?time|time_?(and_?)?date|(status|current|display)_?time(?![a-z])/i, re2: /UTC|Utc/ },
    // Daytime driving lights isn't in the list under its own name (Chase's photos, Dec 28 2026). Engine sound turned out to be
    // "operationIndividualization...", ASD "personalization...": so every settable one named like that, and every settable light
    { id: 'more', name: 'Settable', settable: true, re: /individuali[sz]|personali[sz]|light|lamp|licht|leucht/i, re2: /FRL|KFL/, not: /ambient|ambiente|interior|highlight|backlight|lightprofile|twilight/i, first: /light|lamp|licht|leucht/i },
];
const RAW_MAX = 1400, MAX = 60;

/** An access with id 0 is none: the car lists it, but BMW's installer refuses an app that asks for it. */
const has = (o) => !!o && !(typeof o === 'object' && Number(o.id) === 0 && o.id !== undefined);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

/** The entry as text, then each type it names, looked up in the list's other sections (two levels deep). */
function describe(cat, entry) {
    const parts = [JSON.stringify(entry)], seen = {};
    const secs = Object.keys(cat).filter((s) => s !== 'interfaces' && s !== 'instanceIDs' && isObj(cat[s]));
    const walk = (o, depth) => {
        if (typeof o === 'string') {
            if (seen[o] || depth > 2) return;
            secs.forEach((sec) => {
                if (seen[o] || !Object.prototype.hasOwnProperty.call(cat[sec], o)) return;
                seen[o] = true;
                parts.push(o + ' = ' + JSON.stringify(cat[sec][o]));
                walk(cat[sec][o], depth + 1);
            });
        } else if (o && typeof o === 'object') Object.keys(o).forEach((k) => walk(o[k], depth));
    };
    walk(entry, 0);
    const s = parts.join('   ');
    return s.length > RAW_MAX ? s.slice(0, RAW_MAX) + ' ...' : s;
}

function find(cat) {
    const ifs = cat && cat.interfaces;
    if (!isObj(ifs)) throw new Error('the list has no interfaces in it');
    const inst = isObj(cat.instanceIDs) ? cat.instanceIDs : {}, out = {};
    TOPICS.forEach((t) => { out[t.id] = []; });
    const fits = (t, s) => t.re.test(s) || t.re2.test(s) || !!(t.near && t.near.test(s));
    // the types in the list that hold every one of a menu's choices, by topic
    const menus = {};
    TOPICS.forEach((t) => {
        if (!t.menu) return;
        const all = (o) => { const s = JSON.stringify(o) || ''; return t.menu.every((re) => re.test(s)); };
        menus[t.id] = { all, types: [] };
        Object.keys(cat).forEach((sec) => {
            if (sec === 'interfaces' || sec === 'instanceIDs' || !isObj(cat[sec])) return;
            Object.keys(cat[sec]).forEach((k) => { if (all(cat[sec][k])) menus[t.id].types.push(JSON.stringify(k)); });
        });
    });
    const byMenu = (t, e) => { const m = menus[t.id]; if (!m) return false; if (m.all(e)) return true; if (!m.types.length) return false; const s = JSON.stringify(e) || ''; return m.types.some((k) => s.indexOf(k) >= 0); };
    // what an app could set comes first
    const rank = (h, t) => (t.first && !t.first.test(h.name + ' ' + h.iface.split('.').pop()) ? 10 : 0) + (h.why === 'menu' ? -1 : h.access.indexOf('w') >= 0 ? 0 : h.kind === 'method' ? 1 : 2);
    Object.keys(ifs).sort().forEach((iface) => {
        const d = ifs[iface], short = iface.split('.').pop();
        if (!isObj(d)) return;
        [['fields', 'field'], ['methods', 'method'], ['events', 'event'], ['broadcasts', 'event']].forEach((g) => {
            if (!isObj(d[g[0]])) return;
            Object.keys(d[g[0]]).forEach((name) => {
                const e = d[g[0]][name];
                TOPICS.forEach((t) => {
                    const menu = byMenu(t, e);
                    if (!menu && !fits(t, name) && !fits(t, short)) return;
                    if (t.not && t.not.test(name + ' ' + short)) return;
                    if (t.settable && g[1] !== 'method' && !(g[1] === 'field' && isObj(e) && has(e.setter))) return;
                    out[t.id].push({ iface, name, why: menu ? 'menu' : 'name', kind: g[1], access: g[1] === 'field' && isObj(e) ? (has(e.getter) ? 'r' : '') + (has(e.notifier) ? 's' : '') + (has(e.setter) ? 'w' : '') : '',
                        inst: inst[iface] === undefined ? '' : JSON.stringify(inst[iface]).slice(0, 80), entry: e });
                });
            });
        });
    });
    TOPICS.forEach((t) => {
        out[t.id] = out[t.id].map((h, i) => [h, i]).sort((a, b) => rank(a[0], t) - rank(b[0], t) || a[1] - b[1]).slice(0, MAX).map((x) => x[0]);
        out[t.id].forEach((h) => { h.raw = describe(cat, h.entry); delete h.entry; });
    });
    return out;
}

function read(file) {
    return new Promise((res, rej) => fs.readFile(file || FILE, 'utf8', (e, s) => {
        if (e) { rej(new Error(e.code === 'EACCES' ? 'the head unit doesn\'t let apps read its signal list' : 'no signal list on this head unit (' + (e.code || e) + ')')); return; }
        try { res(find(JSON.parse(s))); } catch (x) { rej(x); }
    }));
}

module.exports = { find, read, TOPICS, FILE };
