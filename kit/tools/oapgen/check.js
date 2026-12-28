'use strict';
/**
 * check.js - which optional interfaces BMW's own generator refuses on this head unit (bmw-cluster addition).
 *
 *   node check.js <someip-interfaces.json> <manifest.json> <optional.json> <result.json>
 *
 * The installer refuses the whole app when the generator throws, whatever the reason. So the build (kit/tools/build.py)
 * asks it first: the manifest without its optional interfaces, then with one more of them at a time. result.json is
 * { ran: true, refused: { interface: "what the generator said" } }. If the manifest without them doesn't pass here
 * either (no generator, another firmware), nothing can be told: { ran: false, why, refused: {} }. Writes only to a
 * temporary folder. Node 8 compatible.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const gen = require('./gen');

const [catalog, manifestFile, optionalFile, resultFile] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')), optional = JSON.parse(fs.readFileSync(optionalFile, 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-sig-'));

/** An app's uid the catalog knows: the platform's own interfaces have one instance per uid, and any other is refused. */
function someUid() {
    const ids = JSON.parse(fs.readFileSync(catalog, 'utf8')).instanceIDs || {};
    const own = Object.keys(manifest.proxies).filter((i) => /\$\{userId\}/.test(JSON.stringify(manifest.proxies[i])) && ids[i]);
    const uids = own.map((i) => Object.keys(ids[i]).filter((k) => /^\d{4,}$/.test(k) && ids[i][k]));
    return (uids[0] || []).find((u) => uids.every((l) => l.indexOf(u) >= 0)) || '12200';
}
const uid = someUid();

function refused(leaveOut) {
    const m = JSON.parse(JSON.stringify(manifest)), f = path.join(tmp, 'manifest.json'), out = path.join(tmp, 'out');
    leaveOut.forEach((i) => { delete m.proxies[i]; });
    fs.writeFileSync(f, JSON.stringify(m));
    try { gen.main([catalog, f, uid, out]); return null; } catch (e) { return String((e && e.message) || e) || 'refused'; }
}

const res = { ran: true, refused: {} }, left = optional.filter((i) => manifest.proxies[i]);
const base = refused(left);
if (base) { res.ran = false; res.why = base; }
else while (left.length) {
    const i = left.shift(), why = refused(left.concat(Object.keys(res.refused)));
    if (why) res.refused[i] = why;
}
fs.writeFileSync(resultFile, JSON.stringify(res));
try { const out = path.join(tmp, 'out'); if (fs.existsSync(out)) { fs.readdirSync(out).forEach((n) => fs.unlinkSync(path.join(out, n))); fs.rmdirSync(out); } fs.unlinkSync(path.join(tmp, 'manifest.json')); fs.rmdirSync(tmp); } catch (e) { /* a temporary folder left behind */ }
