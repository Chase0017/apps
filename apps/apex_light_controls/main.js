'use strict';
/**
 * Apex Light Controls (chase0017-apps): a headlight strobe, Ghost mode (front headlights dark) and one button back to
 * normal, for off-road and show use. Everything needs the car in P and standing still, checked before every run and on
 * every step of it: shifting out of P hands the lights back. There is no brake light switch, on purpose.
 *
 *   strobe.js, lamps.js   the only files that send anything to the car (after idrive7-apps' Ambient config, NOTICE)
 *   finder.js             searches the head unit's signal list for iDrive settings (reads a file, sends nothing)
 *   draw.js, setup.js     the page and its settings
 *
 * Opening the app only asks the lamp units which kind they are (reads). Plain Node 8 (the car's 8.16.2).
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const Car = require('./kit/car');
const { Diag } = require('./kit/diag');
const gt3 = require('./gt3ui');
const { Lamps, ghostWhy } = require('./lamps');
const D = require('./draw');
const Setup = require('./setup');
const night = require('./night');

const W = 1600, H = 520, STILL_KMH = 1, RETRY_MS = 60000, HEAD_TRIES = 3;
Object.assign(themes.THEMES.ice, { sel: '#ffffff', selText: '#0b0d10', bg: '#050607' });

/** Why nothing may run now, or null: in P with a live speed of nothing. Unknown counts as no. */
function parkWhy(car) {
    const d = car.data();
    if (d.demo) return 'no car data yet';
    if (typeof d.speed !== 'number' || car.stale('speed')) return 'no live speed from the car';
    if (d.speed >= STILL_KMH) return 'the car is moving';
    if (!d.stage || car.stale('stage')) return 'the gear isn\'t known yet';
    return d.stage === 'P' ? null : 'shift to P first';
}

mgu.run({
    start(ctx) {
        const { settings, log } = ctx;
        const learnedFile = path.join(ctx.dataDir || '.', 'high_beam.json');
        let car, diag, lamps, loop = null, mode = 'main', finding = true, lastFind = 0, headTries = 0;
        const kick = () => { if (loop && loop.kick) loop.kick(); };
        const guard = (p) => { Promise.resolve(p).catch((e) => log.error('lights: ' + (e && e.stack || e))).then(kick); };
        try {
            car = new Car(ctx, ['speed', 'gear']);
            diag = new Diag(ctx.signals, log);
            diag.quiet = true;
            let channels = null;
            try { channels = JSON.parse(fs.readFileSync(learnedFile, 'utf8')); } catch (e) { /* never learned */ }
            lamps = new Lamps({ diag, log, channels, allowed: () => parkWhy(car) });
        } catch (e) {
            log.error('Light Controls failed to start: ' + (e && e.stack || e));      // stay up: an exit counts as a crash
            return;
        }
        lamps.on('change', kick);
        lamps.on('learned', (c) => { try { fs.writeFileSync(learnedFile, JSON.stringify(c)); } catch (e) { log.warn('high beam not saved: ' + e); } });
        const look = async () => {
            finding = true;
            try { await lamps.find(); await lamps.findHeads(); } finally { finding = false; lastFind = Date.now(); }
        };
        const isNight = night.dimmer(settings, 'pageDim');
        const setup = new Setup(ctx, { kick, isNight, close: () => { mode = 'main'; kick(); }, openList: () => ctx.openSettingsList && ctx.openSettingsList() });
        const act = {
            strobe() { guard(lamps.start({ lights: 'high', pattern: settings.get('strobePattern'), rate: settings.get('strobeRate') })); kick(); },
            pattern(p) { settings.set('strobePattern', p); kick(); },
            rate(r) { settings.set('strobeRate', r); kick(); },
            learn() { guard(lamps.learn()); kick(); },
            ghost() { guard(lamps.ghost()); kick(); },
            normal() { guard(lamps.normal()); kick(); },
        };
        loop = ctx.loop('MAIN', 4, () => {
            const cv = ctx.canvas(W, H), bottom = G.pageBottom(cv);
            // units that were asleep at the start are asked again while the page shows
            if (!finding && !lamps.running && !lamps.kind && !lamps.headKind && Date.now() - lastFind > RETRY_MS) guard(look());
            // the headlight units alone too, a few times: they may only wake with the lights
            else if (!finding && !lamps.running && !lamps.headKind && headTries < HEAD_TRIES && Date.now() - lastFind > RETRY_MS) { headTries++; lastFind = Date.now(); guard(lamps.findHeads()); }
            if (mode === 'settings') setup.draw(cv, bottom, diag.available);
            else {
                D.draw(cv, bottom, {
                    P: gt3.palette(settings.get('boxColour')), running: lamps.running, note: lamps.note, warn: lamps.noteType === 'warn', finding,
                    learn: !finding && lamps.running !== 'ghost' && !!lamps.head && !lamps.high, parkWhy: parkWhy(car),
                    strobeWhy: finding ? 'looking for the lamps' : lamps.kind || lamps.running ? null : lamps.unverified || 'no lamp control answered',
                    ghostWhy: finding ? 'looking for the lamps' : ghostWhy(lamps), lamps: finding ? 'looking...' : lamps.kindName || (lamps.headKind ? 'headlight units' : 'none answered'),
                    rest: lamps.running ? 0 : lamps.restLeft, corner: lamps.kind === 'fn', pattern: settings.get('strobePattern'), rate: settings.get('strobeRate'),
                    left: lamps.ghostUntil ? Math.max(0, (lamps.ghostUntil - Date.now()) / 1000) : null,
                }, act);
            }
            G.frame(cv, ctx.theme(), [], -1, [!diag.available ? { text: 'NO DIAGNOSTIC LINK', color: '#ffb020' } : null]);
            if (isNight()) cv.fillRect(0, 0, W, H, night.VEIL);
            return ctx.ui.image('MAIN_GFX', cv);
        });
        if (ctx.ownSettings) ctx.ownSettings(() => { mode = mode === 'settings' ? 'main' : 'settings'; kick(); return null; });
        settings.onChange(() => { isNight.reset(); kick(); });
        guard(diag.init().then(look));
        log.info('Apex Light Controls started');
    },
});
