'use strict';
/**
 * test_sound.js - Apex DME Controls' burble switch (sound.js) on a pretend car. The two signals' value names are from
 * Chase's X3 (Dec 29 2026); which one iDrive's menu uses is unknown.   node tools/test_sound.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sound, describe, IFACE, FIELD, ASD_IFACE, ASD_FIELD, TONE } = require('../apps/apex_dme_controls/sound');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex_sound_')), file = path.join(dir, 'cat.json');
const ST = 'operationAdjustProminenceEngineSoundVehicleStartup', DR = 'operationAdjustProminenceEngineSoundVehicle', AS = 'personalisationRequestASD';
const E = { type: 'enum', items: { AUSGEWOGEN: 2, KEINE_AENDERUNG: 6, MAXIMAL: 5, MINIMAL: 1, PROMINENT: 3, RESERVIERT_MELDET_FEHLER: 14, RESERVIERT_NICHT_VERFUEGBAR: 13, SEHR_PROMINENT: 4, SIGNAL_UNBEFUELLT: 15, SILENT: 0 } };
const A = { type: 'enum', items: { ASD_DEAKTIVIERT: 0, GRUNDSOUND_1: 1, GRUNDSOUND_2: 2, GRUNDSOUND_3: 3, GRUNDSOUND_4: 4, KEINE_AENDERUNG: 14, SIGNAL_UNGUELTIG: 15 } };
const catalog = (o) => { const c = { instanceIDs: { [IFACE]: { Front: 7, Gone: 0 }, [ASD_IFACE]: { 1: 9 } },
    datatypes: Object.assign({ Eng: { type: 'struct', members: [{ name: ST, dataRef: 'Alias' }, { name: DR, dataRef: 'E' }] }, Alias: { type: 'typedef', dataRef: 'E' }, E, Asd: { type: 'struct', members: [{ name: AS, dataRef: 'A' }] }, A }, o.types),
    interfaces: { [IFACE]: { fields: { [FIELD]: { getter: { id: 0 }, setter: { id: 5 }, dataRef: o.ref || 'Eng' } } },
        [ASD_IFACE]: { fields: { [ASD_FIELD]: { getter: { id: o.getter || 0 }, setter: { id: 2 }, dataRef: 'Asd' }, [TONE]: { getter: { id: 3 }, notifier: { id: 4 }, dataRef: 'Asd' } } } } };
    (o.without || []).forEach((i) => { delete c.interfaces[i]; }); return c; };

function rig(o) {
    const c = Object.assign({ value: { [AS]: 'GRUNDSOUND_4' }, writes: [], inst: [], on: 'sport', reads: 0, up: [ASD_IFACE], no: [] }, o);
    fs.writeFileSync(file, JSON.stringify(catalog(c)));
    const ctx = { dataDir: dir, log: { info() {}, warn() {} }, settings: { get: () => c.on }, signals: {
        proxy: async (i, n) => { if (c.no.indexOf(i) >= 0) throw new Error('no SOME/IP config'); c.inst.push([i, n]); return { i, getValue: async (f) => { if (f === TONE) return { tone: 'X' }; c.reads++; return c.value; } }; },
        on: async (p, f, fn) => { c.tone = fn; },
        onAvailable: async (p, fn) => { c.offer = c.offer || {}; c.offer[p.i] = fn; if (c.up.indexOf(p.i) >= 0) fn(true); },
        set: async (p, f, v) => { c.writes.push([p.i, f, v]); if (c.refuse) throw new Error('no access'); if (!c.stuck) c.value = v; } } };
    c.s = new Sound(ctx, { catalog: file, sleep: () => Promise.resolve() });
    c.go = async () => { await c.s.start(); clearInterval(c.s._timer); await new Promise((r) => setImmediate(r)); return c; };
    return c;
}
const wipe = () => { try { fs.unlinkSync(path.join(dir, 'engine_sound.json')); } catch (e) { /* none */ } };
const fresh = (o) => { wipe(); return rig(o).go(); };

(async () => {
    // the description: id 0 is no access; "no change" and "no value" names are never offered, but fill the other part
    let d = describe(catalog({}), IFACE, FIELD, DR);
    assert.strictEqual(d.access, 'w'); assert.deepStrictEqual(d.parts, [ST, DR]); assert.strictEqual(d.why, null);
    assert.deepStrictEqual(d.values, ['SILENT', 'MINIMAL', 'AUSGEWOGEN', 'PROMINENT', 'SEHR_PROMINENT', 'MAXIMAL']);
    assert.deepStrictEqual(d.make('MINIMAL'), { [ST]: 'KEINE_AENDERUNG', [DR]: 'MINIMAL' }); assert.strictEqual(d.pick({ [DR]: 1 }), 'MINIMAL');
    d = describe(catalog({}), ASD_IFACE, ASD_FIELD); assert.deepStrictEqual(d.values, ['ASD_DEAKTIVIERT', 'GRUNDSOUND_1', 'GRUNDSOUND_2', 'GRUNDSOUND_3', 'GRUNDSOUND_4']); assert.deepStrictEqual(d.make('GRUNDSOUND_2'), { [AS]: 'GRUNDSOUND_2' });
    // a part that has no such name is not guessed at
    d = describe(catalog({ types: { Eng: { type: 'struct', members: [{ name: DR, dataRef: 'E' }, { name: 'level', dataRef: 'UInt8' }] } } }), IFACE, FIELD); assert(d.why && !d.make);
    assert(describe(catalog({ ref: 'UInt8' }), IFACE, FIELD).why); assert(describe({ interfaces: {} }, IFACE, FIELD).why);

    // the signal on offer comes first; nothing is sent until each choice was tried; starts differ and never at "off"
    let c = await fresh(), v = c.s.view();
    assert.deepStrictEqual(c.inst, [[ASD_IFACE, '1'], [IFACE, 'Front']]); assert.strictEqual(v.source, AS); assert.strictEqual(v.sources, 3); assert(v.up); assert.strictEqual(v.tone, 'tone=X');
    assert(/Set up/.test(c.s.block())); await c.s.set(false); assert.deepStrictEqual(c.writes, []);
    assert.deepStrictEqual(v.at, { reduced: 'GRUNDSOUND_1', sport: 'GRUNDSOUND_2', auto: 'GRUNDSOUND_3' });
    await c.s.tryIt('reduced'); assert(c.s.block()); await c.s.tryIt('sport'); assert.strictEqual(c.s.block(), null);
    await c.s.set(false); assert.deepStrictEqual(c.writes.pop(), [ASD_IFACE, ASD_FIELD, { [AS]: 'GRUNDSOUND_1' }]); assert.strictEqual(c.s.view().on, false); assert(/^sent: /.test(c.s.view().name));
    await c.s.set(true); assert.strictEqual(c.writes.pop()[2][AS], 'GRUNDSOUND_2'); assert.strictEqual(c.s.view().on, true); assert.strictEqual(c.reads, 0);
    // On as driving mode needs its own try; one name can't be two choices; another step undoes a saved one
    c.on = 'auto'; assert(c.s.block()); c.s.step('auto', -1); const n = c.writes.length; await c.s.tryIt('auto'); assert.strictEqual(c.writes.length, n); assert(/Already/.test(c.s.note));
    c.s.step('auto', 1); await c.s.tryIt('auto'); assert.strictEqual(c.s.block(), null); c.s.step('reduced', 1); assert(c.s.block()); c.s.step('reduced', -1); await c.s.tryIt('reduced');
    // the car's tone report is shown as it comes
    c.tone({ tone: 'Y' }); assert.strictEqual(c.s.view().tone, 'tone=Y');

    // Chase's car on 0.7.2: a signal nobody offers can still be picked, stepped and tried; the picks of each stay apart
    c.s.stepSource(-1); v = c.s.view(); assert.strictEqual(v.source, DR); assert(!v.up && !v.error); assert(c.s.block()); assert.deepStrictEqual(v.saved, {});
    assert.strictEqual(v.at.reduced, 'MINIMAL'); assert.strictEqual(v.at.sport, 'PROMINENT'); assert(v.at.auto && [v.at.reduced, v.at.sport].indexOf(v.at.auto) < 0);
    await c.s.tryIt('reduced'); assert.deepStrictEqual(c.writes.pop(), [IFACE, FIELD, { [ST]: 'KEINE_AENDERUNG', [DR]: 'MINIMAL' }]);
    c.refuse = true; await c.s.tryIt('sport'); assert(/didn't take it: no access/.test(c.s.note)); assert.strictEqual(c.s.view().saved.sport, undefined); c.refuse = false;
    // the driver's pick stays when the other signal comes and goes
    c.offer[ASD_IFACE](false); c.offer[ASD_IFACE](true); assert.strictEqual(c.s.view().source, DR);
    c.s.stepSource(1); assert.strictEqual(c.s.view().source, AS); assert.strictEqual(c.s.block(), null);

    // kept over a restart, but what the car has now isn't known
    c = await rig({}).go(); assert.strictEqual(c.s.block(), null); assert.strictEqual(c.s.view().on, null);
    c.refuse = true; await c.s.set(false); assert(/no access/.test(c.s.note)); assert.strictEqual(c.s.view().on, null); assert.strictEqual(c.s.pending, null);

    // readable: what the car has decides, not what was sent
    c = await rig({ getter: 3 }).go(); assert.strictEqual(c.s.view().name, 'another choice');
    await c.s.set(false); assert.strictEqual(c.s.view().on, false); assert.strictEqual(c.s.view().name, 'Reduced');
    c.stuck = true; await c.s.set(true); assert(/old setting/.test(c.s.note)); assert.strictEqual(c.s.view().on, false);

    // left out at install: that signal is blocked and the other one is used; none at all, or not in the list
    c = await fresh({ no: [ASD_IFACE] }); assert.strictEqual(c.s.view().source, ST); assert(!c.s.view().error);
    c = await fresh({ no: [ASD_IFACE, IFACE] }); assert(c.s.view().error); await c.s.set(true); await c.s.tryIt('sport'); assert.deepStrictEqual(c.writes, []);
    c = await fresh({ without: [ASD_IFACE, IFACE] }); v = c.s.view(); assert(/not in this car/.test(v.error)); assert.strictEqual(v.sources, 0); c.s.step('sport', 1); c.s.stepSource(1); await c.s.tryIt('sport');
    // an old or broken file
    fs.writeFileSync(path.join(dir, 'engine_sound.json'), '{"reduced":"X"}'); c = await rig({}).go(); assert.deepStrictEqual(c.s.view().saved, {});
    c.s.forget(); assert.deepStrictEqual(rig({}).s.picks, {});
    console.log('Burble switch: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
