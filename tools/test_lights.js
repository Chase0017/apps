'use strict';
/**
 * test_lights.js - Apex Light Controls' lamps against a pretend car (node tools/test_lights.js): the strobe and Ghost
 * mode run only while allowed, end when the car leaves P, and always give the lamps back as they were.
 */
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { Lamps, ghostWhy, GHOST_MS } = require('../apps/apex_light_controls/lamps');
const finder = require('../apps/apex_light_controls/finder');

const log = { info() {}, warn() {}, error() {} };
const LIT = [[100, 75], [50, 60], [0, 0], [30, 90], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]];

/** A car with FLM01 headlight units and / or the body controller's light functions; time moves with each request and sleep. */
function rig(o) {
    const c = { t: 1e6, why: null, sent: [], session: {}, ch: { 0x43: LIT.map((x) => x.slice()), 0x44: LIT.map((x) => x.slice()) }, onSend: null };
    const diag = { available: true, async physical(a, sid, d) {
        c.t += 200; c.sent.push([a, sid].concat(d));
        if (c.onSend) c.onSend(a, sid, d);
        if (sid === 0x10) { c.session[a] = d[0]; return [0x50, d[0]]; }
        if (sid === 0x3E) return [0x7E, 0];
        const head = o.flm && c.ch[a];
        if (head && sid === 0x22 && d[0] === 0xD6 && d[1] === 0x67) return [0x62, 0xD6, 0x67].concat(...c.ch[a]);
        if (head && sid === 0x22 && d[0] === 0xD6 && d[1] === 0x30) return [0x62, 0xD6, 0x30].concat(Array(20).fill(70));
        if (head && sid === 0x31 && d[1] === 0xA5) { c.ch[a] = LIT.map(() => [100, 100]); return [0x71, 1, 0xA5, 0x43]; }
        if (head && sid === 0x31 && d[1] === 0x30) {
            if (o.refuse && o.refuse(a, c)) return [0x7F, 0x31, 0x22];
            const v = d.slice(3); c.ch[a] = LIT.map((x, i) => [v[2 * i], v[2 * i + 1]]); return [0x71, 1, 0x30, 0];
        }
        if (o.fn && a === 0x40 && sid === 0x22 && d[0] === 0xD5) return [0x62, 0xD5, 0x42].concat(Array(19).fill(0));
        if (o.silent && a !== 0x40) return null;
        if (o.noFn && sid === 0x2E && d[3] === o.noFn) return [0x7F, 0x2E, 0x31];
        if (o.fn && a === 0x40 && sid === 0x2E && d[0] === 0xD5) return [0x6E, 0xD5, 0x42];
        return [0x7F, sid, 0x31];
    } };
    c.lamps = new Lamps({ diag, log, allowed: () => c.why, now: () => c.t, sleep: async (ms) => { c.t += ms; if (c.onSleep) c.onSleep(); } });
    return c;
}
const dark = (c) => [0x43, 0x44].every((a) => c.ch[a].every((x) => x[0] === 0 && x[1] === 0));
const own = (c) => [0x43, 0x44].every((a) => JSON.stringify(c.ch[a]) === JSON.stringify(LIT) && c.session[a] === 1);

(async () => {
    // Ghost mode: dark, then given back when the car leaves P
    let c = rig({ flm: true });
    await c.lamps.find(); await c.lamps.findHeads();
    assert.strictEqual(c.lamps.headKind, 'flm'); assert.strictEqual(ghostWhy(c.lamps), null);
    assert(c.sent.every((s) => s[1] === 0x22), 'looking for the lamps only reads');
    let n = 0, was = false;
    c.onSleep = () => { was = was || dark(c); if (++n === 20) c.why = 'shift to P first'; };
    await c.lamps.ghost();
    assert(was, 'the headlights went dark'); assert(own(c), 'the headlights are the car\'s again'); assert(/shift to P/.test(c.lamps.note));
    assert.strictEqual(c.lamps.running, null);

    // ... at the time limit, by NORMAL, and when the second headlight refuses
    c = rig({ flm: true }); await c.lamps.find(); await c.lamps.findHeads();
    let t0 = c.t; await c.lamps.ghost(); assert(own(c)); assert(c.t - t0 < GHOST_MS + 20000); assert(/10 min/.test(c.lamps.note));
    c = rig({ flm: true }); await c.lamps.find(); await c.lamps.findHeads();
    c.onSleep = () => { c.lamps.normal(); }; await c.lamps.ghost(); assert(own(c)); assert(/back to normal/.test(c.lamps.note));
    let bad = true;
    c = rig({ flm: true, refuse: (a, x) => a === 0x44 && bad && !(bad = false) }); await c.lamps.find(); await c.lamps.findHeads();
    await c.lamps.ghost(); assert(own(c), 'a refusal gives both back'); assert(/refused/.test(c.lamps.note));

    // nothing is written while it isn't allowed
    c = rig({ flm: true, fn: true }); await c.lamps.find(); await c.lamps.findHeads(); c.sent.length = 0; c.why = 'shift to P first';
    await c.lamps.ghost(); await c.lamps.start({ lights: 'high', pattern: 'both', rate: 'fast' });
    assert.deepStrictEqual(c.sent, []);

    // strobe over the body controller: only the high beam, flashes of 150 ms at most, 30 s, then a rest
    for (const pattern of ['both', 'alternate']) {
        c = rig({ flm: true, fn: true }); await c.lamps.find(); assert.strictEqual(c.lamps.kind, 'fn'); c.sent.length = 0;
        t0 = c.t; await c.lamps.start({ lights: 'high', pattern, rate: 'normal' });
        const fl = c.sent.filter((s) => s[1] === 0x2E);
        assert(fl.length > 20); assert(fl.every((s) => (pattern === 'both' ? [5] : [9, 10]).indexOf(s[5]) >= 0 && s[6] === 0 && s[7] <= 15), 'only its own lights, short');
        assert(c.t - t0 < 35000); assert.strictEqual(c.session[0x40], 1); assert.strictEqual(fl[fl.length - 1][7], 0);
        c.sent.length = 0; await c.lamps.start({ lights: 'high', pattern }); assert.deepStrictEqual(c.sent, []); assert(/rest/.test(c.lamps.note));
    }
    // a run says how many flashes the car took, and which light it refused; the button counts the rest down
    c = rig({ fn: true }); await c.lamps.find(); await c.lamps.start({ lights: 'high', pattern: 'both' });
    assert(/took \d+ flashes/.test(c.lamps.note), c.lamps.note); assert(c.lamps.restLeft >= 10); c.t += 60000; assert.strictEqual(c.lamps.restLeft, 0);
    c = rig({ fn: true, noFn: 0x0A }); await c.lamps.find(); await c.lamps.start({ lights: 'high', pattern: 'alternate' });
    assert(/right cornering light \(NRC 31\)/.test(c.lamps.note), c.lamps.note);
    // Ghost mode's reason tells silence from an unknown unit
    c = rig({ fn: true, silent: true }); await c.lamps.find(); await c.lamps.findHeads(); assert(/don't answer at all/.test(ghostWhy(c.lamps)));
    c = rig({ fn: true }); await c.lamps.find(); await c.lamps.findHeads(); assert(/7F 22 31/.test(ghostWhy(c.lamps)));
    // ... and it ends when the car leaves P
    c = rig({ fn: true }); await c.lamps.find();
    c.onSend = () => { if (c.sent.length > 40) c.why = 'shift to P first'; };
    await c.lamps.start({ lights: 'high', pattern: 'both', rate: 'fast' }); assert(c.sent.length < 50); assert.strictEqual(c.session[0x40], 1);

    // strobe over the headlight units: the low beam stays, the lamps come back as they were
    for (const pattern of ['both', 'alternate']) {
        c = rig({ flm: true }); await c.lamps.find(); assert.strictEqual(c.lamps.kind, 'flm');
        await c.lamps.start({ lights: 'high', pattern, rate: 'normal' });
        assert(/done/.test(c.lamps.note), c.lamps.note); assert(own(c));
    }

    // no command ever goes to the brake or tail lights (functions 0C, 0D, 0E) or writes coding
    assert(!/'(brake|rearFog|ess)'/.test(fs.readFileSync(path.join(__dirname, '../apps/apex_light_controls/lamps.js'), 'utf8')));

    // the signal finder
    const cat = { instanceIDs: { 'de.bmw.a.SoundBox': { 1: 5 } }, enums: { ModeEnum: { SPORT: 1, REDUCED: 2 } }, interfaces: {
        'de.bmw.a.SoundBox': { fields: { engineSoundMode: { getter: 1, setter: 2, type: 'ModeEnum' }, volume: { getter: 3 } }, methods: { setExhaustSound: {} } },
        'de.bmw.b.Light': { fields: { daytimeDrivingLight: { getter: 1, notifier: 2 }, handrlever: { getter: 1 } } },
        'de.bmw.c.Clock': { fields: { currentTime: { getter: 1 }, uptimes: { getter: 1 } } } } };
    const f = path.join(os.tmpdir(), 'apex_lights_cat.json');
    fs.writeFileSync(f, JSON.stringify(cat));
    const h = await finder.read(f); fs.unlinkSync(f);
    assert.deepStrictEqual(h.sound.map((x) => x.name), ['engineSoundMode', 'setExhaustSound']); assert(/REDUCED/.test(h.sound[0].raw)); assert.strictEqual(h.sound[0].access, 'rw');
    assert.deepStrictEqual(h.drl.map((x) => x.name), ['daytimeDrivingLight']); assert.deepStrictEqual(h.clock.map((x) => x.name), ['currentTime']);
    // the Engine sound menu found by its choices though nothing is named sound; the neighbours of Daytime driving lights
    const m = finder.find({ enums: { E7: { DRIVING_MODE: 0, SPORTY: 1, BALANCED: 2, REDUCED: 3 }, E8: { REDUCED: 1 } }, interfaces: { 'x.Y': { fields: { setupA: { getter: 1, setter: 2, type: 'E7' }, setupB: { getter: 1, type: 'E8' } } },
        'x.L': { fields: { oneTouchTurnSignal: { getter: 1 }, doorHandleLight: { getter: 1 } } } } });
    assert.deepStrictEqual(m.sound.map((x) => x.name), ['setupA']); assert.strictEqual(m.sound[0].why, 'menu'); assert.strictEqual(m.drl.length, 2);
    // Settable: lights first, then the personal settings; nothing that can't be set, no interior light
    const mo = finder.find({ interfaces: { 'x.A': { fields: { personalizationSeat: { getter: { id: 0 }, setter: { id: 2 } }, foldLamp: { getter: { id: 3 }, setter: { id: 0 } }, statusHeadlamp: { getter: 1, notifier: 2 }, ambientLightColour: { setter: 1 } } },
        'x.B': { fields: { operationIndividualizationDayLamp: { getter: 1, setter: 2 } }, methods: { setFogLight: {} }, events: { lightChanged: {} } } } });
    assert.deepStrictEqual(mo.more.map((x) => x.name), ['operationIndividualizationDayLamp', 'setFogLight', 'personalizationSeat']); assert.strictEqual(mo.more[2].access, 'w');
    await assert.rejects(finder.read('/nowhere/x.json'), /no signal list/);
    console.log('Apex Light Controls: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
