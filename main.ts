// One Image: The Fridge at 3 A.M.
// The leftovers hold their secret nightly meeting inside the fridge,
// guarded by the milk, while the cake pretends nobody touched it.
// Pure Node stdlib: everything below is drawn pixel by pixel, then
// encoded as a 1024x1024 PNG by hand (zlib only for the IDAT stream).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

type RGB = [number, number, number];

const OUT = 1024; // final image is OUT x OUT
const SS = 2; // supersample factor for anti-aliasing
const RW = OUT * SS;
const RH = OUT * SS;
const pixels = new Uint8Array(RW * RH * 3);

// ---- palette -------------------------------------------------------------
const INK: RGB = [18, 28, 52]; // thick cartoon outline
const NIGHT: RGB = [13, 24, 48];
const WALL_TOP: RGB = [214, 240, 250];
const WALL_BOT: RGB = [126, 184, 216];
const SHELF: RGB = [224, 246, 252];
const SHELF_EDGE: RGB = [92, 150, 188];
const WARM: RGB = [255, 214, 110];
const WHITE: RGB = [255, 255, 255];
const CREAM: RGB = [255, 244, 214];

// ---- tiny rasterizer (logical coords are in final-image units) ----------
function blend(px: number, py: number, c: RGB, a: number): void {
  if (px < 0 || py < 0 || px >= RW || py >= RH) return;
  const i = (py * RW + px) * 3;
  if (a >= 1) {
    pixels[i] = c[0]; pixels[i + 1] = c[1]; pixels[i + 2] = c[2];
  } else if (a > 0) {
    pixels[i] = Math.round(pixels[i] * (1 - a) + c[0] * a);
    pixels[i + 1] = Math.round(pixels[i + 1] * (1 - a) + c[1] * a);
    pixels[i + 2] = Math.round(pixels[i + 2] * (1 - a) + c[2] * a);
  }
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB, a = 1): void {
  const x0 = Math.round(x * SS), y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS), y1 = Math.round((y + h) * SS);
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) blend(px, py, c, a);
}

function gradRect(x: number, y: number, w: number, h: number, top: RGB, bot: RGB): void {
  for (let row = 0; row < h; row++) {
    const t = h <= 1 ? 0 : row / (h - 1);
    const c: RGB = [
      Math.round(top[0] + (bot[0] - top[0]) * t),
      Math.round(top[1] + (bot[1] - top[1]) * t),
      Math.round(top[2] + (bot[2] - top[2]) * t),
    ];
    fillRect(x, y + row, w, 1, c);
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1): void {
  const x0 = Math.floor((cx - rx) * SS), x1 = Math.ceil((cx + rx) * SS);
  const y0 = Math.floor((cy - ry) * SS), y1 = Math.ceil((cy + ry) * SS);
  for (let py = y0; py <= y1; py++) {
    const dy = (py / SS - cy) / ry;
    for (let px = x0; px <= x1; px++) {
      const dx = (px / SS - cx) / rx;
      if (dx * dx + dy * dy <= 1) blend(px, py, c, a);
    }
  }
}

function circle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  ellipse(cx, cy, r, r, c, a);
}

// outlined ellipse: dark rim first, fill shrunk by the rim width
function oEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rim = 6): void {
  ellipse(cx, cy, rx, ry, INK);
  ellipse(cx, cy, Math.max(1, rx - rim), Math.max(1, ry - rim), c);
}

function oCircle(cx: number, cy: number, r: number, c: RGB, rim = 6): void {
  oEllipse(cx, cy, r, r, c, rim);
}

function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB, a = 1): void {
  const x0 = Math.floor(x * SS), x1 = Math.ceil((x + w) * SS);
  const y0 = Math.floor(y * SS), y1 = Math.ceil((y + h) * SS);
  for (let py = y0; py <= y1; py++) {
    const ly = py / SS;
    const qy = Math.max(y + r, Math.min(y + h - r, ly));
    for (let px = x0; px <= x1; px++) {
      const lx = px / SS;
      const qx = Math.max(x + r, Math.min(x + w - r, lx));
      const dx = lx - qx, dy = ly - qy;
      if (dx * dx + dy * dy <= r * r) blend(px, py, c, a);
    }
  }
}

function oRRect(x: number, y: number, w: number, h: number, r: number, c: RGB, rim = 6): void {
  rrect(x, y, w, h, r, INK);
  rrect(x + rim, y + rim, w - rim * 2, h - rim * 2, Math.max(2, r - rim), c);
}

function line(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, a = 1): void {
  const pad = w / 2 + 1;
  const bx0 = Math.floor((Math.min(x1, x2) - pad) * SS);
  const bx1 = Math.ceil((Math.max(x1, x2) + pad) * SS);
  const by0 = Math.floor((Math.min(y1, y2) - pad) * SS);
  const by1 = Math.ceil((Math.max(y1, y2) + pad) * SS);
  const vx = x2 - x1, vy = y2 - y1;
  const len2 = vx * vx + vy * vy || 1;
  for (let py = by0; py <= by1; py++) {
    const ly = py / SS;
    for (let px = bx0; px <= bx1; px++) {
      const lx = px / SS;
      let t = ((lx - x1) * vx + (ly - y1) * vy) / len2;
      t = Math.max(0, Math.min(1, t));
      const dx = lx - (x1 + vx * t), dy = ly - (y1 + vy * t);
      if (dx * dx + dy * dy <= (w / 2) * (w / 2)) blend(px, py, c, a);
    }
  }
}

function poly(pts: Array<[number, number]>, c: RGB, a = 1): void {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const x0 = Math.floor(minX * SS), x1 = Math.ceil(maxX * SS);
  const y0 = Math.floor(minY * SS), y1 = Math.ceil(maxY * SS);
  for (let py = y0; py <= y1; py++) {
    const ly = py / SS;
    for (let px = x0; px <= x1; px++) {
      const lx = px / SS;
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if ((yi > ly) !== (yj > ly) && lx < ((xj - xi) * (ly - yi)) / (yj - yi) + xi)
          inside = !inside;
      }
      if (inside) blend(px, py, c, a);
    }
  }
}

function oPoly(pts: Array<[number, number]>, c: RGB, rim = 7): void {
  poly(pts, c);
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    line(x1, y1, x2, y2, rim, INK);
  }
}

function glow(cx: number, cy: number, r: number, c: RGB, maxA: number): void {
  const x0 = Math.max(0, Math.floor((cx - r) * SS));
  const x1 = Math.min(RW - 1, Math.ceil((cx + r) * SS));
  const y0 = Math.max(0, Math.floor((cy - r) * SS));
  const y1 = Math.min(RH - 1, Math.ceil((cy + r) * SS));
  for (let py = y0; py <= y1; py++) {
    const dy = py / SS - cy;
    for (let px = x0; px <= x1; px++) {
      const dx = px / SS - cx;
      const d = Math.sqrt(dx * dx + dy * dy) / r;
      if (d < 1) blend(px, py, c, maxA * (1 - d) * (1 - d));
    }
  }
}

// a curved mouth / brow made of short strokes along an arc
function arc(cx: number, cy: number, r: number, a0: number, a1: number, w: number, c: RGB): void {
  const steps = 24;
  let prev: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    const p: [number, number] = [cx + r * Math.cos(t), cy + r * Math.sin(t)];
    if (prev) line(prev[0], prev[1], p[0], p[1], w, c);
    prev = p;
  }
}

// two cartoon eyes; (lookX, lookY) shifts the pupils, lid drops heavy lids
function eyes(cx: number, cy: number, gap: number, r: number, lookX: number, lookY: number, lid = 0): void {
  for (const s of [-1, 1]) {
    const ex = cx + s * gap;
    oCircle(ex, cy, r, WHITE, 4);
    circle(ex + lookX, cy + lookY, r * 0.42, INK);
    circle(ex + lookX + r * 0.14, cy + lookY - r * 0.14, r * 0.14, WHITE);
    if (lid > 0) fillRect(ex - r, cy - r, r * 2, r * lid, INK, 0.85);
  }
}

function shadow(cx: number, cy: number, rx: number): void {
  ellipse(cx, cy, rx, rx * 0.16, NIGHT, 0.28);
}

// ---- the fridge shell ------------------------------------------------------
gradRect(0, 0, OUT, OUT, [24, 42, 78], [8, 16, 36]); // dark kitchen night
glow(512, 430, 640, [70, 120, 180], 0.35); // cold spill around the box
rrect(58, 26, 908, 972, 46, [70, 110, 150]); // outer cabinet rim
gradRect(86, 54, 852, 916, WALL_TOP, WALL_BOT); // interior back wall
// interior side shading so the cavity feels deep
fillRect(86, 54, 46, 916, [70, 130, 175], 0.55);
fillRect(892, 54, 46, 916, [70, 130, 175], 0.55);
fillRect(86, 54, 852, 40, [90, 150, 195], 0.6);
// bright open-door edge on the right
fillRect(938, 54, 14, 916, [190, 230, 248]);
fillRect(952, 54, 6, 916, WARM, 0.8);

// fridge lamp at the top + its warm pool of light
glow(512, 120, 560, WARM, 0.5);
oRRect(432, 62, 160, 44, 20, [255, 236, 170], 6);
circle(512, 84, 15, WHITE);
poly([[452, 106], [572, 106], [820, 760], [204, 760]], WARM, 0.1); // light cone

// condensation dots on the back wall (fixed pseudo-random scatter)
let seed = 1234567;
function rnd(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}
for (let i = 0; i < 90; i++) {
  const x = 120 + rnd() * 780;
  const y = 130 + rnd() * 600;
  circle(x, y, 2 + rnd() * 3.5, WHITE, 0.35);
}

// ---- shelves ---------------------------------------------------------------
function shelf(y: number): void {
  fillRect(96, y, 832, 16, SHELF);
  fillRect(96, y + 16, 832, 8, SHELF_EDGE);
  fillRect(96, y, 832, 4, WHITE, 0.9);
}
const TOP_SHELF = 408;
const MAIN_SHELF = 782;
shelf(TOP_SHELF);
shelf(MAIN_SHELF);

// crisper drawer under the main shelf, veggies asleep inside
oRRect(150, 824, 724, 128, 22, [168, 216, 238], 7);
fillRect(430, 846, 164, 16, SHELF_EDGE); // drawer handle
circle(268, 902, 28, [90, 190, 90], 0.75); // sleepy cabbage
circle(742, 904, 24, [240, 130, 60], 0.75); // sleepy pumpkin
arc(268, 898, 11, 0.15 * Math.PI, 0.85 * Math.PI, 5, INK); // closed-eye curves
arc(742, 900, 9, 0.15 * Math.PI, 0.85 * Math.PI, 5, INK);
fillRect(164, 838, 696, 100, WHITE, 0.14); // frosty drawer front

// ---- wall clock: exactly 3:00 ----------------------------------------------
oCircle(806, 196, 74, WHITE, 9);
for (let i = 0; i < 12; i++) {
  const t = (i / 12) * Math.PI * 2;
  const big = i % 3 === 0;
  line(
    806 + Math.sin(t) * (big ? 52 : 58), 196 - Math.cos(t) * (big ? 52 : 58),
    806 + Math.sin(t) * 63, 196 - Math.cos(t) * 63,
    big ? 7 : 4, INK,
  );
}
line(806, 196, 806, 146, 9, INK); // minute hand straight up
line(806, 196, 844, 196, 11, [220, 60, 60]); // hour hand on the 3
circle(806, 196, 8, INK);

// ---- top shelf: the pickles' poker game ------------------------------------
shadow(258, TOP_SHELF + 2, 105);
oRRect(176, 238, 164, 170, 26, [196, 232, 244], 7); // jar glass
fillRect(186, 300, 144, 98, [120, 200, 130], 0.45); // brine
oRRect(168, 214, 180, 34, 12, [220, 70, 70], 6); // jar lid
const pickleCols: RGB[] = [[74, 160, 70], [92, 178, 80], [64, 148, 66]];
[222, 258, 294].forEach((px, i) => {
  oEllipse(px, 322, 21, 62, pickleCols[i], 5); // pickle body
  circle(px - 6, 292, 3, [40, 100, 44]);
  circle(px + 7, 330, 3, [40, 100, 44]);
  circle(px - 4, 356, 3, [40, 100, 44]);
});
eyes(258, 292, 15, 10, 4, 2); // middle pickle sweats over his hand
circle(232, 272, 5, [140, 210, 250]); // sweat drop
// tiny playing cards fanned in front of the jar
for (let i = -1; i <= 1; i++) {
  const cx = 258 + i * 34;
  oRRect(cx - 17, 352, 34, 48, 5, WHITE, 4);
  circle(cx, 376, 6, i === 0 ? [220, 60, 60] : INK);
}
circle(196, 396, 11, [240, 190, 60]); // poker chips
circle(320, 396, 11, [220, 70, 70]);
circle(320, 384, 11, [70, 120, 230]);

// top-shelf background props: cheese wedge + ketchup
shadow(486, TOP_SHELF + 2, 78);
oPoly([[420, TOP_SHELF], [552, TOP_SHELF], [552, 330]], [250, 198, 70], 7);
circle(512, 378, 13, [222, 164, 44]);
circle(472, 394, 9, [222, 164, 44]);
circle(530, 352, 8, [222, 164, 44]);
shadow(622, TOP_SHELF + 2, 42);
oRRect(592, 300, 60, 108, 16, [216, 48, 48], 6); // ketchup bottle
oPoly([[600, 302], [644, 302], [634, 268], [610, 268]], [216, 48, 48], 6);
oRRect(608, 244, 28, 28, 6, [250, 240, 220], 5);
oRRect(602, 336, 40, 44, 6, CREAM, 4); // label
circle(622, 358, 9, [216, 48, 48]);

// eggs in a rack, top right of the top shelf
shadow(760, TOP_SHELF + 2, 86);
oRRect(682, 368, 156, 40, 10, [240, 220, 190], 6);
[712, 760, 808].forEach((ex) => oEllipse(ex, 352, 24, 30, [252, 246, 232], 5));
eyes(760, 350, 9, 7, -3, 1, 0.5); // one egg half-awake

// ---- the milk, standing guard ----------------------------------------------
shadow(168, MAIN_SHELF + 4, 92);
const MILK: RGB = [248, 252, 255];
// bottle body + shoulders + neck
oRRect(104, 540, 128, 242, 30, MILK, 8);
oPoly([[104, 560], [232, 560], [202, 486], [134, 486]], MILK, 8);
oRRect(134, 452, 68, 44, 10, MILK, 7);
oRRect(128, 420, 80, 38, 10, [52, 96, 196], 6); // blue cap
fillRect(112, 640, 112, 74, [120, 190, 245]); // label band
circle(168, 677, 20, WHITE);
circle(168, 677, 11, [52, 96, 196]);
// guard cap brim + suspicious sideways stare at the meeting
oEllipse(168, 452, 62, 16, [36, 62, 130], 5);
eyes(168, 576, 26, 17, 7, 2);
line(132, 544, 162, 556, 8, INK); // angled brows
line(204, 544, 174, 556, 8, INK);
line(150, 618, 188, 614, 7, INK); // flat unimpressed mouth
// arm holding a flashlight, beam sweeping the meeting
line(226, 636, 282, 668, 13, INK);
oRRect(272, 648, 52, 30, 9, [240, 180, 50], 6);
circle(324, 663, 13, [255, 240, 170]);
poly([[330, 648], [330, 680], [570, 762], [570, 606]], [255, 236, 150], 0.22);
// other arm akimbo
line(110, 640, 74, 692, 13, INK);
line(74, 692, 106, 724, 13, INK);

// ---- the cake slice, pretending nobody touched it ---------------------------
shadow(856, MAIN_SHELF + 4, 96);
const CAKE_X = 856;
// fork hidden behind its back (drawn first so the cake covers the handle)
line(930, 700, 958, 600, 10, [150, 165, 185]);
line(944, 600, 944, 556, 8, [150, 165, 185]);
line(958, 600, 958, 556, 8, [150, 165, 185]);
line(972, 600, 972, 556, 8, [150, 165, 185]);
// wedge body: sponge layers with pink frosting
oPoly([[776, MAIN_SHELF], [936, MAIN_SHELF], [936, 596], [776, 668]], [250, 214, 150], 8);
poly([[776, 716], [936, 700], [936, 736], [776, 752]], [244, 150, 180]); // jam layer
poly([[776, 668], [936, 596], [936, 640], [776, 708]], [248, 168, 198]); // frosting top
line(776, 668, 936, 596, 8, INK);
line(776, 708, 936, 640, 6, INK);
// the bite: small scallops nibbled out of the top-right corner.
// Fill matches the wall behind the cake; only a thin ink crescent shows,
// so the missing chunk reads as eaten, not as balloons.
const biteBg: RGB = [158, 206, 232];
for (const [bx, by, br] of [[938, 602, 21], [912, 596, 15], [938, 636, 14]] as Array<[number, number, number]>) {
  circle(bx, by, br + 4, INK);
  circle(bx, by, br, biteBg);
}
// cherry still on top, untouched and smug
line(812, 640, 826, 612, 6, [90, 60, 40]);
oCircle(810, 652, 17, [222, 44, 66], 5);
circle(803, 645, 5, WHITE, 0.85);
// sunglasses + innocent whistle
oRRect(806, 700, 44, 30, 12, INK, 4);
oRRect(862, 694, 44, 30, 12, INK, 4);
line(850, 708, 862, 706, 7, INK);
line(806, 706, 786, 696, 7, INK);
fillRect(814, 706, 16, 7, WHITE, 0.55);
fillRect(870, 700, 16, 7, WHITE, 0.55);
oCircle(858, 754, 9, [160, 80, 60], 4); // whistling "o" mouth
// musical note drifting up from the whistle
circle(918, 540, 10, INK);
line(927, 540, 927, 500, 7, INK);
poly([[927, 500], [950, 510], [950, 528], [927, 518]], INK);
// crumbs at its feet — evidence!
for (const [cx, cy, cr] of [[792, 796, 7], [824, 802, 5], [884, 798, 6], [916, 804, 5], [852, 806, 4]] as Array<[number, number, number]>)
  oCircle(cx, cy, cr, [250, 214, 150], 3);
// little legs, mid tiptoe away
line(820, MAIN_SHELF, 812, 806, 10, INK);
line(896, MAIN_SHELF, 906, 806, 10, INK);

// ---- the leftovers' secret meeting (centre stage) ---------------------------
// casserole dish as the meeting table
shadow(512, MAIN_SHELF + 6, 238);
oEllipse(512, 726, 232, 62, [196, 84, 60], 8); // dish body
ellipse(512, 706, 232, 56, INK);
ellipse(512, 704, 216, 48, [250, 196, 110]); // cheesy surface
ellipse(512, 700, 180, 36, [252, 214, 140]);
circle(430, 700, 12, [238, 170, 80]); // baked bubbles
circle(590, 712, 10, [238, 170, 80]);
circle(512, 722, 9, [238, 170, 80]);
oEllipse(272, 716, 26, 16, [196, 84, 60], 6); // dish handles
oEllipse(752, 716, 26, 16, [196, 84, 60], 6);

// (the guests sit behind the dish — only their top halves show,
// which keeps the casserole itself as the big readable table)

// broccoli, taking minutes (left seat)
line(356, 700, 356, 652, 30, [120, 190, 110]); // stem
oCircle(322, 612, 40, [62, 168, 76], 6); // florets
oCircle(392, 612, 40, [62, 168, 76], 6);
oCircle(356, 578, 46, [74, 184, 86], 6);
circle(338, 566, 6, [46, 130, 58]);
circle(378, 590, 6, [46, 130, 58]);
eyes(356, 606, 17, 13, 5, -2);
arc(356, 622, 12, 0.1 * Math.PI, 0.9 * Math.PI, 6, INK); // pleased smile
line(330, 664, 296, 700, 11, INK); // arm to notepad
oRRect(258, 692, 52, 40, 6, WHITE, 5); // notepad
line(268, 706, 300, 706, 5, [150, 170, 200]);
line(268, 718, 294, 718, 5, [150, 170, 200]);
line(384, 664, 420, 690, 11, INK); // other arm on table

// carrot, leaning in (second seat)
oPoly([[428, 560], [484, 560], [456, 706]], [246, 132, 44], 7);
line(456, 560, 438, 516, 11, [74, 184, 86]); // green tops
line(456, 560, 456, 508, 11, [62, 168, 76]);
line(456, 560, 476, 516, 11, [74, 184, 86]);
line(440, 624, 472, 620, 6, [204, 96, 30]); // carrot stripes
line(446, 660, 468, 657, 6, [204, 96, 30]);
eyes(456, 592, 14, 11, 5, -3);
oCircle(456, 620, 8, [150, 70, 30], 4); // amazed "o"

// fried egg, nodding along (right seat)
oEllipse(668, 626, 58, 72, [252, 248, 238], 7); // white
oCircle(668, 618, 34, [252, 186, 52], 6); // yolk face
eyes(668, 610, 13, 10, -5, -2);
arc(668, 624, 11, 0.1 * Math.PI, 0.9 * Math.PI, 6, INK);
circle(640, 632, 7, [248, 160, 140], 0.8); // blush
circle(696, 632, 7, [248, 160, 140], 0.8);
line(622, 668, 586, 694, 11, INK); // arms on table
line(714, 668, 748, 692, 11, INK);

// the meatball chairman, standing ON the casserole, presenting the chart
line(540, 668, 528, 706, 12, INK); // legs planted on the cheese
line(572, 668, 586, 706, 12, INK);
ellipse(524, 710, 16, 7, INK); // shoes
ellipse(590, 710, 16, 7, INK);
oCircle(556, 606, 62, [150, 92, 58], 8); // meatball body
circle(524, 572, 7, [120, 70, 42]); // meatball texture
circle(588, 640, 7, [120, 70, 42]);
circle(596, 578, 6, [120, 70, 42]);
poly([[544, 640], [568, 640], [556, 694]], [216, 48, 48]); // tie
oCircle(556, 640, 9, [216, 48, 48], 4); // tie knot
eyes(556, 596, 20, 15, 6, -2);
arc(556, 612, 16, 0.05 * Math.PI, 0.95 * Math.PI, 7, INK); // big grin
line(612, 612, 664, 580, 12, INK); // arm raised with pointer
line(664, 580, 716, 548, 7, [120, 80, 50]); // pointer stick
line(500, 620, 462, 656, 12, INK); // other arm gesturing

// tiny easel chart on the dish: leftovers-eaten line going UP
line(716, 706, 736, 612, 9, [120, 80, 50]); // easel legs
line(788, 706, 768, 612, 9, [120, 80, 50]);
oRRect(700, 516, 104, 104, 8, WHITE, 6); // chart board
line(716, 600, 716, 534, 5, [170, 185, 205]); // axes
line(716, 600, 788, 600, 5, [170, 185, 205]);
const chartPts: Array<[number, number]> = [[720, 592], [740, 574], [754, 582], [774, 548], [790, 536]];
for (let i = 0; i + 1 < chartPts.length; i++)
  line(chartPts[i][0], chartPts[i][1], chartPts[i + 1][0], chartPts[i + 1][1], 7, [220, 60, 60]);
poly([[790, 524], [796, 544], [778, 540]], [220, 60, 60]); // arrow head
for (const [cx, cy] of chartPts) circle(cx, cy, 5, [220, 60, 60]);

// two faint steam curls in the gaps between guests (kept off their faces)
arc(500, 540, 13, Math.PI * 0.9, Math.PI * 1.9, 5, [235, 248, 252]);
arc(628, 528, 11, Math.PI * 1.1, Math.PI * 2.1, 5, [235, 248, 252]);

// warm lamp glow over the whole meeting + cool night vignette at the corners
glow(512, 640, 430, WARM, 0.16);
glow(0, 0, 420, NIGHT, 0.45);
glow(OUT, 0, 420, NIGHT, 0.45);
glow(0, OUT, 460, NIGHT, 0.5);
glow(OUT, OUT, 460, NIGHT, 0.5);

// ---- downsample 2x2 -> final 1024x1024 --------------------------------------
const finalPx = new Uint8Array(OUT * OUT * 3);
for (let y = 0; y < OUT; y++) {
  for (let x = 0; x < OUT; x++) {
    const o = (y * OUT + x) * 3;
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++)
          sum += pixels[((y * SS + dy) * RW + (x * SS + dx)) * 3 + ch];
      finalPx[o + ch] = Math.round(sum / (SS * SS));
    }
  }
}

// ---- minimal PNG encoder ------------------------------------------------------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(OUT, 0);
ihdr.writeUInt32BE(OUT, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: truecolour RGB
// compression / filter / interlace stay 0

const raw = Buffer.alloc(OUT * (1 + OUT * 3));
for (let y = 0; y < OUT; y++) {
  raw[y * (1 + OUT * 3)] = 0; // filter: none
  Buffer.from(finalPx.buffer, y * OUT * 3, OUT * 3).copy(raw, y * (1 + OUT * 3) + 1);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
]);

const outDir = process.env.OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
