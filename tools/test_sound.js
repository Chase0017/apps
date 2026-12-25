'use strict';
/**
 * test_sound.js - Apex DME Controls' burble switch (sound.js) on a pretend car. The values are made up on purpose:
 * the real ones aren't published, and the switch must work whatever they look like.   node tools/test_sound.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sound, key, IFACE, FIELD } = require('../apps/apex_dme_controls/sound');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex_sound_'));
const cat = path.join(dir, 'cat.json');
fs.writeFileSync(cat, JSON.stringify({ instanceIDs: { [IFACE]: { Front: 7 } } }));

function rig(o) {
    const c = Object.assign({ value: { a: 1, mode: 'X1' }, writes: [], inst: [], on: 'sport', stuck: false, refuse: false, silent: false }, o);
    const ctx = { dataDir: dir, log: { info() {}, warn() {} }, settings: { get: () => c.on }, signals: {
        proxy: async (i, n) => { c.inst.push([i, n]); return { i, getValue: async () => { if (c.silent) throw new Error('timeout'); return i === IFACE ? c.value : { asd: 1 }; } }; },
        onAvailable: async (p, fn) => { fn(true); },
        set: async (p, f, v) => { c.writes.push([p.i, f, v]); if (c.refuse) throw new Error('no access'); if (!c.stuck) c.value = { mode: v.mode, a: v.a }; } } };
    c.s = new Sound(ctx, { catalog: cat, sleep: () => Promise.resolve() });
    c.read = () => c.s._read(c.s.main);
    c.go = async () => { await c.s.start(); clearInterval(c.s._timer); await c.read(); await new Promise((r) => setImmediate(r)); };
    return c;
}
const pick = async (c, mode) => { c.value = { a: 1, mode }; await c.read(); };

(async () => {
    assert.strictEqual(key({ b: 1, a: [2, { d: 1, c: 'x' }] }), key({ a: [2, { c: 'x', d: 1 }], b: 1 }));

    // nothing saved: nothing is ever written
    let c = rig(); await c.go();
    assert.deepStrictEqual(c.inst[0], [IFACE, 'Front'], 'the instance comes from the car\'s list');
    assert(/Set up/.test(c.s.block())); await c.s.set(false); await c.s.set(true); assert.deepStrictEqual(c.writes, []);

    // saved from the car; one value can't stand for two choices
    await pick(c, 'R'); c.s.learn('reduced'); c.s.learn('sport');
    assert(c.s.learned.sport === undefined && /Same value/.test(c.s.note)); assert(c.s.block());
    await pick(c, 'S'); c.s.learn('sport'); assert.strictEqual(c.s.block(), null); assert.strictEqual(c.s.view().on, true);

    // off and on write exactly what the car gave, to that field only
    await c.s.set(false); assert.deepStrictEqual(c.writes, [[IFACE, FIELD, { a: 1, mode: 'R' }]]); assert.strictEqual(c.s.view().on, false); assert.strictEqual(c.s.view().warn, false);
    await c.s.set(true); assert.strictEqual(c.writes[1][2].mode, 'S'); assert.strictEqual(c.s.view().on, true);

    // On as Depending on driving mode needs its own value
    c.on = 'auto'; assert(c.s.block()); await pick(c, 'D'); c.s.learn('auto'); await c.s.set(false); await c.s.set(true); assert.strictEqual(c.value.mode, 'D');
    // Balanced, picked in iDrive: neither on nor off
    await pick(c, 'B'); assert.strictEqual(c.s.view().on, null); assert.strictEqual(c.s.view().name, 'Another choice');

    // saved over a restart; a car that ignores or refuses it is reported, never shown as done
    c = rig({ stuck: true, value: { a: 1, mode: 'S' } }); await c.go(); assert.strictEqual(c.s.block(), null);
    await c.s.set(false); assert.strictEqual(c.s.view().on, true); assert(/still reads/.test(c.s.note)); assert.strictEqual(c.s.pending, null);
    c.refuse = true; await c.s.set(false); assert(/refused it: no access/.test(c.s.note)); assert.strictEqual(c.s.pending, null);
    // no answer: no switch, and the old value is not kept as if it were true
    c.silent = true; await c.read(); assert(/No engine sound/.test(c.s.block())); assert.strictEqual(c.s.view().on, null);
    const n = c.writes.length; await c.s.set(true); c.s.learn('sport'); assert.strictEqual(c.writes.length, n);
    c.s.forget(); assert.deepStrictEqual(rig().s.learned, {});
    console.log('Burble switch: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
