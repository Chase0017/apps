'use strict';
/**
 * test_sound.js - Apex DME Controls' burble switch (sound.js) on a pretend car. The value names are made up: the real
 * ones aren't published. The list's format is the head unit's.   node tools/test_sound.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sound, describe, IFACE, FIELD, ASD_IFACE, ASD_FIELD } = require('../apps/apex_dme_controls/sound');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex_sound_')), file = path.join(dir, 'cat.json');
const E = { type: 'enum', items: { KLANG_MODUS: 1, KLANG_SPORT: 2, KLANG_MITTE: 3, KLANG_REDUZIERT: 4, SIGNAL_UNBEFUELLT: 15 } };
const catalog = (o) => ({ instanceIDs: { [IFACE]: { Front: 7, Gone: 0 } }, datatypes: Object.assign({ Outer: { type: 'struct', members: [{ name: 'engineSound', dataRef: 'Alias' }] }, Alias: { type: 'typedef', dataRef: 'E' }, E }, o.types),
    interfaces: { [IFACE]: { fields: { [FIELD]: { getter: { id: o.getter || 0 }, setter: { id: 5 }, dataRef: o.ref || 'Outer' } } }, [ASD_IFACE]: { fields: { [ASD_FIELD]: { getter: { id: 0 }, setter: { id: 2 }, dataRef: 'E' } } } } });

function rig(o) {
    const c = Object.assign({ value: { engineSound: 'KLANG_MITTE' }, writes: [], inst: [], on: 'sport', reads: 0 }, o);
    fs.writeFileSync(file, JSON.stringify(catalog(c)));
    const ctx = { dataDir: dir, log: { info() {}, warn() {} }, settings: { get: () => c.on }, signals: {
        proxy: async (i, n) => { if (c.noConfig) throw new Error('no SOME/IP config'); c.inst.push([i, n]); return { i, getValue: async () => { c.reads++; return c.value; } }; },
        onAvailable: async (p, fn) => { if (!c.away) fn(true); },
        set: async (p, f, v) => { c.writes.push([p.i, f, v]); if (c.refuse) throw new Error('no access'); if (!c.stuck) c.value = v; } } };
    c.s = new Sound(ctx, { catalog: file, sleep: () => Promise.resolve() });
    c.go = async () => { await c.s.start(); clearInterval(c.s._timer); await new Promise((r) => setImmediate(r)); return c; };
    return c;
}
const fresh = async (o) => { const c = await rig(o).go(); c.s.forget(); return c; };

(async () => {
    // the description: id 0 is no access, "no value" names are never offered
    let d = describe(catalog({}), IFACE, FIELD);
    assert.strictEqual(d.access, 'w'); assert.deepStrictEqual(d.values, ['KLANG_MODUS', 'KLANG_SPORT', 'KLANG_MITTE', 'KLANG_REDUZIERT']); assert.strictEqual(d.why, null);
    assert.deepStrictEqual(d.make('KLANG_SPORT'), { engineSound: 'KLANG_SPORT' }); assert.strictEqual(d.pick({ engineSound: 2 }), 'KLANG_SPORT'); assert(/KLANG_REDUZIERT=4/.test(d.text));
    // a second part is filled with its own "no value" name; one that has none is not guessed at
    d = describe(catalog({ types: { Outer: { type: 'struct', members: [{ name: 'engineSound', dataRef: 'E' }, { name: 'other', dataRef: 'E' }] } } }), IFACE, FIELD);
    assert.deepStrictEqual(d.make('KLANG_SPORT'), { engineSound: 'KLANG_SPORT', other: 'SIGNAL_UNBEFUELLT' });
    d = describe(catalog({ types: { Outer: { type: 'struct', members: [{ name: 'engineSound', dataRef: 'E' }, { name: 'level', dataRef: 'UInt8' }] } } }), IFACE, FIELD); assert(d.why && !d.make);
    assert(describe(catalog({ ref: 'UInt8' }), IFACE, FIELD).why); assert(describe({ interfaces: {} }, IFACE, FIELD).why); assert.strictEqual(describe(catalog({ ref: 'E' }), IFACE, FIELD).make('X'), 'X');

    // write-only: never read, nothing sent until each choice was tried
    let c = await fresh();
    assert.deepStrictEqual(c.inst, [[IFACE, 'Front']]); assert(/Set up/.test(c.s.block())); await c.s.set(false); assert.deepStrictEqual(c.writes, []);
    assert.deepStrictEqual(c.s.at, { reduced: 'KLANG_REDUZIERT', sport: 'KLANG_SPORT', auto: 'KLANG_MODUS' });
    await c.s.tryIt('reduced'); assert(c.s.block()); await c.s.tryIt('sport'); assert.strictEqual(c.s.block(), null);
    await c.s.set(false); assert.deepStrictEqual(c.writes.pop(), [IFACE, FIELD, { engineSound: 'KLANG_REDUZIERT' }]); assert.strictEqual(c.s.view().on, false); assert(/^sent: /.test(c.s.view().name));
    await c.s.set(true); assert.strictEqual(c.writes.pop()[2].engineSound, 'KLANG_SPORT'); assert.strictEqual(c.s.view().on, true); assert.strictEqual(c.reads, 0);
    // On as driving mode needs its own try; one name can't be two choices; another step undoes a saved one
    c.on = 'auto'; assert(c.s.block()); c.s.step('auto', 1); assert.strictEqual(c.s.at.auto, 'KLANG_SPORT'); const n = c.writes.length; await c.s.tryIt('auto'); assert.strictEqual(c.writes.length, n); assert(/Already/.test(c.s.note));
    c.s.step('auto', -1); await c.s.tryIt('auto'); assert.strictEqual(c.s.block(), null); c.s.step('reduced', 1); assert(c.s.block()); c.s.step('reduced', -1); await c.s.tryIt('reduced');
    // kept over a restart, but what the car has now isn't known
    c = await rig({}).go(); assert.strictEqual(c.s.block(), null); assert.strictEqual(c.s.view().on, null);
    c.refuse = true; await c.s.set(false); assert(/didn't take it: no access/.test(c.s.note)); assert.strictEqual(c.s.view().on, null); assert.strictEqual(c.s.pending, null);

    // readable: what the car has decides, not what was sent
    c = await rig({ getter: 3 }).go(); assert.strictEqual(c.s.view().name, 'another choice');
    await c.s.set(false); assert.strictEqual(c.s.view().on, false); assert.strictEqual(c.s.view().name, 'Reduced');
    c.stuck = true; await c.s.set(true); assert(/old setting/.test(c.s.note)); assert.strictEqual(c.s.view().on, false);

    // left out at install, or no answer: blocked, nothing sent
    for (const o of [{ noConfig: true }, { away: true }]) { c = await rig(o).go(); assert(c.s.block()); await c.s.set(true); await c.s.tryIt('sport'); assert.deepStrictEqual(c.writes, []); }
    c.s.forget(); assert.deepStrictEqual(rig({}).s.saved, {});
    console.log('Burble switch: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
