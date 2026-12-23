'use strict';
/**
 * finder.js - looks through the head unit's own list of signals (every interface an app can ask for, the file the
 * installer checks each app against) for the iDrive settings we don't know the names of yet. Names and types only: the
 * file holds no values and nothing about the owner, and nothing is written or sent anywhere.
 *
 *   find(catalog) -> { topic: [{ iface, name, kind, access, inst, raw }] }
 *     kind 'field' | 'method' | 'event'; access r = can be read, s = sent on change, w = can be written
 *     raw: how the list describes it, with the types it names (what an app needs to use it)
 *   read(file) -> Promise of find()
 */
const fs = require('fs');

const FILE = '/etc/oap/someip/someip-interfaces.json';
const TOPICS = [
    { id: 'sound', name: 'Exhaust sound', re: /exhaust|(engine|motor|vehicle|drive|driving|active|sport|interior)_?sound|sound_?(design|setting|control|mode|character|generator)|abgas|auspuff/i, re2: /ASD(?![a-z])/ },
    { id: 'drl', name: 'Daytime lights', re: /day_?time_?(run|driv|light)|day_?(running|driving)|tagfahr|(driving|running)_?light/i, re2: /DRL|TFL/ },
    { id: 'clock', name: 'Car clock', re: /time_?zone|local_?time|date_?(and_?)?time|time_?(and_?)?date|(status|current|display)_?time(?![a-z])/i, re2: /UTC|Utc/ },
];
const RAW_MAX = 1400, MAX = 60;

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
    const fits = (t, s) => t.re.test(s) || t.re2.test(s);
    // what an app could set comes first
    const rank = (h) => (h.access.indexOf('w') >= 0 ? 0 : h.kind === 'method' ? 1 : 2);
    Object.keys(ifs).sort().forEach((iface) => {
        const d = ifs[iface], short = iface.split('.').pop();
        if (!isObj(d)) return;
        [['fields', 'field'], ['methods', 'method'], ['events', 'event'], ['broadcasts', 'event']].forEach((g) => {
            if (!isObj(d[g[0]])) return;
            Object.keys(d[g[0]]).forEach((name) => {
                const e = d[g[0]][name];
                TOPICS.forEach((t) => {
                    if (!fits(t, name) && !fits(t, short)) return;
                    out[t.id].push({ iface, name, kind: g[1], access: g[1] === 'field' && isObj(e) ? (e.getter ? 'r' : '') + (e.notifier ? 's' : '') + (e.setter ? 'w' : '') : '',
                        inst: inst[iface] === undefined ? '' : JSON.stringify(inst[iface]).slice(0, 80), entry: e });
                });
            });
        });
    });
    TOPICS.forEach((t) => {
        out[t.id] = out[t.id].map((h, i) => [h, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).slice(0, MAX).map((x) => x[0]);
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
