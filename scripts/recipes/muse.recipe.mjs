import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, ImageData, Path2D } from '@napi-rs/canvas';
import { PNG } from 'pngjs';
import {
  assertSourcesExist, chromaKeyGreen, createAtomicPackWriter, loadRequiredPng,
} from '../rigkit/index.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC_DIR = process.env.MUSE_SRC_DIR || path.join(REPO_ROOT, 'assets-src', 'muse');
const TARGET_DIR = path.join(REPO_ROOT, 'public', 'characters', 'muse');
const W = 864, H = 1152;
// All source sheets share the same landmarks. The canvas includes space for the
// tail on the right, so neither the face nor the dress is centred on W/2.
const AXIS = 405;
const headPivot = [AXIS, 426], neckPivot = [AXIS, 481];
// Preserve the 1.3 lid paths at full size. Move the gaze a pixel farther
// in than the sockets to keep both pupils focused in the frontal pose.
const socketShift = 4;
const eyeRCenter = [342 + socketShift + 1, 347], eyeLCenter = [2 * AXIS - eyeRCenter[0], eyeRCenter[1]];
const browPivotR = [339, 292], browPivotL = [471, 292];
const mouthY = 396, mouthCenter = [AXIS, mouthY];
const sheets = [
  'master_front.png', 'sheet1_clean_body.png', 'sheet2_back_hair_tail.png',
  'sheet3_front_hair_fins.png', 'expr_happy_open.png',
];
assertSourcesExist(SRC_DIR, [...sheets, 'hand-open.png']);
const [master, base, rear, front, happy] = sheets.map(name => {
  const source = loadRequiredPng(SRC_DIR, name, W, H);
  const { data } = chromaKeyGreen(source);
  softenMatte(source.data, data);
  const sheet = createCanvas(W, H);
  sheet.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0);
  return sheet;
});

// On the thin curls a single pixel can be half blue and half green.
// Estimate the foreground from nearby opaque paint, then solve for alpha
// relative to the green matte. Never sample a previously corrected edge.
function softenMatte(source, data) {
  const original = Buffer.from(data);
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const i = (y * W + x) * 4;
      if (source[i + 1] < 65 || (source[i] < 6 && source[i + 2] < 6)) continue;
      let count = 0, red = 0, green = 0, blue = 0, border = false;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const j = i + (dy * W + dx) * 4;
          if (original[j + 3] < 240) border = true;
          else if (source[j + 1] <= Math.max(source[j], source[j + 2]) + 2) {
            red += source[j]; green += source[j + 1]; blue += source[j + 2];
            count++;
          }
        }
      }
      if (!border || !count) continue;
      red /= count; green /= count; blue /= count;
      const spill = source[i + 1] - Math.max(source[i], source[i + 2]);
      const paint = green - Math.max(red, blue);
      const alpha = Math.min(1, Math.max(0, (255 - spill) / (255 - paint)));
      const blend = Math.min(1, (1 - alpha) * 4);
      for (const [k, color] of [red, green, blue].entries()) {
        data[i + k] = Math.round(source[i + k] * (1 - blend) + color * blend);
      }
      data[i + 3] = Math.round(255 * Math.max(0, (alpha - 0.12) / 0.88));
    }
  }
  // Smooth only silhouette coverage, retaining fine interior shading.
  const keyed = Buffer.from(data);
  const neighbours = [-W, -1, 1, W].map(offset => offset * 4);
  for (let i = 4 * W; i < data.length - 4 * W; i += 4) {
    if (i % (4 * W) === 0 || (i + 4) % (4 * W) === 0) continue;
    const a = keyed[i + 3];
    let weight = a * 6;
    for (const offset of neighbours) weight += keyed[i + offset + 3];
    if (!weight || weight === 2550) continue;
    for (let k = 0; k < 3; k++) {
      let sum = keyed[i + k] * a * 6;
      for (const offset of neighbours) sum += keyed[i + offset + k] * keyed[i + offset + 3];
      data[i + k] = Math.round(sum / weight);
    }
    data[i + 1] = Math.min(data[i + 1], Math.round(data[i] * 0.35 + data[i + 2] * 0.65));
    data[i + 3] = Math.round(weight / 10);
  }
}

// Work in sheet coordinates, rasterising curved cut lines with antialiasing.
// Store a fresh RGBA buffer for each part, including its occluded margins.
const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d');
function layer(draw, mirror = false) {
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (mirror) {
    ctx.translate(AXIS * 2, 0);
    ctx.scale(-1, 1);
  }
  draw();
  ctx.restore();
  return { width: W, height: H, data: ctx.getImageData(0, 0, W, H).data };
}

function cut(sheet, contour, dx = 0, dy = 0) {
  ctx.save();
  ctx.clip(new Path2D(contour));
  ctx.drawImage(sheet, dx, dy);
  ctx.restore();
}
function fill(d, color) {
  ctx.fillStyle = color;
  ctx.fill(new Path2D(d));
}
function line(d, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D(d));
}
function oval(x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}
function ramp(gradient, colors) {
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}
function vertical(y0, y1, ...colors) {
  return ramp(ctx.createLinearGradient(0, y0, 0, y1), colors);
}
function glow(x, y, rx, ry, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  oval(0, 0, 1, 1, ramp(ctx.createRadialGradient(0, 0, 0, 0, 0, 1), [color, color.slice(0, 7) + '00']));
  ctx.restore();
}

// Keep the curls above the cuffs and leave room for the fluke to move.
const backHair = layer(() => {
  // Retain the full crown behind the ears when the ringlets swing away.
  // Fade into the shorter curls well inside their silhouette.
  const crown = createCanvas(W, H);
  const brush = crown.getContext('2d');
  brush.drawImage(rear, 0, 0, 600, 470, 13, 0, 600, 470);
  brush.globalCompositeOperation = 'destination-in';
  brush.fillStyle = ramp(brush.createLinearGradient(0, 328, 0, 411), ['#fff', '#ffffff00']);
  brush.fillRect(0, 0, W, H);
  ctx.drawImage(crown, 0, 0);
  ctx.translate(AXIS, 118);
  ctx.scale(0.79, 0.84);
  ctx.translate(-AXIS, -118);
  cut(rear, `M40 0 H600 L605 400 L685 500 L688 534
 C694 556 681 574 700 593 Q695 599 683 597 C718 607 740 670 711 700
 Q729 703 736 718 C745 751 688 791 654 734 Q599 733 581 744
 C544 754 530 786 560 803 Q585 816 589 789 Q593 764 566 777
 C608 735 616 822 565 824 Q535 825 510 781 Q482 804 452 780
 Q415 800 396 785 L390 830 H40Z`);
});
const tailPivot = [449, 784];
const whaleTail = layer(() => {
  // The broad base emerges below the hem beside the leg. The light belly,
  // highlights and spots bend with the same mesh all the way to the fluke.
  const arc = 'M396 715 C505 858 716 914 738 664 L765 663 C830 842 712 973 557 950 C471 938 395 848 396 715Z';
  ctx.save();
  ctx.clip(new Path2D(arc));
  fill(arc, ramp(ctx.createRadialGradient(572, 741, 84, 572, 741, 219),
    ['#111e45','#1d3772','#284f94','#417dba','#87bfe2','#486d9e']));
  fill('M416 813 C559 1018 790 903 778 696 L852 710 V980 H416Z',
    vertical(751, 960, '#92b9d43b','#b3d8f7d9','#d6e8ff','#9bafd0'));
  line('M506 900 C590 953 739 925 774 784', '#d4faff70', 2);
  glow(464, 818, 144, 135, '#0b163ee8');
  for (let i = 0; i < 67; i++) {
    const a = (i * 0.647) % 1.69, r = 142 + (i * i * 11 + i * 7) % 47;
    const x = 572 + Math.sin(a) * r, y = 741 + Math.cos(a) * r;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-a);
    oval(0, 0, i % 4 + 1, i % 3 + 0.6, i % 5 ? '#c4ecff77' : '#ecffffa3');
    ctx.restore();
  }
  ctx.restore();
  line(arc, '#264575', 1.35);
  // Preserve the original brushed fluke and feather its neck into the bend.
  const texture = createCanvas(W, H);
  const brush = texture.getContext('2d');
  brush.drawImage(rear, 0, 0);
  brush.globalCompositeOperation = 'destination-in';
  brush.fillStyle = ramp(brush.createLinearGradient(0, 473, 0, 544), ['#fff','#ffffff00']);
  brush.fillRect(0, 0, W, H);
  ctx.save();
  ctx.clip(new Path2D(arc + ' M590 480 H864 V677 H590Z'));
  ctx.translate(752, 670);
  ctx.rotate(-0.07);
  ctx.scale(0.73, 0.75);
  ctx.translate(-711, -472);
  ctx.clip(new Path2D('M601 260 H858 Q861 322 858 378 Q848 438 801 466 L765 544 H685 L688 466 L610 428Z'));
  ctx.drawImage(texture, 0, 0);
  ctx.restore();
});

// The inner layer continues behind both collar and skirt. Keep the master's
// shoe outlines and knee shading, with spare stocking length above the hem.
const bodyInner = layer(() => {
  const neck = 'M373 390 H437 C433 449 428 465 443 477 L493 512 L479 741 H326 L310 515 L367 477 C382 465 377 449 373 390Z';
  fill(neck, vertical(424, 486, '#ad6c6c', '#efb2a1', '#ffe2d1', '#ffebd9', '#e5aa9b'));
  line(neck, '#944d546e', 1.1);
  cut(base, 'M317 830 H493 L484 890 H326Z');
  for (const x of [357, 453]) oval(x, 832, 41, 65, vertical(830, 900, '#956669','#f1c5b3'));
  cut(master, 'M319 852 Q405 866 491 852 L495 1015 L508 1145 H304 L315 1015Z');
});
const neckShadow = layer(() => glow(405, 439, 77, 23, '#74384ca6'));
const skirtPleated = layer(() => {
  const skirt = 'M311 596 Q405 573 499 596 C561 665 568 711 607 760 Q617 795 580 813 Q405 906 230 813 Q193 795 203 760 C242 711 249 665 311 596Z';
  fill(skirt, ramp(ctx.createLinearGradient(210, 670, 606, 670),
    ['#162143','#394878','#152443','#3b4871','#192342']));
  line(skirt, '#0d1734', 1.2);
  // Preserve the pleat shading up to the apron, without the cuffs, hands
  // or blue ringlet that lie in front of the fabric in the master.
  cut(master, `M298 650 C236 734 323 811 405 812 C487 811 574 734 510 650 Q567 713 579 758 L603 767 L603 785
    Q624 792 596 814 Q588 827 571 826 Q556 844 531 844
    Q519 856 500 852 Q485 866 464 859 Q443 874 424 866 Q401 878 377 863
    Q359 869 344 859 Q326 863 314 852 Q289 855 276 846 Q253 842 243 834
    Q221 831 218 819 Q186 808 198 789 L210 768 L230 758 Q255 698 298 650Z`);
  // Continue the skirt pleats behind the removable apron.
  const underApron = 'M308 605 H502 C515 630 559 738 491 765 Q408 855 319 765 C248 738 295 630 308 605Z';
  ctx.clip(new Path2D(underApron));
  fill(underApron, vertical(605, 805, '#141933','#263564','#374473','#192440'));
  for (let x = 306; x < 510; x += 33) {
    const foot = (x - AXIS) * 1.36 + AXIS;
    const crease = 'M' + x + ' 609 Q' + x + ' 729 ' + foot + ' 813';
    line(crease, '#10183144', 11);
    line(crease, '#17214077', 4);
  }
});
const apronMain = layer(() => {
  ctx.clip(new Path2D(`M329 601 Q403 621 481 601 C533 756 468 778 403 779
    Q266 784 329 601Z`));
  ctx.drawImage(master, 0, 0);
  // Sample clean folds opposite the ringlet, feathering along the waist.
  const folds = createCanvas(W, H);
  const fabric = folds.getContext('2d');
  fabric.translate(810, 0);
  fabric.scale(-1, 1);
  fabric.drawImage(master, 0, 0);
  fabric.globalCompositeOperation = 'destination-in';
  fabric.fillStyle = ramp(fabric.createLinearGradient(0, 644, 0, 682), ['#fff','#ffffff00']);
  fabric.fillRect(0, 0, W, H);
  fabric.fillStyle = ramp(fabric.createLinearGradient(420, 0, 406, 0), ['#fff','#ffffff00']);
  fabric.fillRect(0, 0, W, H);
  ctx.drawImage(folds, 0, 0);
});
function frill(mirror) {
  return layer(() => cut(master, `M317 619 Q298 624 301 640 Q284 645 291 660
    Q276 669 286 687 Q275 700 286 718 Q279 746 305 750 Q308 772 332 770
    Q338 795 365 788 Q380 811 407 803 L407 760 Q292 749 329 620Z`), mirror);
}
const waistBowR = frill(false), waistBowL = frill(true);
const bodiceChest = layer(() => {
  // Lower the lace collar, keeping the bottom seam fixed at the apron.
  ctx.translate(0, 618);
  ctx.scale(1, 0.85);
  ctx.translate(0, -618);
  const dress = 'M282 501 Q297 467 371 453 L405 477 L439 453 Q513 467 528 501 L490 605 Q405 635 320 605Z';
  fill(dress, vertical(465, 621, '#101633','#354875','#26325b','#364069','#161d3e'));
  line(dress, '#101630', 1.4);
  for (const mirrored of [false, true]) {
    ctx.save();
    if (mirrored) { ctx.translate(810, 0); ctx.scale(-1, 1); }
    // Replace the strip of lace occluded by the long side curls.
    const lace = `M320 473 Q301 468 297 492 Q281 500 293 517 Q287 533 298 542
      Q291 566 309 572 Q303 589 320 594 Q316 612 345 611 Q310 557 320 473Z`;
    fill(lace, ramp(ctx.createLinearGradient(292, 0, 332, 0), ['#aaa1bc','#ede1e4','#fff4f4','#a29bb5']));
    line(lace, '#726483', 1);
    cut(master, 'M297 480 L315 481 L310 543 Q318 583 344 612 L312 608 Q276 549 297 480Z');
    line('M320 479 Q312 557 345 610', '#494264', 1.2);
    for (const [x, y] of [[298,493], [294,520], [299,546], [308,570], [319,593]]) {
      fill('M' + x + ' ' + y + ' q8 -4 15 2 q-9 -1 -15 -2', '#6e5b8170');
    }
    ctx.restore();
  }
  cut(master, `M365 441 L381 447 Q382 454 397 454 L405 461 L413 454 Q429 454 429 447 L443 441 L450 469 L458 478 L453 501
    L462 531 L466 551 Q468 598 397 605 L387 581 L363 565 L348 548
    L365 510 L371 489Z`);
});
const hand = loadRequiredPng(SRC_DIR, 'hand-open.png', 512, 768);
const handLayer = createCanvas(hand.width, hand.height);
handLayer.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(hand.data), hand.width, hand.height), 0, 0);
function sleeve(mirror) {
  return layer(() => {
    // The wrist extends underneath the cuff, then opens into a relaxed
    // palm. Draw the hand in the sleeve mesh to keep their seam watertight.
    ctx.save();
    ctx.translate(202, 730);
    ctx.rotate(0.39);
    ctx.scale(0.207, 0.16);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(handLayer, -246, -97);
    ctx.restore();
    ctx.translate(0, 729);
    ctx.scale(1, 0.944);
    ctx.translate(0, -729);
    const outline = `M304 480 Q278 469 267 532 Q239 551 244 591
      Q212 615 201 661 Q155 655 172 713 L190 724 Q196 728 208 724
      Q210 737 220 741 L231 742
      Q262 665 309 605 L306 498Z`;
    cut(master, outline);
  }, mirror);
}
const armR = sleeve(false), armL = sleeve(true);

// Facial features can be zoomed well beyond the source sheet. Repaint the
// cropped paths at 3x density for WebGL, retaining model-space rig bounds.
function feature(draw, mirror = false) {
  const png = layer(draw, mirror);
  png.renderTexture = ({ x, y, w, h }) => {
    const scale = 3;
    if (w * scale > W || h * scale > H) throw new Error('Feature exceeds scratch canvas');
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-x, -y);
    if (mirror) {
      ctx.translate(AXIS * 2, 0);
      ctx.scale(-1, 1);
    }
    draw();
    ctx.restore();
    return ctx.getImageData(0, 0, w * scale, h * scale);
  };
  return png;
}

// Apply a light local edit to the original round silhouette. Interpolate
// just one side of the jaw and reflect its control points across the chin.
const faceStrength = 0.30;
const blendLandmark = (base, target) => Math.round(base + (target - base) * faceStrength);
const faceBase = layer(() => {
  const contour = [
    [566, 160], [blendLandmark(555, 525), blendLandmark(356, 340)],
    [blendLandmark(506, 486), blendLandmark(408, 388)],
    [blendLandmark(478, 458), blendLandmark(437, 427)],
    [blendLandmark(427, 430), blendLandmark(445, 455)],
  ];
  const reflected = contour.slice().reverse().map(([x, y]) => [2 * AXIS - x, y]);
  const jaw = `M405 160 C${contour.join(' ')} 405 ${blendLandmark(445, 455)} ${reflected.join(' ')} 405 160Z`;
  ctx.save();
  ctx.clip(new Path2D(jaw));
  fill(jaw, vertical(230, 446, '#f2cec0', '#ffe5d6', '#ffebdf', '#ffefe6', '#fee0d4'));
  ctx.save();
  ctx.translate(405, 314);
  ctx.scale(1.07, 1);
  oval(0, 0, 190, 190, ramp(ctx.createRadialGradient(0, 0, 107, 0, 0, 134),
    ['#b2575300','#c15b5504','#d1665911','#c0615522','#9e494665']));
  ctx.restore();
  const blushOffset = blendLandmark(77, 67);
  for (const x of [AXIS - blushOffset, AXIS + blushOffset]) {
    glow(x, 381, blendLandmark(57, 7), blendLandmark(30, 0), '#fa858149');
    glow(x, 383, blendLandmark(36, 6), blendLandmark(15, 2), '#ff88852b');
    for (let i = -2; i <= 2; i++) {
      const u = x + 4.4 * i;
      line('M' + u + ' ' + (388 - Math.abs(i)) + ' l3 -5', '#d25b551e', 0.85);
    }
    oval(x - 9, 379, 3.1, 1.1, '#fff9f1dd');
    oval(x - 3, 378, 1.2, 0.8, '#fff9f1a0');
  }
  ctx.restore();
  line(jaw, '#975551', 1.05);
});
const nose = feature(() => {
  glow(404, 373, 10, 7, '#eb856855');
  fill('M402 374 Q404 376 407 375 Q403 378 402 374Z', '#c977668c');
  oval(406, 371.5, 1.9, 1.05, '#fff9ed');
});

// The lids mirror across the nose, while reflections on both eyes face
// the same window. Keep the full iris behind the moving sclera stencil.
function makeEye(mirror) {
  const part = draw => feature(() => {
    ctx.translate(socketShift, 0);
    draw();
  }, mirror);
  const [cx, cy] = mirror ? eyeLCenter : eyeRCenter;
  const lens = draw => feature(() => {
    ctx.translate(cx, cy);
    draw();
  });
  const sclera = part(() => {
    fill('M302 344 C310 316 363 310 376 341 C380 352 372 365 362 369 C340 377 310 373 304 357Z',
      vertical(323, 373, '#866379', '#c6acb6', '#f5e4e2', '#fffbf6', '#fff9f5'));
  });
  const iris = lens(() => {
    oval(0, 0, 30, 33, vertical(-31, 31, '#161329','#161631','#23336d','#3076ae','#499fbd'));
    ctx.beginPath();
    ctx.ellipse(0, -0.5, 28, 31, 0, 0, Math.PI * 2);
    ctx.clip();
    fill('M-30 -34 H30 V34 H-30Z', vertical(-26, 30,
      '#100d29', '#18173c', '#233471', '#315ec4', '#42b8ed', '#a6f5fc'));
    glow(-14, 1, 21, 16, '#7d75f07a');
    glow(1, 21, 26, 15, '#79f4ffda');

    // Irregular translucent rays follow the curvature of the lower iris.
    for (let i = 0; i < 31; i++) {
      const t = -0.18 + i * 0.117;
      const u = Math.cos(t), v = Math.sin(t);
      const r = 13 + 4 * Math.sin(i * 1.7);
      const length = 22 + (i * 5) % 9;
      line('M' + r*u + ' ' + r*v + ' L' + length*u + ' ' + length*v,
        i % 3 ? '#9cfbff26' : '#273d9826', 0.45 + (i % 4) * 0.4);
    }
    oval(0, -1, 12.2, 16.7, vertical(-18, 14, '#131336','#182056','#253b87','#437cce'));
    oval(0, -1, 10.2, 13.4, vertical(-14, 10, '#090b27','#101338','#162769'));
    glow(0, 11, 8, 4, '#6193f58c');
    glow(0, -19, 39, 21, '#0b0929d9');
    fill('M-26 -5 Q-9 -17 26 -11 Q13 -17 -4 -16 Q-18 -14 -26 -5Z', '#857ced40');
    line('M-23 10 Q-21 16 -16 18 M18 15 Q22 11 23 6', '#b4eaff88', 1.25);
  });
  const glowLayer = lens(() => {
    glow(2, 21, 18, 8, '#bdfbffad');
    fill('M-14 17 Q-2 24 13 17 Q3 26 -14 17Z', '#cfffffbf');
    for (const [x,y,r] of [[-16,13,1.5],[10,15,1.1],[-8,19,1],[5,18,1.35]]) {
      oval(x, y, r, r, '#ccffffb8');
    }
  });
  const hlMain = lens(() => {
    glow(-11, -10, 12, 10, '#a8d0ff9f');
    oval(-11, -10, 5.9, 5, '#fff');
    oval(-4, -4.5, 1.9, 1.75, '#faffff');
  });
  const hlSub = lens(() => {
    glow(18, 10, 8, 7, '#bbfaffad');
    fill('M18 4 Q18 9 24 10 Q18 11 18 16 Q17 11 12 10 Q17 9 18 4Z', '#edffffdc');
    oval(19, 10, 2.8, 2.2, '#fff7e9');
    oval(14, 14, 1.3, 1.1, '#fff');
    fill('M-28 4 Q-24 0 -19 2 Q-23 5 -28 4Z', '#eefbffdb');
  });
  const starry = lens(() => {
    glow(0, 0, 29, 29, '#d6ccff');
    fill('M0 -30 Q3 -4 24 0 Q3 3 0 29 Q-3 3 -24 0 Q-3 -4 0 -30Z', '#fffde9');
    fill('M19 -23 Q20 -16 26 -15 Q20 -14 19 -7 Q18 -14 12 -15 Q18 -16 19 -23Z', '#ffecd2');
  });
  const lashesUpper = part(() => {
    const ink = ramp(ctx.createLinearGradient(290, 0, 379, 0),
      ['#904946','#3c2032','#21172c','#19182f','#653538']);
    fill(`M306 359 Q301 356 298 345 Q292 343 287 335 Q297 340 303 333
      C322 309 367 306 377 342 C362 313 316 323 305 346 Q302 351 306 359Z`, ink);
    fill(`M301 340 Q293 336 291 330 Q298 336 310 330
      M310 331 Q302 326 301 319 Q306 326 323 324
      M323 323 Q316 319 315 312 Q320 319 335 318Z`, ink);
    fill('M311 330 Q335 311 358 321 Q337 317 311 330Z', '#5661aa80');
    line('M302 334 Q295 330 295 325 M314 325 Q308 322 307 318', '#613243', 1);
    line('M310 331 L313 329 M320 325 L325 323', '#ba8c9c78', 1.2);
  });
  const lashesLower = part(() => {
    fill('M304 356 C311 371 332 378 363 368 Q337 379 315 369 Q306 364 304 356Z', '#ad53538c');
    line('M308 363 Q311 369 318 370 M314 368 L309 369 M319 370 L316 372', '#984b4eac', 1.1);
  });
  const crease = part(() => {
    fill('M315 314 Q353 297 370 321 Q350 302 315 314Z', '#c66f628c');
    line('M340 303 Q354 302 361 307', '#da80634f', 1);
  });
  const closed = part(() => {
    fill(`M293 354 Q299 357 306 351 C327 330 361 333 375 355
      Q341 334 308 361 Q300 362 293 354Z`, vertical(337, 363, '#17172d','#312135','#864348'));
    fill('M313 354 Q302 353 297 344 Q305 349 319 347 M326 344 Q318 344 314 335 Q321 341 334 340', '#362037');
    fill('M317 347 Q337 334 357 343 Q337 339 317 347Z', '#52508f9e');
  });
  const brow = feature(() => fill('M307 301 Q336 281 368 292 Q370 294 367 294.5 Q339 287 307 301Z',
    ramp(ctx.createLinearGradient(307, 0, 370, 0), ['#925d60','#44314b','#383350'])), mirror);
  return { sclera, iris, glow: glowLayer, hlSub, hlMain, lashesLower, lashesUpper, crease, starry, closed, brow };
}
const eyeR = makeEye(false), eyeL = makeEye(true);

const mouthClosed = feature(() => {
  glow(405, 396, 15, 4, '#ed8d862e');
  fill('M389 392 Q405 400 421 392 C417 396 412 399 405 399 C398 399 393 396 389 392Z',
    ramp(ctx.createLinearGradient(389, 0, 421, 0), ['#963f4b','#d66b69','#963f4b']));
  line('M389 392 Q391 394 394 395 M421 392 Q419 394 416 395', '#a7494d', 1.45);
  oval(405, 400, 2.9, 0.72, '#fff9f1');
});
const lip = 'M383 391 C388 386 422 386 427 391 C432 405 419 422 405 422 C391 422 378 405 383 391Z';
const openMouth = {
  cavity: feature(() => fill(lip, vertical(387, 422, '#491721','#943439','#fc968b'))),
  tongue: feature(() => {
    oval(405, 414, 18, 13, '#db6261');
    oval(405, 416, 16, 11, '#fe9695');
    glow(401, 410, 8, 3, '#ffcfbe90');
  }),
  teeth: layer(() => cut(happy, 'M389 387 Q405 385 421 387 Q418 394 405 393 Q392 394 389 387Z', -1, -1)),
  lipOpen: feature(() => line(lip, vertical(387, 422, '#672431','#c2605f'), 1.7)),
};
const mouthPout = feature(() => {
  ctx.translate(0, mouthY - 400);
  oval(405, 403, 10, 10, '#a34142');
  oval(405, 404, 9, 9, vertical(395, 413, '#843836','#ed8181','#ffc3b7'));
  oval(405, 397, 3.5, 1, '#fff7ed');
});

// Cut the keyed front sheet along its natural strand boundaries. Leave
// underlap at the crown, fin roots and temples for the pendulum motion.
function fin() {
  // Continue the pearly underside into the temple instead of terminating
  // the ear at the keyed edge of the side curl.
  const outline = 'M145 388 C189 373 228 323 269 345 Q280 351 285 368 C264 408 237 433 185 422 Q148 409 145 395Z';
  ctx.save();
  ctx.clip(new Path2D(outline));
  fill(outline, vertical(339, 423, '#152044', '#285295', '#4282c6', '#80bcee', '#4374a2'));
  fill('M137 389 C210 420 246 408 281 372 L285 433 H135Z',
    ramp(ctx.createLinearGradient(171, 0, 281, 0), ['#e3e3f5','#a7abc8','#65688d','#39436f']));
  const tip = createCanvas(W, H);
  const brush = tip.getContext('2d');
  brush.drawImage(front, 0, 0);
  brush.globalCompositeOperation = 'destination-in';
  brush.fillStyle = ramp(brush.createLinearGradient(190, 0, 240, 0), ['#fff', '#ffffff00']);
  brush.fillRect(0, 0, W, H);
  ctx.drawImage(tip, 0, 0);
  glow(277, 357, 46, 42, '#131a49ce');
  fill('M224 354 Q265 328 277 366 Q260 343 224 354Z',
    ramp(ctx.createLinearGradient(224, 0, 277, 0), ['#5577ba33','#789ee692','#8aa6f144']));
  fill('M233 402 Q277 384 264 357 Q275 367 251 390Z', '#28467b9c');
  line('M228 405 Q262 397 272 372', '#bedfff88', 1.15);
  line('M226 360 Q248 345 262 353 M208 397 Q251 393 258 376', '#93bded63', 0.85);
  fill('M259 339 Q262 367 287 384 L291 336Z', vertical(339, 379, '#19204ac0','#274885dd','#679ed7'));
  for (const [x, y, r] of [[217, 384, 1.5], [225, 378, 2.2], [229, 386, 1], [245, 368, 1.6]]) {
    oval(x, y, r, r * 0.8, '#c9edffa9');
  }
  ctx.restore();
  line(outline, '#21376399', 1.05);
}
const headFinR = layer(fin), headFinL = layer(fin, true);
// Feather the keyed edge where hair passes in front of the eyes. Keep
// interior brushwork sharp and leave the long locks below the jaw alone.
function fringe(draw) {
  const part = layer(draw);
  const soft = createCanvas(W, H).getContext('2d');
  soft.filter = 'blur(0.8px)';
  soft.drawImage(canvas, 0, 0);
  const edges = soft.getImageData(0, 0, W, H).data;
  for (let y = 205; y < 446; y++) {
    for (let x = 262; x < 548; x++) {
      const i = (y * W + x) * 4;
      if (edges[i + 3] > 247 || edges[i + 3] < 3) continue;
      // Keep a crisp silhouette while rounding stepped edge pixels.
      const alpha = Math.round((part.data[i + 3] + 2 * edges[i + 3]) / 3);
      part.data.set(edges.subarray(i, i + 3), i);
      part.data[i + 3] = alpha;
    }
  }
  return part;
}
// Balance the two ringlet tips while leaving their individual curves intact.
function sideCurl(contour, stretch, spread) {
  return fringe(() => {
    ctx.save();
    ctx.clip(new Path2D('M0 0 H864 V380 H0Z'));
    cut(front, contour);
    ctx.restore();
    ctx.clip(new Path2D('M0 380 H864 V660 H0Z'));
    ctx.translate(0, 380);
    ctx.transform(1, 0, spread, stretch, 0, 0);
    ctx.translate(0, -380);
    cut(front, contour);
  });
}
const hairSideR = sideCurl(`M245 243 Q280 215 301 232 L294 284 L303 322 L337 350
 L340 440 L396 453 V660 H251 L259 411 Q237 397 242 335 L205 355Z`, 0.95, -0.11);
const hairSideL = sideCurl(`M498 229 L553 265 L568 349 L550 441
 L540 642 H419 L443 395 L511 315Z`, 1.05, 0.11);
const maidHeaddress = layer(() => {
  cut(front, `M190 170 L286 109 L309 106 L322 77 H380 L402 107 L418 94 L425 75 H562
 L605 277 L556 306 Q503 196 409 165 Q303 179 235 294 L195 300Z`);
  // Continue the frill under the independently swinging forelock.
  fill('M392 96 Q410 89 422 97 L410 121 L397 122Z',
    ramp(ctx.createLinearGradient(396, 97, 419, 103), ['#ebe2ec','#beb6d3','#988eaf','#e6dce6']));
});
const bowHeadR = layer(() => cut(front, 'M225 269 L246 223 L247 247 L235 277Z'));
const bowHeadL = layer(() => cut(front, 'M537 214 L554 204 L562 231 L551 229 L576 265 L563 278Z'));
const hairBangs = fringe(() => {
  // Keep the painted crown seated under the headdress. Taper the trim
  // toward the temples so both pupils remain visible as the bangs swing.
  ctx.save();
  ctx.clip(new Path2D(`M222 288 Q254 246 297 173 Q355 115 393 122
   L402 132 Q415 107 480 151 Q536 191 566 283 L607 330 L558 327
   L545 277 L523 345 L450 305 L448 361 H339 L326 340 L302 299
   Q294 308 287 311 Q280 305 258 278 L230 331 L203 328Z`));
  for (let x = 200; x < 610; x++) {
    const t = Math.max(0, Math.min(1, (174 - Math.abs(x - AXIS)) / 110));
    const length = 1 - 0.295 * t * t * (3 - 2 * t);
    ctx.drawImage(front, x, 0, 1, 170, x, 0, 1, 170);
    ctx.drawImage(front, x, 170, 1, 194, x, 170, 1, 194 * length);
  }
  ctx.restore();
});
const ahoge = layer(() => cut(front, 'M280 117 V16 H426 L416 92 L405 137 L397 94 L346 64Z'));
// ---------- write pack ----------

const writer = createAtomicPackWriter(TARGET_DIR, 'muse', W, H);
const reg = (o) => writer.registerPart(o);
const noSanity = { includeInSanity: false };

reg({ id: 'whale_tail', name: 'Whale Tail', nameZh: '鲸鱼尾巴', group: 'accessory', png: whaleTail, pivotPx: tailPivot, meshCols: 22, meshRows: 20 });
reg({ id: 'back_hair', name: 'Back Hair', nameZh: '波浪背发', group: 'hair', png: backHair, pivotPx: [AXIS, headPivot[1]], meshCols: 18, meshRows: 16 });
reg({ id: 'body_inner', name: 'Body, Neck & Legs', nameZh: '躯干、延伸颈与腿部', group: 'body', png: bodyInner, pivotPx: [AXIS, 640], meshCols: 16, meshRows: 36 });
reg({ id: 'neck_shadow', name: 'Neck Shadow', nameZh: '颈部动态阴影', group: 'body', png: neckShadow, pivotPx: [AXIS, 440], meshCols: 10, meshRows: 5, clipBy: 'body_inner' });
reg({ id: 'skirt_pleated', name: 'Pleated Skirt', nameZh: '女仆裙摆', group: 'body', png: skirtPleated, pivotPx: [AXIS, 665], meshCols: 16, meshRows: 14 });
reg({ id: 'waist_bow_back_R', name: 'Right Waist Frill', nameZh: '右腰侧围裙褶边', group: 'body', png: waistBowR, pivotPx: [300, 675], meshCols: 6, meshRows: 6 });
reg({ id: 'waist_bow_back_L', name: 'Left Waist Frill', nameZh: '左腰侧围裙褶边', group: 'body', png: waistBowL, pivotPx: [510, 675], meshCols: 6, meshRows: 6 });
reg({ id: 'apron_main', name: 'Apron', nameZh: '白色围裙', group: 'body', png: apronMain, pivotPx: [AXIS, 665], meshCols: 14, meshRows: 14 });
reg({ id: 'arm_R', name: 'Right Arm & Sleeve', nameZh: '右手臂与泡泡袖', group: 'body', png: armR, pivotPx: [300, 521], meshCols: 12, meshRows: 20 });
reg({ id: 'arm_L', name: 'Left Arm & Sleeve', nameZh: '左手臂与泡泡袖', group: 'body', png: armL, pivotPx: [510, 521], meshCols: 12, meshRows: 20 });
reg({ id: 'bodice_chest', name: 'Bodice & Chest Bow', nameZh: '上身与胸前蝴蝶结', group: 'body', png: bodiceChest, pivotPx: [AXIS, 525], meshCols: 14, meshRows: 12 });
reg({ id: 'face_base', name: 'Earless Face', nameZh: '无耳脸部底模', group: 'head', png: faceBase, pivotPx: [AXIS, 378], meshCols: 16, meshRows: 18 });
reg({ id: 'nose', name: 'Nose', nameZh: '鼻尖', group: 'face', png: nose, pivotPx: [AXIS, 375], meshCols: 2, meshRows: 2 });

function regEye(side, eye, c) {
  reg({ id: `eye_${side}_sclera`, name: `${side} Sclera`, nameZh: `${side === 'R' ? '右' : '左'}眼眼白（蒙版）`, group: 'face', png: eye.sclera, pivotPx: c, meshCols: 12, meshRows: 6 });
  reg({ id: `eye_${side}_iris`, name: `${side} Iris`, nameZh: `${side === 'R' ? '右' : '左'}眼虹膜（鳞光）`, group: 'face', png: eye.iris, pivotPx: c, meshCols: 10, meshRows: 10, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_iris_glow`, name: `${side} Iris Glow`, nameZh: `${side === 'R' ? '右' : '左'}眼虹膜辉光`, group: 'face', png: eye.glow, pivotPx: [c[0], c[1] + 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_highlight_sub`, name: `${side} Sub Highlight`, nameZh: `${side === 'R' ? '右' : '左'}眼次高光`, group: 'face', png: eye.hlSub, pivotPx: [c[0] + 19, c[1] + 10], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_highlight_main`, name: `${side} Main Highlight`, nameZh: `${side === 'R' ? '右' : '左'}眼主高光`, group: 'face', png: eye.hlMain, pivotPx: [c[0] - 11, c[1] - 10], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_starry`, name: `${side} Starry`, nameZh: `${side === 'R' ? '右' : '左'}眼星芒`, group: 'face', png: eye.starry, pivotPx: c, meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera`, ...noSanity });
  reg({ id: `eye_${side}_lashes_lower`, name: `${side} Lower Lashes`, nameZh: `${side === 'R' ? '右' : '左'}眼下睫毛`, group: 'face', png: eye.lashesLower, pivotPx: [c[0], c[1] + 10], meshCols: 10, meshRows: 3 });
  reg({ id: `eye_${side}_lashes_upper`, name: `${side} Upper Lashes`, nameZh: `${side === 'R' ? '右' : '左'}眼上睫毛`, group: 'face', png: eye.lashesUpper, pivotPx: [c[0], c[1] - 8], meshCols: 12, meshRows: 5 });
  reg({ id: `eye_${side}_crease`, name: `${side} Crease`, nameZh: `${side === 'R' ? '右' : '左'}眼双眼皮褶皱`, group: 'face', png: eye.crease, pivotPx: [c[0], c[1] - 14], meshCols: 10, meshRows: 3 });
  reg({ id: `eye_${side}_closed`, name: `${side} Closed Eye`, nameZh: `${side === 'R' ? '右' : '左'}眼微笑闭眼`, group: 'face', png: eye.closed, pivotPx: c, meshCols: 10, meshRows: 5, ...noSanity });
}
regEye('R', eyeR, eyeRCenter);
regEye('L', eyeL, eyeLCenter);

reg({ id: 'brow_R', name: 'Right Brow', nameZh: '右眉毛', group: 'face', png: eyeR.brow, pivotPx: browPivotR, meshCols: 8, meshRows: 3 });
reg({ id: 'brow_L', name: 'Left Brow', nameZh: '左眉毛', group: 'face', png: eyeL.brow, pivotPx: browPivotL, meshCols: 8, meshRows: 3 });
reg({ id: 'mouth_cavity', name: 'Mouth Cavity', nameZh: '口腔内壁（蒙版）', group: 'face', png: openMouth.cavity, pivotPx: [AXIS, mouthY + 5], meshCols: 8, meshRows: 8, ...noSanity });
reg({ id: 'mouth_tongue', name: 'Tongue', nameZh: '舌头', group: 'face', png: openMouth.tongue, pivotPx: [AXIS, mouthY + 15], meshCols: 6, meshRows: 6, clipBy: 'mouth_cavity', ...noSanity });
reg({ id: 'mouth_teeth', name: 'Teeth', nameZh: '上排牙齿', group: 'face', png: openMouth.teeth, pivotPx: [AXIS, mouthY - 3], meshCols: 6, meshRows: 3, clipBy: 'mouth_cavity', ...noSanity });
reg({ id: 'mouth_lip_open', name: 'Open Lips', nameZh: '张口唇线', group: 'face', png: openMouth.lipOpen, pivotPx: [AXIS, mouthY + 5], meshCols: 8, meshRows: 6, ...noSanity });
reg({ id: 'mouth_pout', name: 'Pout', nameZh: '嘟嘴圆唇', group: 'face', png: mouthPout, pivotPx: [AXIS, mouthY + 3], meshCols: 8, meshRows: 6, ...noSanity });
reg({ id: 'mouth_closed', name: 'Closed Mouth', nameZh: '闭口微笑唇线', group: 'face', png: mouthClosed, pivotPx: mouthCenter, meshCols: 6, meshRows: 2 });

reg({ id: 'maid_headdress', name: 'Maid Headdress', nameZh: '女仆头饰', group: 'accessory', png: maidHeaddress, pivotPx: [AXIS, 205], meshCols: 10, meshRows: 6 });
reg({ id: 'hair_side_R', name: 'Right Side Hair', nameZh: '右侧发', group: 'hair', png: hairSideR, pivotPx: [268, 266], meshCols: 12, meshRows: 20 });
reg({ id: 'hair_side_L', name: 'Left Side Hair', nameZh: '左侧发', group: 'hair', png: hairSideL, pivotPx: [2 * AXIS - 268, 266], meshCols: 12, meshRows: 20 });
reg({ id: 'head_fin_R', name: 'Right Whale Fin Ear', nameZh: '右鲸鱼鳍耳', group: 'accessory', png: headFinR, pivotPx: [282, 368], meshCols: 12, meshRows: 6 });
reg({ id: 'head_fin_L', name: 'Left Whale Fin Ear', nameZh: '左鲸鱼鳍耳', group: 'accessory', png: headFinL, pivotPx: [2 * AXIS - 282, 368], meshCols: 12, meshRows: 6 });
reg({ id: 'hair_bangs', name: 'Bangs', nameZh: '刘海与发冠', group: 'hair', png: hairBangs, pivotPx: [AXIS, 235], meshCols: 16, meshRows: 12 });
reg({ id: 'ahoge', name: 'Ahoge', nameZh: '呆毛', group: 'hair', png: ahoge, pivotPx: [AXIS, 140], meshCols: 6, meshRows: 8 });
reg({ id: 'bow_head_L', name: 'Left Headdress Bow', nameZh: '左头饰蝴蝶结', group: 'accessory', png: bowHeadL, pivotPx: [551, 222], meshCols: 6, meshRows: 6 });
reg({ id: 'bow_head_R', name: 'Right Headdress Bow', nameZh: '右头饰蝴蝶结', group: 'accessory', png: bowHeadR, pivotPx: [246, 222], meshCols: 6, meshRows: 6 });

const avatar = new PNG({ width: 550, height: 550 });
PNG.bitblt(writer.compositePng, avatar, 130, 10, 550, 550, 0, 0);
writer.writeAvatar(avatar);

const rig = writer.commit({
  modelName: 'muse-whale-maid-nb3',
  version: '1.6.0',
  deformScale: 1.65,
  headPivot, neckPivot, eyeLCenter, eyeRCenter, mouthCenter,
}, path.join(SRC_DIR, 'composite-check.png'));
console.log(`Wrote ${rig.parts.length} parts to ${TARGET_DIR}`);
