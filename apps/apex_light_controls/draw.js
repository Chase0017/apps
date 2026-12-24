'use strict';
/**
 * draw.js - Apex Light Controls' page (1600 x 520): strobe (left), Ghost mode (middle), Normal (right), in the Apex GT3
 * look. Pure canvas calls and taps.
 *
 *   draw(cv, bottom, v, act)
 *     v    { P, running, note, warn, parkWhy (null: parked), strobeWhy, ghostWhy, learn (the high beam must be learned),
 *            finding, lamps (text), pattern, rate, left (Ghost mode's seconds left or null), rest (seconds the lamps still rest),
 *            corner (in turn is the cornering lights: the body controller only has both high beams at once) }
 *     act  { strobe(), pattern(p), rate(r), learn(), ghost(), normal() }
 */
const gt3 = require('./gt3ui');
const { txt, fit, tw } = gt3;

const TOP = 50, COLS = [[16, 512], [544, 512], [1072, 512]];

/** Text wrapped to w from y down; returns the y after it. */
function wrap(cv, s, x, y, w, size, c) {
    let line = '';
    String(s).split(' ').forEach((wd) => {
        const t = line ? line + ' ' + wd : wd;
        if (tw(cv, t, size) > w && line) { txt(cv, line, x, y, size, c); y += size + 5; line = wd; } else line = t;
    });
    if (line) { txt(cv, line, x, y, size, c); y += size + 5; }
    return y;
}

/** One big button: lit (filled) while on, greyed without run. */
function big(cv, P, x, y, w, h, word, sub, on, run, key) {
    cv.roundRect(x, y, w, h, 4, on ? P.warm : run ? P.box : P.off);
    if (!on) cv.roundRect(x + 2, y + 2, w - 4, h - 4, 3, P.bg);
    txt(cv, word, x + w / 2, y + h / 2 + 18, 68, on ? '#0b0d10' : run ? P.text : P.off, { align: 'center' });
    fit(cv, gt3.up(sub), x + w / 2, y + h - 18, 20, w - 30, on ? '#0b0d10' : P.dim, { align: 'center' });
    if (run) cv.target(x, y, w, h, run, key, 5);
}

function draw(cv, bottom, v, act) {
    const P = v.P, h = bottom - TOP, BH = 170, busy = !!v.running;
    cv.clear(P.bg);

    let [x, w] = COLS[0], y = gt3.section(cv, P, x, TOP, w, h, 'Headlight strobe', v.corner && v.pattern === 'alternate' ? 'cornering lights' : 'high beams');
    const st = v.running === 'strobe', lr = v.running === 'learn', can = !busy && !v.parkWhy;
    if (v.learn && !st) big(cv, P, x + 12, y + 12, w - 24, BH, 'LEARN', lr ? 'switch the high beam on now' : 'once: finds the high beam', lr, lr ? act.normal : can ? act.learn : null, 'learn');
    else big(cv, P, x + 12, y + 12, w - 24, BH, st ? 'STOP' : v.rest ? v.rest + ' S' : 'STROBE', st ? 'flashing' : v.rest ? 'lamps resting, then ready' : 'tap to start, 30 s at most', st, st ? act.normal : can && !v.strobeWhy && !v.rest ? act.strobe : null, 'strobe');
    let cy = y + BH + 50;
    txt(cv, 'PATTERN', x + 14, cy + 8, 22, P.text);
    gt3.seg(cv, P, x + w - 12, cy, [['both', 'Together'], ['alternate', 'In turn']], v.pattern, act.pattern, 'pattern', 22);
    cy += 58;
    txt(cv, 'SPEED', x + 14, cy + 8, 22, P.text);
    gt3.seg(cv, P, x + w - 12, cy, [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], v.rate, act.rate, 'rate', 22);
    const noStrobe = v.strobeWhy && !v.finding;
    wrap(cv, noStrobe ? 'Not on this car: ' + v.strobeWhy + '.' : v.corner && v.pattern === 'alternate' ? 'In turn uses the cornering lights: this car only switches both high beams together.' : 'After a run the LEDs rest at least as long as they flashed.', x + 14, cy + 58, w - 28, 19, noStrobe ? P.warm : P.dim);

    [x, w] = COLS[1]; y = gt3.section(cv, P, x, TOP, w, h, 'Ghost mode', 'front headlights');
    const gh = v.running === 'ghost', m = v.left === null ? null : Math.floor(v.left / 60) + ':' + ('0' + Math.floor(v.left % 60)).slice(-2);
    big(cv, P, x + 12, y + 12, w - 24, BH, gh ? (m || 'ON') : 'GHOST', gh ? 'tap to end' : 'tap for headlights dark', gh, gh ? act.normal : can && !v.ghostWhy ? act.ghost : null, 'ghost');
    let ty = wrap(cv, 'Low beam, daytime lights and side lights in both headlights go dark, for 10 minutes at most.', x + 14, y + BH + 50, w - 28, 20, P.text);
    ty = wrap(cv, 'Tail and brake lights stay the car\'s own.', x + 14, ty + 8, w - 28, 20, P.dim);
    if (v.ghostWhy && !v.finding) wrap(cv, 'Not on this car: ' + v.ghostWhy + '.', x + 14, ty + 8, w - 28, 19, P.warm);

    [x, w] = COLS[2]; y = gt3.section(cv, P, x, TOP, w, h, 'Normal', 'the car decides');
    big(cv, P, x + 12, y + 12, w - 24, BH, 'NORMAL', busy ? 'tap to stop' : 'lights as the car sets them', false, act.normal, 'normal');
    cy = y + BH + 26;
    [['Car', v.parkWhy || 'in Park, standing still', v.parkWhy ? P.warm : P.ok], ['Lamps', v.lamps, v.finding ? P.dim : P.text]].forEach((r, i) => {
        if (i) cv.fillRect(x + 2, cy, w - 4, 1, P.line);
        txt(cv, gt3.up(r[0]), x + 14, cy + 30, 22, P.text);
        fit(cv, r[1], x + w - 14, cy + 30, 20, w - 130, r[2], { align: 'right' });
        cy += 44;
    });
    cv.fillRect(x + 2, cy, w - 4, 1, P.line);
    if (v.note) wrap(cv, v.note, x + 14, cy + 30, w - 28, 20, v.warn ? P.warm : P.text);
    txt(cv, 'OFF-ROAD USE ONLY · SHIFTING OUT OF P ENDS IT', x + 14, bottom - 16, 17, P.dim);
}

module.exports = { draw, wrap };
