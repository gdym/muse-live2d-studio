import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PNG } from 'pngjs';
import {
  assertSourcesExist,
  chromaKeyGreen,
  createAtomicPackWriter,
  createEmpty,
  loadRequiredPng,
} from '../rigkit/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const REQUIRED_SHEETS = [
  'master_front.png',
  'sheet1_clean_body.png',
  'sheet2_back_hair_tail.png',
  'sheet3_front_hair_fins.png',
  'expr_happy_open.png',
  'expr_pout_starry.png',
];

const SRC_DIR = process.env.MUSE_SRC_DIR || path.join(REPO_ROOT, 'assets-src', 'muse');
const TARGET_DIR = path.join(REPO_ROOT, 'public', 'characters', 'muse');
const W = 864;
const H = 1152;
const MID_X = 432;

assertSourcesExist(SRC_DIR, REQUIRED_SHEETS);

function loadKeyed(name) {
  return chromaKeyGreen(loadRequiredPng(SRC_DIR, name, W, H));
}

// ---------- generic helpers ----------

function shiftPng(src, dx, dy) {
  if (dx === 0 && dy === 0) return src;
  const out = createEmpty(W, H);
  for (let y = 0; y < H; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= H) continue;
    for (let x = 0; x < W; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= W) continue;
      const si = (sy * W + sx) * 4;
      const di = (y * W + x) * 4;
      out.data[di] = src.data[si];
      out.data[di + 1] = src.data[si + 1];
      out.data[di + 2] = src.data[si + 2];
      out.data[di + 3] = src.data[si + 3];
    }
  }
  return out;
}

function centroidOf(png, pred, box) {
  let sx = 0, sy = 0, n = 0;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = (y * W + x) * 4;
      if (png.data[i + 3] > 120 && pred(png.data[i], png.data[i + 1], png.data[i + 2], x, y)) {
        sx += x; sy += y; n++;
      }
    }
  }
  return n ? [sx / n, sy / n, n] : null;
}

/** Shift `sheet` so its masked centroid in `box` matches the master's. */
function alignToMaster(sheet, master, pred, box, label) {
  const a = centroidOf(sheet, pred, box);
  const b = centroidOf(master, pred, box);
  if (!a || !b) {
    console.log(`align ${label}: skipped (centroid missing)`);
    return sheet;
  }
  const dx = Math.round(b[0] - a[0]);
  const dy = Math.round(b[1] - a[1]);
  const cdx = Math.max(-24, Math.min(24, dx));
  const cdy = Math.max(-24, Math.min(24, dy));
  console.log(`align ${label}: shift (${cdx}, ${cdy}) raw (${dx}, ${dy})`);
  return shiftPng(sheet, cdx, cdy);
}

function copyRegion(src, filterFn) {
  const out = createEmpty(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a === 0) continue;
      const res = filterFn(x, y, r, g, b, a);
      if (res) {
        if (Array.isArray(res)) {
          out.data[i] = res[0]; out.data[i + 1] = res[1]; out.data[i + 2] = res[2]; out.data[i + 3] = res[3];
        } else {
          out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b; out.data[i + 3] = a;
        }
      }
    }
  }
  return out;
}

function mergeInto(dst, src) {
  for (let i = 0; i < W * H * 4; i += 4) {
    if (src.data[i + 3] > dst.data[i + 3]) {
      dst.data[i] = src.data[i]; dst.data[i + 1] = src.data[i + 1];
      dst.data[i + 2] = src.data[i + 2]; dst.data[i + 3] = src.data[i + 3];
    }
  }
  return dst;
}

function bboxOf(png, pred, box) {
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = (y * W + x) * 4;
      if (png.data[i + 3] > 40 && pred(png.data[i], png.data[i + 1], png.data[i + 2], x, y)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

const isSkin = (r, g, b) => r > 200 && g > 158 && b > 128 && r >= g - 6;
const isWhite = (r, g, b) => r > 205 && g > 205 && b > 200 && Math.max(r, g, b) - Math.min(r, g, b) < 42;
const isNavy = (r, g, b) => b > r + 8 && r < 95 && g < 125 && b < 185;
const isHairBlue = (r, g, b) => b > 95 && b - r > 28 && g > 55;
const isIrisBlue = (r, g, b) => b > 110 && b - r > 38 && g > 70;

// ---------- load + align sheets ----------

const master = loadKeyed('master_front.png');
let sheet1 = loadKeyed('sheet1_clean_body.png');
let sheet2 = loadKeyed('sheet2_back_hair_tail.png');
let sheet3 = loadKeyed('sheet3_front_hair_fins.png');
let exprHappy = loadKeyed('expr_happy_open.png');
let exprPout = loadKeyed('expr_pout_starry.png');

const FACE_BOX = { x0: 230, y0: 240, x1: 640, y1: 470 };

// sheet1: align head silhouette (row-width profile) to the master's face
{
  const headBottomY = (png) => {
    // first y (scanning down from 300) where the alpha row width collapses to neck width
    for (let y = 300; y < 560; y++) {
      let minX = W, maxX = -1;
      for (let x = 200; x < 670; x++) {
        if (png.data[(y * W + x) * 4 + 3] > 120) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if (maxX - minX < 130) return y;
    }
    return 460;
  };
  const warmSkin = (r, g, b) => r > 195 && g > 150 && b > 120 && r - b > 16;
  const masterChin = (() => {
    let best = 452;
    for (let y = 380; y < 500; y++) {
      for (let x = 405; x <= 460; x++) {
        const i = (y * W + x) * 4;
        if (master.data[i + 3] > 120 && warmSkin(master.data[i], master.data[i + 1], master.data[i + 2])) best = y;
      }
    }
    return best;
  })();
  const headCenterX = (png) => {
    const bb = bboxOf(png, () => true, { x0: 200, y0: 120, x1: 670, y1: 480 });
    return bb ? bb.x + bb.w / 2 : 432;
  };
  const dy = Math.max(-40, Math.min(40, masterChin - headBottomY(sheet1)));
  const dx = Math.max(-24, Math.min(24, Math.round(432 - headCenterX(sheet1))));
  console.log(`align sheet1 head: shift (${dx}, ${dy}) masterChin=${masterChin} sheet1HeadBottom=${headBottomY(sheet1)}`);
  sheet1 = shiftPng(sheet1, dx, dy);
}
sheet3 = alignToMaster(sheet3, master, isHairBlue, { x0: 250, y0: 120, x1: 620, y1: 430 }, 'sheet3 bangs');
exprHappy = alignToMaster(exprHappy, master, isSkin, FACE_BOX, 'exprHappy face');
exprPout = alignToMaster(exprPout, master, isSkin, FACE_BOX, 'exprPout face');
// sheet2: align by hair bbox top-left in the left hair region
{
  const box = { x0: 40, y0: 60, x1: 440, y1: 760 };
  const a = bboxOf(sheet2, isHairBlue, box);
  const b = bboxOf(master, isHairBlue, box);
  if (a && b) {
    const dx = Math.max(-60, Math.min(60, b.x - a.x));
    const dy = Math.max(-60, Math.min(60, b.y - a.y));
    console.log(`align sheet2 bbox: shift (${dx}, ${dy})`);
    sheet2 = shiftPng(sheet2, dx, dy);
  }
}

// ---------- face landmarks (measured on master, symmetrized) ----------
// The generated master is measurably asymmetric (iris midpoint x=422 vs face
// axis 432, mouth centroid x=455). Fix round 2: measure everything, place the
// cleaner eye/brow symmetrically around the face axis and mirror it, and
// recenter nose/mouth on the axis. Face axis = face_base bounds center,
// shifted onto the canvas/body center line (432).

const AXIS = 432;
const eyeRBox = { x0: 225, y0: 300, x1: 415, y1: 420 };
const eyeLBox = { x0: 445, y0: 300, x1: 635, y1: 420 };
const headPivot = [AXIS, 450];
const neckPivot = [AXIS, 478];

function mirrorX(png, axis) {
  const out = createEmpty(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = Math.round(2 * axis - x);
      if (sx < 0 || sx >= W) continue;
      const si = (y * W + sx) * 4;
      const di = (y * W + x) * 4;
      out.data[di] = png.data[si];
      out.data[di + 1] = png.data[si + 1];
      out.data[di + 2] = png.data[si + 2];
      out.data[di + 3] = png.data[si + 3];
    }
  }
  return out;
}

// Feather a part's alpha border (3px ramp based on distance to the nearest
// transparent pixel, approximated by two erosion passes) so extracted mouth
// parts don't show a hard rectangular edge against the skin.
function featherAlphaEdges(png, px = 3) {
  const out = createEmpty(W, H);
  out.data.set(png.data);
  const bb = bboxOf(png, () => true, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  if (!bb) return out;
  const dist = new Float32Array(W * H).fill(99);
  for (let y = bb.y; y < bb.y + bb.h; y++) {
    for (let x = bb.x; x < bb.x + bb.w; x++) {
      if (png.data[(y * W + x) * 4 + 3] <= 40) dist[y * W + x] = 0;
    }
  }
  for (let pass = 0; pass < px; pass++) {
    const prev = Float32Array.from(dist);
    for (let y = bb.y; y < bb.y + bb.h; y++) {
      for (let x = bb.x; x < bb.x + bb.w; x++) {
        if (prev[y * W + x] > pass) {
          const near =
            (x > 0 && prev[y * W + x - 1] <= pass) ||
            (x < W - 1 && prev[y * W + x + 1] <= pass) ||
            (y > 0 && prev[(y - 1) * W + x] <= pass) ||
            (y < H - 1 && prev[(y + 1) * W + x] <= pass);
          if (near) dist[y * W + x] = pass + 1;
        }
      }
    }
  }
  for (let y = bb.y; y < bb.y + bb.h; y++) {
    for (let x = bb.x; x < bb.x + bb.w; x++) {
      const i = (y * W + x) * 4;
      if (out.data[i + 3] <= 40) continue;
      const d = dist[y * W + x];
      if (d <= px) out.data[i + 3] = Math.round(out.data[i + 3] * (d / (px + 1)));
    }
  }
  return out;
}

function alphaCentroid(png, box) {
  let sx = 0, sy = 0, n = 0;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = (y * W + x) * 4;
      if (png.data[i + 3] > 40) { sx += x; sy += y; n++; }
    }
  }
  return n ? [sx / n, sy / n, n] : null;
}

function alphaBBox(png) {
  return bboxOf(png, () => true, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
}

// ---------- eye split (adapted from process_rig splitCommercialEye) ----------

function splitEye(src, box) {
  const { x0, y0, x1, y1 } = box;
  let sumX = 0, sumY = 0, count = 0;
  let iMinX = W, iMaxX = 0, iMinY = H, iMaxY = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a > 120 && isIrisBlue(r, g, b)) {
        sumX += x; sumY += y; count++;
        if (x < iMinX) iMinX = x;
        if (x > iMaxX) iMaxX = x;
        if (y < iMinY) iMinY = y;
        if (y > iMaxY) iMaxY = y;
      }
    }
  }
  const cx = count ? sumX / count : (x0 + x1) / 2;
  const cy = count ? sumY / count : (y0 + y1) / 2;
  const rx = Math.max(20, (iMaxX - iMinX) * 0.54);
  const ry = Math.max(18, (iMaxY - iMinY) * 0.56);

  const isLash = new Uint8Array(W * H);
  const isCrease = new Uint8Array(W * H);
  const isInterior = new Uint8Array(W * H);

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a < 15) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const dIris = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const blueChroma = b - r;
      const warmCrease = y <= cy - ry * 0.95 && lum > 70 && lum < 215 && r >= b - 10 && !isHairBlue(r, g, b);
      const darkLash =
        (lum < 82 && blueChroma < 45) ||
        (y < cy - ry * 0.72 && lum < 165 && blueChroma < 30) ||
        (dIris > 1.08 && lum < 175 && blueChroma < 28) ||
        (y > cy + ry * 0.92 && lum < 175 && blueChroma < 35);
      if (warmCrease) isCrease[y * W + x] = 1;
      else if (darkLash) isLash[y * W + x] = 1;
      else if (dIris < 1.18) isInterior[y * W + x] = 1;
    }
  }

  const sclera = createEmpty(W, H);
  const iris = createEmpty(W, H);
  const glow = createEmpty(W, H);
  const hlMain = createEmpty(W, H);
  const hlSub = createEmpty(W, H);
  const lashesUpper = createEmpty(W, H);
  const lashesLower = createEmpty(W, H);
  const crease = createEmpty(W, H);

  // Sclera bounded by the actual lash lines (almond eye opening), not an ellipse:
  // per column, opening spans from just below the upper-lash edge to just above
  // the lower-lash edge. This keeps white eye corners beside the iris and stops
  // the sclera disc from spilling onto the cheek / past the eye corners.
  const irisTop = new Int32Array(W).fill(9999);
  const irisBot = new Int32Array(W).fill(-1);
  const upBotRaw = new Int32Array(W).fill(-1); // lower edge of upper lash
  const lowTopRaw = new Int32Array(W).fill(9999); // upper edge of lower lash
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a > 120 && isIrisBlue(r, g, b)) {
        if (y < irisTop[x]) irisTop[x] = y;
        if (y > irisBot[x]) irisBot[x] = y;
      }
      if (isLash[y * W + x]) {
        if (y <= cy + 2 && y > upBotRaw[x]) upBotRaw[x] = y;
        if (y > cy + ry * 0.35 && y < lowTopRaw[x]) lowTopRaw[x] = y;
      }
    }
  }
  // lower lid must sit below the iris bottom in the same column
  for (let x = x0; x <= x1; x++) {
    if (irisBot[x] >= 0 && lowTopRaw[x] < 9999) lowTopRaw[x] = Math.max(lowTopRaw[x], irisBot[x] + 1);
  }
  // median-filter bounds across 5 columns to kill stray detections
  const medFilter = (arr, missing) => {
    const out = new Int32Array(W).fill(missing);
    for (let x = x0; x <= x1; x++) {
      const vals = [];
      for (let dx = -2; dx <= 2; dx++) {
        const v = arr[x + dx];
        if (v !== undefined && v !== missing) vals.push(v);
      }
      if (vals.length) {
        vals.sort((p, q) => p - q);
        out[x] = vals[Math.floor(vals.length / 2)];
      }
    }
    return out;
  };
  const upBotF = medFilter(upBotRaw, -1);
  const lowTopF = medFilter(lowTopRaw, 9999);
  // column range: iris columns extended by at most 14px (white eye corners),
  // trimmed to where a lash bound or iris exists
  let irisMinX = W, irisMaxX = -1;
  for (let x = x0; x <= x1; x++) if (irisBot[x] >= 0) { if (x < irisMinX) irisMinX = x; if (x > irisMaxX) irisMaxX = x; }
  let xMin = Math.max(x0, irisMinX - 14);
  let xMax = Math.min(x1, irisMaxX + 14);
  const hasBound = (x) => irisBot[x] >= 0 || upBotF[x] >= 0 || lowTopF[x] < 9999;
  while (xMin < xMax && !hasBound(xMin)) xMin++;
  while (xMax > xMin && !hasBound(xMax)) xMax--;
  // interpolate missing bounds between defined columns
  const interp = (arr, missing, fallback) => {
    const out = new Float32Array(W).fill(NaN);
    let lastX = -1, lastV = 0;
    for (let x = xMin; x <= xMax; x++) {
      if (arr[x] !== missing) {
        if (lastX >= 0 && x - lastX > 1) {
          for (let gx = lastX + 1; gx < x; gx++) out[gx] = lastV + (arr[x] - lastV) * ((gx - lastX) / (x - lastX));
        }
        out[x] = arr[x]; lastX = x; lastV = arr[x];
      }
    }
    for (let x = xMin; x <= xMax; x++) if (Number.isNaN(out[x])) out[x] = fallback(x);
    return out;
  };
  const upBot = interp(upBotF, -1, (x) => (irisTop[x] < 9999 ? irisTop[x] - 3 : cy - ry));
  // Lower boundary fallback stays close under the iris (cy + 0.72*ry): the old
  // cy + 0.9*ry fallback let the sclera hang below the lower lash line near the
  // inner corner, which rendered as a white tear streak on the cheek.
  const lowTop = interp(lowTopF, 9999, (x) => (irisBot[x] >= 0 ? irisBot[x] + 1 : cy + ry * 0.72));
  const cornerMidY = (xIn) => {
    const t = Math.round(upBot[xIn]) + 1;
    const b = Math.round(lowTop[xIn]) - 1;
    return (t + b) / 2;
  };
  const midL = cornerMidY(Math.min(xMax, xMin + 12));
  const midR = cornerMidY(Math.max(xMin, xMax - 12));
  for (let x = xMin; x <= xMax; x++) {
    let topY = Math.max(y0, Math.round(upBot[x]) + 1);
    let botY = Math.min(y1, Math.round(lowTop[x]) - 1);
    // hard caps: never below the detected lower lash, never more than 2px
    // below the iris bottom in this column
    if (lowTopF[x] < 9999) botY = Math.min(botY, lowTopF[x] - 1);
    if (irisBot[x] >= 0) botY = Math.min(botY, irisBot[x] + 2);
    // almond corner pinch over the outer 16 columns; the last 5 columns are
    // clamped to a point around the corner midline so no white tab can hang
    // below the inner corner
    const endDist = Math.min(x - xMin, xMax - x);
    if (endDist < 16) {
      const cm = x - xMin <= xMax - x ? midL : midR;
      const k = (endDist + 1) / 17;
      topY = Math.round(cm - (cm - topY) * k);
      botY = Math.round(cm + (botY - cm) * k);
      if (endDist < 5) {
        topY = Math.max(topY, Math.round(cm) - 3);
        botY = Math.min(botY, Math.round(cm) + 3);
      }
    }
    if (botY < topY) continue;
    const span = Math.max(1, botY - topY);
    for (let y = topY; y <= botY; y++) {
      const t = (y - topY) / span;
      const shadow = Math.max(0, 1 - t / 0.4);
      const i = (y * W + x) * 4;
      sclera.data[i] = Math.round(252 - shadow * 30);
      sclera.data[i + 1] = Math.round(253 - shadow * 22);
      sclera.data[i + 2] = 255;
      const edgeDist = Math.min(y - topY, botY - y);
      let alpha = edgeDist === 0 ? 150 : edgeDist === 1 ? 220 : 255;
      if (endDist === 0) alpha = Math.min(alpha, 160);
      sclera.data[i + 3] = alpha;
    }
  }

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a < 10) continue;
      if (isCrease[y * W + x]) {
        crease.data[i] = r; crease.data[i + 1] = g; crease.data[i + 2] = b; crease.data[i + 3] = a;
        continue;
      }
      if (isLash[y * W + x]) {
        const dst = y >= cy + ry * 0.68 ? lashesLower : lashesUpper;
        dst.data[i] = r; dst.data[i + 1] = g; dst.data[i + 2] = b; dst.data[i + 3] = a;
        continue;
      }
      const d = Math.hypot((x - cx) / (rx * 1.06), (y - cy) / (ry * 1.06));
      if (d > 1.05) continue;
      const edgeFade = d < 0.92 ? 1 : Math.max(0, (1.05 - d) / 0.13);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const isMainHl = d < 0.88 && lum > 218 && sat < 70 && y < cy + ry * 0.5;
      const isSubHl = d < 0.88 && y >= cy + ry * 0.18 && b > 205 && g > 165 && r > 105;
      const isGlow = d < 0.95 && y >= cy + ry * 0.35 && b > 175 && g > 140 && !isMainHl && !isSubHl;
      if (isMainHl) {
        hlMain.data[i] = r; hlMain.data[i + 1] = g; hlMain.data[i + 2] = b; hlMain.data[i + 3] = Math.round(a * edgeFade);
        const tY = Math.max(0, Math.min(1, (y - (cy - ry)) / (2 * ry)));
        iris.data[i] = Math.round(28 + tY * 55);
        iris.data[i + 1] = Math.round(80 + tY * 95);
        iris.data[i + 2] = Math.round(180 + tY * 60);
        iris.data[i + 3] = Math.round(a * edgeFade);
      } else if (isSubHl) {
        hlSub.data[i] = r; hlSub.data[i + 1] = g; hlSub.data[i + 2] = b; hlSub.data[i + 3] = Math.round(a * 0.85 * edgeFade);
        iris.data[i] = Math.round(r * 0.6 + 60 * 0.4);
        iris.data[i + 1] = Math.round(g * 0.7 + 140 * 0.3);
        iris.data[i + 2] = Math.round(b * 0.92 + 240 * 0.08);
        iris.data[i + 3] = Math.round(a * edgeFade);
      } else if (isGlow) {
        glow.data[i] = r; glow.data[i + 1] = g; glow.data[i + 2] = b; glow.data[i + 3] = Math.round(a * 0.8 * edgeFade);
        iris.data[i] = Math.round(r * 0.75 + 40 * 0.25);
        iris.data[i + 1] = Math.round(g * 0.8 + 120 * 0.2);
        iris.data[i + 2] = Math.round(b * 0.95 + 230 * 0.05);
        iris.data[i + 3] = Math.round(a * edgeFade);
      } else {
        iris.data[i] = r; iris.data[i + 1] = g; iris.data[i + 2] = b; iris.data[i + 3] = Math.round(a * edgeFade);
      }
    }
  }
  return { sclera, iris, glow, hlMain, hlSub, lashesUpper, lashesLower, crease, center: [cx, cy], irisCount: count };
}

function extractStarry(src, box, center) {
  const out = createEmpty(W, H);
  const [cx, cy] = center;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a < 20) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const d = Math.hypot(x - cx, y - cy);
      // star sparkles: near-white or pale cyan bright pixels inside iris area
      if (d < 52 && lum > 205 && b > 190 && r > 150) {
        out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b; out.data[i + 3] = a;
      }
    }
  }
  return out;
}

function extractClosedEye(src, box) {
  return copyRegion(src, (x, y, r, g, b, a) => {
    if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) return false;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum < 150 && b - r < 55 && !isHairBlue(r, g, b);
  });
}

// ---------- mouth splits ----------

function splitOpenMouth(src) {
  const cavity = createEmpty(W, H);
  const teeth = createEmpty(W, H);
  const tongue = createEmpty(W, H);
  const lipOpen = createEmpty(W, H);
  const box = bboxOf(src, (r, g, b) => r > 70 && r - b > 22 && g < 165, { x0: 385, y0: 390, x1: 480, y1: 465 })
    || { x: 398, y: 398, w: 68, h: 52 };
  console.log('open mouth box', box);
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2], a = src.data[i + 3];
      if (a < 18) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const relY = (y - box.y) / box.h;
      const isOutline = lum < 115 || (relY < 0.16 && lum < 150);
      const isTeeth = lum > 200 && r - b < 40 && relY < 0.42;
      const isTongue = !isOutline && !isTeeth && r > 165 && g > 85 && relY > 0.45;
      const isInterior = r - b > 18 && lum < 215;
      if (!isInterior && !isOutline) continue;
      if (isOutline) {
        lipOpen.data[i] = r; lipOpen.data[i + 1] = g; lipOpen.data[i + 2] = b; lipOpen.data[i + 3] = a;
        cavity.data[i] = 138; cavity.data[i + 1] = 54; cavity.data[i + 2] = 68; cavity.data[i + 3] = Math.round(a * 0.92);
      } else {
        cavity.data[i] = 150; cavity.data[i + 1] = 58; cavity.data[i + 2] = 74; cavity.data[i + 3] = a;
        if (isTeeth) {
          teeth.data[i] = Math.min(255, r + 6); teeth.data[i + 1] = Math.min(255, g + 6); teeth.data[i + 2] = Math.min(255, b + 8); teeth.data[i + 3] = a;
        } else if (isTongue) {
          tongue.data[i] = r; tongue.data[i + 1] = g; tongue.data[i + 2] = b; tongue.data[i + 3] = a;
        } else {
          cavity.data[i] = r; cavity.data[i + 1] = g; cavity.data[i + 2] = b; cavity.data[i + 3] = a;
        }
      }
    }
  }
  return { cavity, teeth, tongue, lipOpen };
}

function extractNose(src) {
  const nose = createEmpty(W, H);
  let sr = 0, sg = 0, sb = 0, sc = 0;
  for (let y = 388; y <= 400; y++) {
    for (const x of [414, 415, 416, 448, 449, 450]) {
      const i = (y * W + x) * 4;
      sr += src.data[i]; sg += src.data[i + 1]; sb += src.data[i + 2]; sc++;
    }
  }
  const skinR = sr / sc, skinG = sg / sc, skinB = sb / sc;
  for (let y = 388; y <= 408; y++) {
    for (let x = 424; x <= 441; x++) {
      const i = (y * W + x) * 4;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2];
      const diff = Math.abs(r - skinR) + Math.abs(g - skinG) + Math.abs(b - skinB);
      if (diff > 16) {
        nose.data[i] = r; nose.data[i + 1] = g; nose.data[i + 2] = b;
        nose.data[i + 3] = Math.min(255, Math.round((diff - 12) * 5));
      }
    }
  }
  return nose;
}

function buildNeckShadow(bodyInner) {
  // Fix round 2: widened to span the full jaw width (~185px) so the chin seam
  // stays covered at every head angle; the old 68px ellipse left the jaw
  // corners exposed.
  const out = createEmpty(W, H);
  const ncx = AXIS, ncy = 476, nrx = 92, nry = 30;
  for (let y = ncy - 36; y <= ncy + 38; y++) {
    for (let x = ncx - 100; x <= ncx + 100; x++) {
      const i = (y * W + x) * 4;
      if (bodyInner.data[i + 3] < 120) continue;
      const d = Math.hypot((x - ncx) / nrx, (y - ncy) / nry);
      if (d < 1.0) {
        const falloff = Math.pow(1 - d, 1.4);
        out.data[i] = 118; out.data[i + 1] = 84; out.data[i + 2] = 120;
        out.data[i + 3] = Math.round(falloff * 135);
      }
    }
  }
  return out;
}

// ---------- body / dress extraction ----------

// face_base: clean skin head from sheet1 (largest skin mass in head box, holes filled by dilation)
const faceBase = (() => {
  const raw = copyRegion(sheet1, (x, y, r, g, b) =>
    x >= 215 && x <= 650 && y >= 150 && y <= 478 && (isSkin(r, g, b) || (r > 235 && g > 200 && b > 175)));
  // fill interior holes: any pixel surrounded by face pixels becomes skin-colored
  const out = createEmpty(W, H);
  raw.data.copy(out.data);
  for (let y = 160; y <= 470; y++) {
    for (let x = 225; x <= 640; x++) {
      const i = (y * W + x) * 4;
      if (out.data[i + 3] > 0) continue;
      let n = 0;
      for (let dy = -6; dy <= 6; dy += 3) {
        for (let dx = -6; dx <= 6; dx += 3) {
          if (raw.data[((y + dy) * W + (x + dx)) * 4 + 3] > 0) n++;
        }
      }
      if (n >= 14) {
        out.data[i] = 255; out.data[i + 1] = 231; out.data[i + 2] = 214; out.data[i + 3] = 255;
      }
    }
  }
  // warm the mannequin skin toward the master's cheek tone (median of cheek skin pixels)
  const medianSkin = (png, boxes) => {
    const rs = [], gs = [], bs = [];
    for (const box of boxes) {
      for (let y = box.y0; y <= box.y1; y++) {
        for (let x = box.x0; x <= box.x1; x++) {
          const i = (y * W + x) * 4;
          const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2];
          if (png.data[i + 3] > 120 && r > 195 && g > 150 && b > 118 && r - b > 14) {
            rs.push(r); gs.push(g); bs.push(b);
          }
        }
      }
    }
    const med = (a) => a.sort((p, q) => p - q)[Math.floor(a.length / 2)] || 240;
    return [med(rs), med(gs), med(bs)];
  };
  const target = medianSkin(master, [
    { x0: 300, y0: 296, x1: 360, y1: 330 },
    { x0: 505, y0: 296, x1: 565, y1: 330 },
    { x0: 395, y0: 428, x1: 470, y1: 448 },
  ]);
  const source = medianSkin(sheet1, [{ x0: 330, y0: 260, x1: 535, y1: 400 }]);
  const gain = target.map((t, k) => {
    const full = t / Math.max(1, source[k]);
    return Math.max(0.9, Math.min(1.06, 1 + (full - 1) * 0.55)); // partial blend, avoid sunburn pink
  });
  console.log('skin tint target', target, 'source', source, 'gain', gain.map((g) => g.toFixed(3)));
  for (let i = 0; i < W * H * 4; i += 4) {
    if (out.data[i + 3] === 0) continue;
    out.data[i] = Math.min(255, Math.round(out.data[i] * gain[0]));
    out.data[i + 1] = Math.min(255, Math.round(out.data[i + 1] * gain[1]));
    out.data[i + 2] = Math.min(255, Math.round(out.data[i + 2] * gain[2]));
  }
  // Fix round 2 (landmarks): shift the face so its bounds center sits exactly
  // on the face axis; every other face part is then placed relative to AXIS.
  const fb0 = bboxOf(out, () => true, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  const faceDx = Math.round(AXIS - (fb0.x + fb0.w / 2));
  const shifted = shiftPng(out, faceDx, 0);
  console.log(`face_base axis shift dx=${faceDx} bounds=${JSON.stringify(fb0)}`);
  // Fix round 2 (chin seam): the extraction's hard bottom edge at the jaw
  // rendered as a straight horizontal seam. Extend skin ~30px below the jaw
  // curve (longest at the chin center, tapering to the sides) sampling the
  // skin tone just above the edge, feathering alpha over the last 12px so
  // the face melts into the neck shadow instead of ending in a cut line.
  const fb = bboxOf(shifted, () => true, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  // Pre-sample each column's edge skin color, then smooth across columns so
  // the extension doesn't show vertical striping at close zoom.
  const edgeColor = new Map();
  for (let x = fb.x; x < fb.x + fb.w; x++) {
    let bottomY = -1;
    for (let y = fb.y + fb.h - 1; y >= fb.y; y--) {
      if (shifted.data[(y * W + x) * 4 + 3] > 40) { bottomY = y; break; }
    }
    if (bottomY < 420) continue;
    let sr = 255, sg = 231, sb = 214;
    for (let y = bottomY; y >= bottomY - 14 && y >= 0; y--) {
      const i = (y * W + x) * 4;
      if (shifted.data[i + 3] > 200) { sr = shifted.data[i]; sg = shifted.data[i + 1]; sb = shifted.data[i + 2]; break; }
    }
    edgeColor.set(x, [bottomY, sr, sg, sb]);
  }
  const smoothColor = (x) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (let dx = -4; dx <= 4; dx++) {
      const c = edgeColor.get(x + dx);
      if (!c) continue;
      r += c[1]; g += c[2]; b += c[3]; n++;
    }
    return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [255, 231, 214];
  };
  for (let x = fb.x; x < fb.x + fb.w; x++) {
    const ec = edgeColor.get(x);
    if (!ec) continue;
    const bottomY = ec[0];
    const extLen = Math.round(30 * Math.max(0.35, 1 - Math.abs(x - AXIS) / 190));
    const [sr, sg, sb] = smoothColor(x);
    for (let k = 1; k <= extLen; k++) {
      const y = bottomY + k;
      if (y >= H) break;
      const i = (y * W + x) * 4;
      if (shifted.data[i + 3] > 40) continue;
      const feather = k <= extLen - 12 ? 1 : Math.max(0, 1 - (k - (extLen - 12)) / 12);
      shifted.data[i] = sr;
      shifted.data[i + 1] = sg;
      shifted.data[i + 2] = sb;
      shifted.data[i + 3] = Math.round(255 * feather);
    }
  }
  return shifted;
})();

// body_inner: sheet1 from neck down (torso underlayer + legs + shoes), excluding arm columns;
// cut the white mannequin skirt band (y 800..980) so it never peeks below the navy skirt hem
const isSkirtWhite = (r, g, b) => r > 238 && g > 232 && b > 228 && r - b < 16;
const bodyInner = (() => {
  const base = copyRegion(sheet1, (x, y, r, g, b) =>
    y >= 438 && x >= 300 && x <= 565 && !(y > 798 && y < 905 && isSkirtWhite(r, g, b)));
  // clip legs to the master's leg silhouette (dilated): sheet1's legs sit
  // wider than the master's skirt covers, which left a stray pink leg and
  // rectangular thigh patches outside/below the hem
  let legMaskFull = null;
  {
    const legMask = new Uint8Array(W * H);
    for (let y = 855; y <= 1015; y++) {
      for (let x = 295; x <= 570; x++) {
        if (master.data[(y * W + x) * 4 + 3] > 60) legMask[y * W + x] = 1;
      }
    }
    const dilate = (mask, rad) => {
      const out = new Uint8Array(W * H);
      for (let y = 855; y <= 1015; y++) {
        for (let x = 295; x <= 570; x++) {
          if (!mask[y * W + x]) continue;
          for (let dy = -rad; dy <= rad; dy++) {
            for (let dx = -rad; dx <= rad; dx++) {
              const nx = x + dx, ny = y + dy;
              if (nx >= 0 && nx < W && ny >= 0 && ny < H) out[ny * W + nx] = 1;
            }
          }
        }
      }
      return out;
    };
    const maskFull = dilate(legMask, 3);
    legMaskFull = maskFull;
    const maskSoft = dilate(legMask, 5);
    for (let y = 855; y <= 1015; y++) {
      for (let x = 295; x <= 570; x++) {
        const p = y * W + x;
        if (!maskSoft[p]) base.data[p * 4 + 3] = 0;
        else if (!maskFull[p]) base.data[p * 4 + 3] = Math.round(base.data[p * 4 + 3] * 0.45);
      }
    }
  }
  // recolor the thigh band to stocking tone with luminance preserved, so
  // sheet1's bare-skin thighs read as continuous shaded stockings under the
  // skirt (pinkness-based blending was too weak: skin and stocking differ by
  // only ~10 in r-b). Dark outline strokes keep most of their color.
  {
    const rs = [], gs = [], bs = [];
    for (let y = 965; y <= 1045; y++) {
      for (let x = 330; x <= 540; x++) {
        const i = (y * W + x) * 4;
        if (base.data[i + 3] > 120 && base.data[i] > 195 && base.data[i + 1] > 175) {
          rs.push(base.data[i]); gs.push(base.data[i + 1]); bs.push(base.data[i + 2]);
        }
      }
    }
    const med = (a) => a.sort((p, q) => p - q)[Math.floor(a.length / 2)] || 240;
    const stock = [med(rs), med(gs), med(bs)];
    const stockLum = 0.299 * stock[0] + 0.587 * stock[1] + 0.114 * stock[2];
    console.log('stocking tone', stock);
    for (let y = 845; y <= 1030; y++) {
      const vBlend = Math.min(1, Math.max(0, (y - 845) / 20)) * Math.min(1, Math.max(0, (1030 - y) / 25));
      for (let x = 300; x <= 565; x++) {
        const i = (y * W + x) * 4;
        if (base.data[i + 3] === 0) continue;
        const r = base.data[i], g = base.data[i + 1], b = base.data[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        // mostly flatten to stocking tone (sheet1's thigh shadow band is much
        // darker than its stockings; preserving luminance kept a visible
        // patch) with only a whisper of the original shading
        const scale = 0.95 + 0.05 * Math.min(1.03, lum / stockLum);
        const k = (lum < 110 ? 0.25 : 0.97) * vBlend;
        base.data[i] = Math.round(r * (1 - k) + Math.min(255, stock[0] * scale) * k);
        base.data[i + 1] = Math.round(g * (1 - k) + Math.min(255, stock[1] * scale) * k);
        base.data[i + 2] = Math.round(b * (1 - k) + Math.min(255, stock[2] * scale) * k);
      }
    }
  }
  // fill leg gaps inside the master's silhouette: sheet1's legs are narrower
  // than the master's in places, leaving holes beside the stockings
  if (legMaskFull) {
    // fill with the row's median stocking color (nearest-pixel copying
    // propagated edge fringe row-by-row into stripes)
    for (let y = 870; y <= 1015; y++) {
      const rs = [], gs = [], bs = [];
      for (let x = 300; x <= 565; x++) {
        const i = (y * W + x) * 4;
        if (base.data[i + 3] >= 200) {
          const lum = 0.299 * base.data[i] + 0.587 * base.data[i + 1] + 0.114 * base.data[i + 2];
          if (lum > 150) { rs.push(base.data[i]); gs.push(base.data[i + 1]); bs.push(base.data[i + 2]); }
        }
      }
      if (!rs.length) continue;
      const med = (a) => a.sort((p, q) => p - q)[Math.floor(a.length / 2)];
      const fillC = [Math.round(med(rs) * 0.985), Math.round(med(gs) * 0.985), Math.round(med(bs) * 0.985)];
      for (let x = 300; x <= 565; x++) {
        const p = y * W + x;
        if (!legMaskFull[p] || base.data[p * 4 + 3] >= 40) continue;
        base.data[p * 4] = fillC[0];
        base.data[p * 4 + 1] = fillC[1];
        base.data[p * 4 + 2] = fillC[2];
        base.data[p * 4 + 3] = 255;
      }
    }
  }
  // soft under-skirt shadow on the thighs so the sheet1 hem line reads as shade, not a band
  for (let y = 852; y <= 928; y++) {
    const t = (y - 852) / 76;
    const f = 0.8 + 0.2 * t;
    for (let x = 300; x <= 565; x++) {
      const i = (y * W + x) * 4;
      if (base.data[i + 3] === 0) continue;
      base.data[i] = Math.round(base.data[i] * f);
      base.data[i + 1] = Math.round(base.data[i + 1] * f);
      base.data[i + 2] = Math.round(base.data[i + 2] * f);
    }
  }
  return base;
})();

// arms from master (navy sleeves + cuffs + hands); skirt/apron parts draw over overlaps.
// y capped at 860: without the cap the skin test scoops up the master's bare
// legs below the skirt hem, which then show as pink strips beside body_inner
const isArmPx = (r, g, b, y) =>
  (isNavy(r, g, b) || isSkin(r, g, b) || (isWhite(r, g, b) && y > 630)) &&
  !(g > 135 && b > 175 && r < 190); // exclude light-blue hair tips
const armR = copyRegion(master, (x, y, r, g, b) => x >= 115 && x <= 365 && y >= 465 && y <= 860 && isArmPx(r, g, b, y));
const armL = copyRegion(master, (x, y, r, g, b) => x >= 500 && x <= 750 && y >= 465 && y <= 860 && isArmPx(r, g, b, y));

const neckShadow = buildNeckShadow(bodyInner);

// dress parts from master
const apronMain = (() => {
  const white = copyRegion(master, (x, y, r, g, b) =>
    x >= 235 && x <= 630 && y >= 585 && y <= 835 && isWhite(r, g, b));
  // keep largest connected component (the apron), drop stray whites (cuffs/collar)
  return keepLargestComponent(white);
})();

const skirtPleated = (() => {
  const base = copyRegion(master, (x, y, r, g, b) => {
    if (x < 165 || x > 705 || y < 615 || y > 905) return false;
    if (apronMain.data[(y * W + x) * 4 + 3] > 0) return false;
    return isNavy(r, g, b) || (y > 795 && isWhite(r, g, b));
  });
  // neutralize the pinkish frill-shadow tint on the white hem so it sits
  // naturally over stockings instead of reading as a skin patch
  for (let y = 845; y <= 905; y++) {
    for (let x = 165; x <= 705; x++) {
      const i = (y * W + x) * 4;
      if (base.data[i + 3] === 0) continue;
      const r = base.data[i], g = base.data[i + 1], b = base.data[i + 2];
      if (r - b > 14 && r > 200) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const s = lum / 248;
        base.data[i] = Math.round(r * 0.35 + Math.min(255, 252 * s) * 0.65);
        base.data[i + 1] = Math.round(g * 0.35 + Math.min(255, 246 * s) * 0.65);
        base.data[i + 2] = Math.round(b * 0.35 + Math.min(255, 242 * s) * 0.65);
      }
    }
  }
  return base;
})();

const bodiceChest = copyRegion(master, (x, y, r, g, b) => {
  if (x < 285 || x > 580 || y < 448 || y > 655) return false;
  if (apronMain.data[(y * W + x) * 4 + 3] > 0) return false;
  if (isSkin(r, g, b) && y < 500) return false; // neck skin belongs to body_inner
  return true;
});

const waistBowR = copyRegion(master, (x, y, r, g, b) =>
  x >= 225 && x <= 345 && y >= 590 && y <= 745 &&
  apronMain.data[(y * W + x) * 4 + 3] === 0 && skirtPleated.data[(y * W + x) * 4 + 3] === 0 &&
  (isWhite(r, g, b) || isNavy(r, g, b)));
const waistBowL = copyRegion(master, (x, y, r, g, b) =>
  x >= 520 && x <= 640 && y >= 590 && y <= 745 &&
  apronMain.data[(y * W + x) * 4 + 3] === 0 && skirtPleated.data[(y * W + x) * 4 + 3] === 0 &&
  (isWhite(r, g, b) || isNavy(r, g, b)));

function keepLargestComponent(png) {
  const label = new Int32Array(W * H).fill(-1);
  let best = -1, bestSize = 0, cur = 0;
  const stack = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (png.data[p * 4 + 3] <= 10 || label[p] >= 0) continue;
      let size = 0;
      stack.length = 0;
      stack.push(p);
      label[p] = cur;
      while (stack.length) {
        const q = stack.pop();
        size++;
        const qx = q % W, qy = (q / W) | 0;
        const nb = [qx > 0 ? q - 1 : -1, qx < W - 1 ? q + 1 : -1, qy > 0 ? q - W : -1, qy < H - 1 ? q + W : -1];
        for (const nIdx of nb) {
          if (nIdx >= 0 && label[nIdx] < 0 && png.data[nIdx * 4 + 3] > 10) {
            label[nIdx] = cur;
            stack.push(nIdx);
          }
        }
      }
      if (size > bestSize) { bestSize = size; best = cur; }
      cur++;
    }
  }
  const out = createEmpty(W, H);
  for (let p = 0; p < W * H; p++) {
    if (label[p] === best) {
      out.data[p * 4] = png.data[p * 4];
      out.data[p * 4 + 1] = png.data[p * 4 + 1];
      out.data[p * 4 + 2] = png.data[p * 4 + 2];
      out.data[p * 4 + 3] = png.data[p * 4 + 3];
    }
  }
  return out;
}

// ---------- sheet2: back hair + whale tail ----------

const whaleTail = copyRegion(sheet2, (x, y) => x >= 585 && y <= 905);
const backHair = (() => {
  const base = copyRegion(sheet2, (x, y) => !(x >= 585 && y <= 905));
  // sheet2's hair mass is narrower than the master's; fill side gaps with master side hair
  const fill = copyRegion(master, (x, y, r, g, b) =>
    isHairBlue(r, g, b) && y >= 140 && y <= 838 && (x < 255 || (x >= 615 && y >= 480)));
  mergeInto(base, fill);
  // de-whiten: chroma-key fringe / pale pixels in the crown zone of sheet2
  // would show through bangs gaps as white patches; recolor them to the
  // nearest hair-blue below in the same column
  for (let y = 60; y <= 330; y++) {
    for (let x = 200; x <= 665; x++) {
      const i = (y * W + x) * 4;
      if (base.data[i + 3] < 40) continue;
      const r = base.data[i], g = base.data[i + 1], b = base.data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 195 && sat < 55) {
        let found = false;
        for (let yy = y + 1; yy <= Math.min(420, y + 90); yy++) {
          const j = (yy * W + x) * 4;
          if (base.data[j + 3] >= 40 && isHairBlue(base.data[j], base.data[j + 1], base.data[j + 2])) {
            base.data[i] = base.data[j]; base.data[i + 1] = base.data[j + 1]; base.data[i + 2] = base.data[j + 2];
            found = true; break;
          }
        }
        if (!found) { base.data[i] = 42; base.data[i + 1] = 82; base.data[i + 2] = 150; }
      }
    }
  }
  return base;
})();

// ---------- sheet3: front hair / fins / headdress / bows / ahoge ----------

const ahoge = (() => {
  const out = createEmpty(W, H);
  for (let y = 20; y <= 165; y++) {
    for (let x = 315; x <= 505; x++) {
      const i = (y * W + x) * 4;
      const a = sheet3.data[i + 3];
      if (a === 0) continue;
      if (y <= 148 || (y <= 162 && x <= 400)) {
        const fade = y > 138 ? Math.max(0, 1 - (y - 138) / 16) : 1;
        out.data[i] = sheet3.data[i]; out.data[i + 1] = sheet3.data[i + 1];
        out.data[i + 2] = sheet3.data[i + 2]; out.data[i + 3] = Math.round(a * fade);
      }
    }
  }
  return out;
})();

// master's frill bottom edge per column: bottom of the contiguous white run
// starting at the frill top (small shadow gaps allowed). A plain "lowest
// white pixel" scan wrongly catches eye whites at y~315.
function frillEdgesByColumn() {
  const top = new Int32Array(W).fill(9999);
  const bot = new Int32Array(W).fill(-1);
  for (let x = 205; x <= 660; x++) {
    let gap = 0;
    for (let y = 55; y <= 285; y++) {
      const i = (y * W + x) * 4;
      const white = master.data[i + 3] > 120 && isWhite(master.data[i], master.data[i + 1], master.data[i + 2]);
      if (white) {
        if (y < top[x]) top[x] = y;
        bot[x] = y;
        gap = 0;
      } else if (bot[x] >= 0) {
        gap++;
        if (gap > 9) break;
      }
    }
  }
  return { top, bot };
}
const frillEdges = frillEdgesByColumn();

// headdress trimmed to the master's frill silhouette so sheet3 whites never
// spill below the master's frill edge into the hair mass
const maidHeaddress = (() => {
  const base = copyRegion(sheet3, (x, y, r, g, b) =>
    y <= 345 && x >= 205 && x <= 660 && isWhite(r, g, b) && ahoge.data[(y * W + x) * 4 + 3] === 0);
  const masterFrillBot = frillEdges.bot;
  for (let y = 0; y <= 345; y++) {
    for (let x = 205; x <= 660; x++) {
      if (masterFrillBot[x] >= 0 && y > masterFrillBot[x] + 4) base.data[(y * W + x) * 4 + 3] = 0;
      if (frillEdges.top[x] >= 9999 || y < frillEdges.top[x] - 3) base.data[(y * W + x) * 4 + 3] = 0;
    }
  }
  // fill frill interior holes (sheet3's shadowed frill pixels fail isWhite)
  // with the master's own frill colors inside the master's frill span
  const masterFrillTop = frillEdges.top;
  for (let y = 60; y <= 345; y++) {
    for (let x = 205; x <= 660; x++) {
      if (masterFrillTop[x] >= 9999 || y < masterFrillTop[x] - 2 || y > masterFrillBot[x] + 2) continue;
      const i = (y * W + x) * 4;
      if (base.data[i + 3] >= 200) continue;
      if (master.data[i + 3] <= 120) continue;
      const r = master.data[i], g = master.data[i + 1], b = master.data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 145 && sat < 75 && b >= r - 12) {
        base.data[i] = r; base.data[i + 1] = g; base.data[i + 2] = b; base.data[i + 3] = 255;
      }
    }
  }
  return base;
})();

const bowHeadR = copyRegion(sheet3, (x, y, r, g, b) =>
  x >= 225 && x <= 345 && y >= 195 && y <= 345 && isNavy(r, g, b));
const bowHeadL = copyRegion(sheet3, (x, y, r, g, b) =>
  x >= 520 && x <= 645 && y >= 195 && y <= 345 && isNavy(r, g, b));

const headFinR = copyRegion(sheet3, (x, y, r, g, b) =>
  x >= 105 && x <= 315 && y >= 320 && y <= 500 && (isHairBlue(r, g, b) || isWhite(r, g, b)));
const headFinL = copyRegion(sheet3, (x, y, r, g, b) =>
  x >= 550 && x <= 760 && y >= 320 && y <= 500 && (isHairBlue(r, g, b) || isWhite(r, g, b)));

const hairBangs = (() => {
  const base = copyRegion(sheet3, (x, y, r, g, b) => {
    if (!isHairBlue(r, g, b)) return false;
    if (ahoge.data[(y * W + x) * 4 + 3] > 0) return false;
    if (headFinR.data[(y * W + x) * 4 + 3] > 0 || headFinL.data[(y * W + x) * 4 + 3] > 0) return false;
    return x >= 285 && x <= 580 && y >= 95 && y <= 445;
  });
  // fill the crown gap between headdress and bangs with the master's own crown
  // hair; use a loose hair test so dark navy strands and blue-tinted highlights
  // between sheet3's strands are covered too (strict isHairBlue left holes
  // through which skin/white showed as crown patches)
  const isHairish = (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return b - r > 16 && b > 60 && lum < 205 && !isWhite(r, g, b);
  };
  const frillBot = frillEdges.bot;
  const crown = copyRegion(master, (x, y, r, g, b) =>
    isHairish(r, g, b) && x >= 252 && x <= 612 && y >= 80 && y <= 345 &&
    (frillBot[x] < 0 || y > frillBot[x] - 6));
  mergeInto(base, crown);
  // de-fringe + gap fill from the master itself: any crown-band pixel that is
  // transparent or semi-transparent chroma fringe takes the master's color
  // where the master has hair there (not skin, not frill white), so the crown
  // matches the master's solid hair mass with no interpolated banding
  for (let y = 85; y <= 345; y++) {
    for (let x = 252; x <= 612; x++) {
      const i = (y * W + x) * 4;
      if (base.data[i + 3] >= 200) continue;
      if (master.data[i + 3] <= 120) continue;
      if (frillBot[x] >= 0 && y <= frillBot[x] - 6) continue;
      const r = master.data[i], g = master.data[i + 1], b = master.data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (isWhite(r, g, b) || isSkin(r, g, b)) continue;
      if (b - r > 8 && lum < 218) {
        base.data[i] = r; base.data[i + 1] = g; base.data[i + 2] = b; base.data[i + 3] = 255;
      }
    }
  }
  return base;
})();

const hairSideR = copyRegion(sheet3, (x, y, r, g, b) => {
  if (!isHairBlue(r, g, b)) return false;
  if (ahoge.data[(y * W + x) * 4 + 3] > 0) return false;
  if (headFinR.data[(y * W + x) * 4 + 3] > 0) return false;
  if (hairBangs.data[(y * W + x) * 4 + 3] > 0) return false;
  return x < MID_X && y >= 200;
});
// Fix round 2: sheet3's left side lock extracted to only 94x171 (most of it
// was claimed by the bangs box) vs the right side's 182x438, so the hair
// swung asymmetrically and left a gap on the left. Mirror the complete right
// lock around the face axis — the vertical blue gradient is preserved by a
// horizontal flip, and both sides now have identical coverage.
const hairSideL = mirrorX(hairSideR, AXIS);

// ---------- face features (symmetrized around AXIS) ----------

const eyeRawR = splitEye(master, eyeRBox);
const eyeRawL = splitEye(master, eyeLBox);
const eyeD = Math.round((Math.abs(eyeRawR.center[0] - AXIS) + Math.abs(eyeRawL.center[0] - AXIS)) / 2);
const eyeY = Math.round((eyeRawR.center[1] + eyeRawL.center[1]) / 2);
const eyeRCenter = [AXIS - eyeD, eyeY];
const eyeLCenter = [AXIS + eyeD, eyeY];
console.log(`eyes measured R=${eyeRawR.center.map((v) => v.toFixed(1))} (${eyeRawR.irisCount}px) L=${eyeRawL.center.map((v) => v.toFixed(1))} (${eyeRawL.irisCount}px) -> d=${eyeD} eyeY=${eyeY}`);

// Canonical eye = the one with more iris pixels (cleaner, less hair-covered);
// place it symmetrically and mirror it for the other side so both eyes share
// one shape at equal height, equidistant from the axis.
const canonIsL = eyeRawL.irisCount >= eyeRawR.irisCount;
const canonRaw = canonIsL ? eyeRawL : eyeRawR;
const canonTarget = canonIsL ? eyeLCenter : eyeRCenter;
const canonDx = Math.round(canonTarget[0] - canonRaw.center[0]);
const canonDy = Math.round(canonTarget[1] - canonRaw.center[1]);
console.log(`canonical eye=${canonIsL ? 'L' : 'R'} shift=(${canonDx}, ${canonDy})`);
const EYE_KEYS = ['sclera', 'iris', 'glow', 'hlMain', 'hlSub', 'lashesUpper', 'lashesLower', 'crease'];
const canonEye = {};
for (const k of EYE_KEYS) canonEye[k] = shiftPng(canonRaw[k], canonDx, canonDy);
const mirrorEye = {};
for (const k of EYE_KEYS) mirrorEye[k] = mirrorX(canonEye[k], AXIS);
const eyeL = canonIsL ? canonEye : mirrorEye;
const eyeR = canonIsL ? mirrorEye : canonEye;

// Re-align expression sheets by eye landmarks (skin-centroid alignment left
// them off-axis): happy sheet by iris midpoint, pout sheet by closed-line
// midpoint, both onto (AXIS, eyeY).
{
  const cR = centroidOf(exprHappy, isIrisBlue, eyeRBox);
  const cL = centroidOf(exprHappy, isIrisBlue, eyeLBox);
  if (cR && cL) {
    const dx = Math.round(AXIS - (cR[0] + cL[0]) / 2);
    const dy = Math.round(eyeY - (cR[1] + cL[1]) / 2);
    console.log(`align exprHappy by eyes: shift (${dx}, ${dy})`);
    exprHappy = shiftPng(exprHappy, dx, dy);
  }
  const darkLine = (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum < 150 && b - r < 55 && !isHairBlue(r, g, b);
  };
  const pR = centroidOf(exprPout, darkLine, { x0: 250, y0: 330, x1: 400, y1: 400 });
  const pL = centroidOf(exprPout, darkLine, { x0: 455, y0: 330, x1: 595, y1: 400 });
  if (pR && pL) {
    const dx = Math.round(AXIS - (pR[0] + pL[0]) / 2);
    const dy = Math.round(eyeY + 8 - (pR[1] + pL[1]) / 2);
    console.log(`align exprPout by closed lines: shift (${dx}, ${dy})`);
    exprPout = shiftPng(exprPout, dx, dy);
  }
}
const canonBox = canonIsL ? eyeLBox : eyeRBox;
const starryCanon = extractStarry(exprHappy, canonBox, canonTarget);
const closedCanon = extractClosedEye(exprPout, {
  x0: canonBox.x0 + 10, y0: 325, x1: canonBox.x1 - 10, y1: 405,
});
const starryL = canonIsL ? starryCanon : mirrorX(starryCanon, AXIS);
const starryR = canonIsL ? mirrorX(starryCanon, AXIS) : starryCanon;
const closedL = canonIsL ? closedCanon : mirrorX(closedCanon, AXIS);
const closedR = canonIsL ? mirrorX(closedCanon, AXIS) : closedCanon;

const browRawR = copyRegion(master, (x, y, r, g, b) => {
  if (x < 255 || x > 395 || y < 288 || y > 330) return false;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum < 165 && b - r < 60 && !isHairBlue(r, g, b);
});
const browRawL = copyRegion(master, (x, y, r, g, b) => {
  if (x < 460 || x > 585 || y < 288 || y > 330) return false;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum < 165 && b - r < 60 && !isHairBlue(r, g, b);
});
const browBbR = alphaBBox(browRawR);
const browBbL = alphaBBox(browRawL);
const browCR = [browBbR.x + browBbR.w / 2, browBbR.y + browBbR.h / 2];
const browCL = [browBbL.x + browBbL.w / 2, browBbL.y + browBbL.h / 2];
const browD = Math.round((Math.abs(browCR[0] - AXIS) + Math.abs(browCL[0] - AXIS)) / 2);
const browY = Math.round((browCR[1] + browCL[1]) / 2);
const browCanonIsL = browBbL.w >= browBbR.w;
const browCanon = shiftPng(
  browCanonIsL ? browRawL : browRawR,
  Math.round((browCanonIsL ? AXIS + browD : AXIS - browD) - (browCanonIsL ? browCL[0] : browCR[0])),
  Math.round(browY - (browCanonIsL ? browCL[1] : browCR[1]))
);
const browL = browCanonIsL ? browCanon : mirrorX(browCanon, AXIS);
const browR = browCanonIsL ? mirrorX(browCanon, AXIS) : browCanon;
const browPivotL = [AXIS + browD, browY];
const browPivotR = [AXIS - browD, browY];
console.log(`brows measured R=${browCR.map((v) => v.toFixed(1))} L=${browCL.map((v) => v.toFixed(1))} -> d=${browD} browY=${browY} canon=${browCanonIsL ? 'L' : 'R'}`);

const nose = (() => {
  const raw = extractNose(master);
  const bb = alphaBBox(raw);
  const dx = Math.round(AXIS - (bb.x + bb.w / 2));
  console.log(`nose recenter dx=${dx}`);
  return shiftPng(raw, dx, 0);
})();
const mouthClosedRaw = (() => {
  const raw = copyRegion(master, (x, y, r, g, b) => {
    if (x < 396 || x > 470 || y < 403 || y > 436) return false;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return r - b > 9 && lum < 208 && g < 185;
  });
  // strengthen: deepen toward lip rose and boost alpha so the closed smile
  // reads at studio zoom, then dilate 1px at reduced alpha for line weight
  const rose = [170, 76, 90];
  const out = createEmpty(W, H);
  for (let y = 400; y <= 440; y++) {
    for (let x = 392; x <= 474; x++) {
      const i = (y * W + x) * 4;
      if (raw.data[i + 3] === 0) continue;
      for (let k = 0; k < 3; k++) out.data[i + k] = Math.round(raw.data[i + k] * 0.45 + rose[k] * 0.55);
      out.data[i + 3] = Math.min(255, Math.round(raw.data[i + 3] * 1.5 + 45));
    }
  }
  const dil = createEmpty(W, H);
  out.data.copy(dil.data);
  for (let y = 400; y <= 440; y++) {
    for (let x = 392; x <= 474; x++) {
      const i = (y * W + x) * 4;
      if (out.data[i + 3] === 0) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        const ni = (ny * W + nx) * 4;
        if (dil.data[ni + 3] === 0) {
          dil.data[ni] = out.data[i]; dil.data[ni + 1] = out.data[i + 1]; dil.data[ni + 2] = out.data[i + 2];
          dil.data[ni + 3] = Math.round(out.data[i + 3] * 0.5);
        }
      }
    }
  }
  return dil;
})();
// Fix round 2: the master's mouth sits ~23px right of the face axis. Recenter
// every mouth part on AXIS (open-mouth parts move together by the cavity's
// offset so teeth/tongue stay registered inside the cavity).
const mouthClosedC = alphaCentroid(mouthClosedRaw, { x0: 380, y0: 390, x1: 490, y1: 450 });
const mouthY = Math.round(mouthClosedC[1]);
const mouthCenter = [AXIS, mouthY];
const mouthClosed = shiftPng(mouthClosedRaw, Math.round(AXIS - mouthClosedC[0]), 0);
console.log(`mouth closed centroid=${mouthClosedC.map((v) => v.toFixed(1))} -> mouthCenter=${mouthCenter}`);
const openMouthRaw = splitOpenMouth(exprHappy);
const cavityBb = alphaBBox(openMouthRaw.cavity);
const omDx = Math.round(AXIS - (cavityBb.x + cavityBb.w / 2));
const omDy = Math.round(mouthY + 5 - (cavityBb.y + cavityBb.h / 2));
console.log(`open mouth recenter shift=(${omDx}, ${omDy}) cavity=${JSON.stringify(cavityBb)}`);
const openMouth = {
  cavity: shiftPng(openMouthRaw.cavity, omDx, omDy),
  teeth: shiftPng(openMouthRaw.teeth, omDx, omDy),
  tongue: shiftPng(openMouthRaw.tongue, omDx, omDy),
  lipOpen: featherAlphaEdges(shiftPng(openMouthRaw.lipOpen, omDx, omDy)),
};
const mouthPoutRaw = copyRegion(exprPout, (x, y, r, g, b) => {
  if (x < 390 || x > 480 || y < 390 || y > 460) return false;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return r - b > 15 && lum < 225 && g < 190;
});
const poutBb = alphaBBox(mouthPoutRaw);
const mouthPout = featherAlphaEdges(shiftPng(
  mouthPoutRaw,
  Math.round(AXIS - (poutBb.x + poutBb.w / 2)),
  Math.round(mouthY + 3 - (poutBb.y + poutBb.h / 2))
));
console.log(`pout recenter from bbox=${JSON.stringify(poutBb)}`);

// ---------- write pack ----------

const writer = createAtomicPackWriter(TARGET_DIR, 'muse', W, H);
const reg = (o) => writer.registerPart(o);
const noSanity = { includeInSanity: false };

reg({ id: 'whale_tail', name: 'Whale Tail', nameZh: '鲸鱼尾巴', group: 'accessory', png: whaleTail, pivotPx: [640, 800], meshCols: 16, meshRows: 14 });
// Fix round 2: back_hair pivot dropped to headPivot height (was 150px above
// it, which swung the back hair open on roll/yaw and exposed background gaps)
reg({ id: 'back_hair', name: 'Back Hair', nameZh: '波浪背发', group: 'hair', png: backHair, pivotPx: [AXIS, headPivot[1]], meshCols: 18, meshRows: 16 });
reg({ id: 'arm_R', name: 'Right Arm & Sleeve', nameZh: '右手臂与泡泡袖', group: 'body', png: armR, pivotPx: [325, 515], meshCols: 10, meshRows: 14 });
reg({ id: 'arm_L', name: 'Left Arm & Sleeve', nameZh: '左手臂与泡泡袖', group: 'body', png: armL, pivotPx: [540, 515], meshCols: 10, meshRows: 14 });
reg({ id: 'body_inner', name: 'Body, Neck & Legs', nameZh: '躯干、延伸颈与腿部', group: 'body', png: bodyInner, pivotPx: [432, 640], meshCols: 16, meshRows: 36 });
reg({ id: 'neck_shadow', name: 'Neck Shadow', nameZh: '颈部动态阴影', group: 'body', png: neckShadow, pivotPx: [AXIS, 476], meshCols: 10, meshRows: 5, clipBy: 'body_inner' });
reg({ id: 'skirt_pleated', name: 'Pleated Skirt', nameZh: '女仆裙摆', group: 'body', png: skirtPleated, pivotPx: [432, 665], meshCols: 16, meshRows: 14 });
reg({ id: 'waist_bow_back_R', name: 'Right Waist Frill', nameZh: '右腰侧围裙褶边', group: 'body', png: waistBowR, pivotPx: [300, 675], meshCols: 6, meshRows: 6 });
reg({ id: 'waist_bow_back_L', name: 'Left Waist Frill', nameZh: '左腰侧围裙褶边', group: 'body', png: waistBowL, pivotPx: [565, 675], meshCols: 6, meshRows: 6 });
reg({ id: 'apron_main', name: 'Apron', nameZh: '白色围裙', group: 'body', png: apronMain, pivotPx: [432, 665], meshCols: 14, meshRows: 14 });
reg({ id: 'bodice_chest', name: 'Bodice & Chest Bow', nameZh: '上身与胸前蝴蝶结', group: 'body', png: bodiceChest, pivotPx: [432, 525], meshCols: 14, meshRows: 12 });
reg({ id: 'face_base', name: 'Earless Face', nameZh: '无耳脸部底模', group: 'head', png: faceBase, pivotPx: [AXIS, 378], meshCols: 16, meshRows: 18 });
reg({ id: 'nose', name: 'Nose', nameZh: '鼻尖', group: 'face', png: nose, pivotPx: [AXIS, 398], meshCols: 2, meshRows: 2 });

function regEye(side, eye, starry, closed, center) {
  const c = center;
  // Fix round 2: denser eye meshes (sclera 12x6, iris 10x10, lashes 12x5) so
  // close-ups stop showing rectangular facet steps on 150px-wide chibi eyes
  reg({ id: `eye_${side}_sclera`, name: `${side} Sclera`, nameZh: `${side === 'R' ? '右' : '左'}眼眼白（蒙版）`, group: 'face', png: eye.sclera, pivotPx: c, meshCols: 12, meshRows: 6 });
  reg({ id: `eye_${side}_iris`, name: `${side} Iris`, nameZh: `${side === 'R' ? '右' : '左'}眼虹膜（鳞光）`, group: 'face', png: eye.iris, pivotPx: c, meshCols: 10, meshRows: 10, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_iris_glow`, name: `${side} Iris Glow`, nameZh: `${side === 'R' ? '右' : '左'}眼虹膜辉光`, group: 'face', png: eye.glow, pivotPx: [c[0], c[1] + 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_highlight_sub`, name: `${side} Sub Highlight`, nameZh: `${side === 'R' ? '右' : '左'}眼次高光`, group: 'face', png: eye.hlSub, pivotPx: [c[0] + (side === 'R' ? 4 : -4), c[1] + 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_highlight_main`, name: `${side} Main Highlight`, nameZh: `${side === 'R' ? '右' : '左'}眼主高光`, group: 'face', png: eye.hlMain, pivotPx: [c[0] - (side === 'R' ? 4 : -4), c[1] - 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_starry`, name: `${side} Starry`, nameZh: `${side === 'R' ? '右' : '左'}眼星芒`, group: 'face', png: starry, pivotPx: c, meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera`, ...noSanity });
  reg({ id: `eye_${side}_lashes_lower`, name: `${side} Lower Lashes`, nameZh: `${side === 'R' ? '右' : '左'}眼下睫毛`, group: 'face', png: eye.lashesLower, pivotPx: [c[0], c[1] + 10], meshCols: 10, meshRows: 3 });
  reg({ id: `eye_${side}_lashes_upper`, name: `${side} Upper Lashes`, nameZh: `${side === 'R' ? '右' : '左'}眼上睫毛`, group: 'face', png: eye.lashesUpper, pivotPx: [c[0], c[1] - 8], meshCols: 12, meshRows: 5 });
  reg({ id: `eye_${side}_crease`, name: `${side} Crease`, nameZh: `${side === 'R' ? '右' : '左'}眼双眼皮褶皱`, group: 'face', png: eye.crease, pivotPx: [c[0], c[1] - 14], meshCols: 10, meshRows: 3 });
  reg({ id: `eye_${side}_closed`, name: `${side} Closed Eye`, nameZh: `${side === 'R' ? '右' : '左'}眼微笑闭眼`, group: 'face', png: closed, pivotPx: c, meshCols: 10, meshRows: 5, ...noSanity });
}
regEye('R', eyeR, starryR, closedR, eyeRCenter);
regEye('L', eyeL, starryL, closedL, eyeLCenter);

reg({ id: 'brow_R', name: 'Right Brow', nameZh: '右眉毛', group: 'face', png: browR, pivotPx: browPivotR, meshCols: 8, meshRows: 3 });
reg({ id: 'brow_L', name: 'Left Brow', nameZh: '左眉毛', group: 'face', png: browL, pivotPx: browPivotL, meshCols: 8, meshRows: 3 });
reg({ id: 'mouth_cavity', name: 'Mouth Cavity', nameZh: '口腔内壁（蒙版）', group: 'face', png: openMouth.cavity, pivotPx: [AXIS, mouthY + 5], meshCols: 8, meshRows: 8, ...noSanity });
reg({ id: 'mouth_tongue', name: 'Tongue', nameZh: '舌头', group: 'face', png: openMouth.tongue, pivotPx: [AXIS, mouthY + 15], meshCols: 6, meshRows: 6, clipBy: 'mouth_cavity', ...noSanity });
reg({ id: 'mouth_teeth', name: 'Teeth', nameZh: '上排牙齿', group: 'face', png: openMouth.teeth, pivotPx: [AXIS, mouthY - 3], meshCols: 6, meshRows: 3, clipBy: 'mouth_cavity', ...noSanity });
reg({ id: 'mouth_lip_open', name: 'Open Lips', nameZh: '张口唇线', group: 'face', png: openMouth.lipOpen, pivotPx: [AXIS, mouthY + 5], meshCols: 8, meshRows: 6, ...noSanity });
reg({ id: 'mouth_pout', name: 'Pout', nameZh: '嘟嘴圆唇', group: 'face', png: mouthPout, pivotPx: [AXIS, mouthY + 3], meshCols: 8, meshRows: 6, ...noSanity });
reg({ id: 'mouth_closed', name: 'Closed Mouth', nameZh: '闭口微笑唇线', group: 'face', png: mouthClosed, pivotPx: mouthCenter, meshCols: 6, meshRows: 2 });

reg({ id: 'head_fin_R', name: 'Right Whale Fin Ear', nameZh: '右鲸鱼鳍耳', group: 'accessory', png: headFinR, pivotPx: [300, 398], meshCols: 8, meshRows: 6 });
reg({ id: 'head_fin_L', name: 'Left Whale Fin Ear', nameZh: '左鲸鱼鳍耳', group: 'accessory', png: headFinL, pivotPx: [2 * AXIS - 300, 398], meshCols: 8, meshRows: 6 });
reg({ id: 'maid_headdress', name: 'Maid Headdress', nameZh: '女仆头饰', group: 'accessory', png: maidHeaddress, pivotPx: [432, 205], meshCols: 10, meshRows: 6 });
reg({ id: 'ahoge', name: 'Ahoge', nameZh: '呆毛', group: 'hair', png: ahoge, pivotPx: [432, 140], meshCols: 6, meshRows: 8 });
reg({ id: 'hair_side_R', name: 'Right Side Hair', nameZh: '右侧发', group: 'hair', png: hairSideR, pivotPx: [305, 365], meshCols: 12, meshRows: 20 });
reg({ id: 'hair_side_L', name: 'Left Side Hair', nameZh: '左侧发', group: 'hair', png: hairSideL, pivotPx: [2 * AXIS - 305, 365], meshCols: 12, meshRows: 20 });
reg({ id: 'hair_bangs', name: 'Bangs', nameZh: '刘海与发冠', group: 'hair', png: hairBangs, pivotPx: [AXIS, 235], meshCols: 16, meshRows: 12 });
reg({ id: 'bow_head_L', name: 'Left Headdress Bow', nameZh: '左头饰蝴蝶结', group: 'accessory', png: bowHeadL, pivotPx: [582, 268], meshCols: 6, meshRows: 6 });
reg({ id: 'bow_head_R', name: 'Right Headdress Bow', nameZh: '右头饰蝴蝶结', group: 'accessory', png: bowHeadR, pivotPx: [283, 268], meshCols: 6, meshRows: 6 });

// avatar: head + upper body crop of master
{
  const av = new PNG({ width: 490, height: 500 });
  for (let y = 0; y < 500; y++) {
    for (let x = 0; x < 490; x++) {
      const si = ((60 + y) * W + (190 + x)) * 4;
      const di = (y * 490 + x) * 4;
      av.data[di] = master.data[si]; av.data[di + 1] = master.data[si + 1];
      av.data[di + 2] = master.data[si + 2]; av.data[di + 3] = master.data[si + 3];
    }
  }
  writer.writeAvatar(av);
}

// Fix round 2: renderer deform amplitudes were tuned for a 172px-wide face
// (upstream dafeiyu); emit a rig-derived scale so pixel displacements stay
// proportional on Muse's 304px chibi face.
const faceBbFinal = alphaBBox(faceBase);
const deformScale = Math.round((faceBbFinal.w / 172) * 1000) / 1000;
console.log(`deformScale=${deformScale} (face width ${faceBbFinal.w})`);

const rig = writer.commit(
  {
    modelName: 'muse-whale-maid-nb3',
    version: '1.1.0',
    deformScale,
    headPivot,
    neckPivot,
    eyeLCenter,
    eyeRCenter,
    mouthCenter,
  },
  path.join(SRC_DIR, 'composite-check.png')
);
console.log(`Wrote ${rig.parts.length} parts to ${TARGET_DIR}`);
console.log('Composite sanity:', path.join(SRC_DIR, 'composite-check.png'));

// Numeric symmetry verification (fix round 2 acceptance check)
{
  const part = (id) => rig.parts.find((p) => p.id === id);
  const cOf = (p) => [p.bounds.x + p.bounds.w / 2, p.bounds.y + p.bounds.h / 2];
  const irisR = alphaCentroid(eyeR.iris, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  const irisL = alphaCentroid(eyeL.iris, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  const mouthC = alphaCentroid(mouthClosed, { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  const checks = [
    ['eye iris |dx| symmetry (px)', Math.abs(Math.abs(irisL[0] - AXIS) - Math.abs(irisR[0] - AXIS))],
    ['eye iris y diff (px)', Math.abs(irisL[1] - irisR[1])],
    ['eye iris midpoint off-axis (px)', Math.abs((irisL[0] + irisR[0]) / 2 - AXIS)],
    ['mouth center off-axis (px)', Math.abs(mouthC[0] - AXIS)],
    ['face_base center off-axis (px)', Math.abs(cOf(part('face_base'))[0] - AXIS)],
    ['hair_side width diff (px)', Math.abs(part('hair_side_L').bounds.w - part('hair_side_R').bounds.w)],
    ['hair_side height diff (px)', Math.abs(part('hair_side_L').bounds.h - part('hair_side_R').bounds.h)],
    ['back_hair pivot y vs headPivot (px)', Math.abs(part('back_hair').pivot[1] - headPivot[1])],
    ['neck_shadow width (px)', part('neck_shadow').bounds.w],
    ['face_base bottom y', part('face_base').bounds.y + part('face_base').bounds.h],
  ];
  console.log('--- symmetry checks ---');
  for (const [name, v] of checks) console.log(`${name}: ${v.toFixed(2)}`);
}
