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
// All six sheets share the same landmarks. The canvas includes space for the
// tail on the right, so neither the face nor the dress is centred on W/2.
const AXIS = 405;
const headPivot = [AXIS, 426], neckPivot = [AXIS, 462];
const eyeRCenter = [339, 353], eyeLCenter = [471, 353];
const browPivotR = [339, 277], browPivotL = [471, 277];
const mouthY = 400, mouthCenter = [AXIS, mouthY];
const sheets = [
  'master_front.png', 'sheet1_clean_body.png', 'sheet2_back_hair_tail.png',
  'sheet3_front_hair_fins.png', 'expr_happy_open.png', 'expr_pout_starry.png',
];
assertSourcesExist(SRC_DIR, sheets);
const [master, base, rear, front, happy, pout] = sheets.map(name => {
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

// Separate the lower curls from the tail along their painted outline. Fill
// the hidden arc of the tail so that a head roll can reveal the entire fin.
const backHair = layer(() => cut(rear, `M40 0 H600 L605 400 L685 500 L688 534
 C694 556 681 574 700 593 Q695 599 683 597 C718 607 740 670 711 700
 Q729 703 736 718 C745 751 688 791 654 734 Q599 733 581 744
 C544 754 530 786 560 803 Q585 816 589 789 Q593 764 566 777
 C608 735 616 822 565 824 Q535 825 510 781 Q482 804 452 780
 Q415 800 396 785 L390 830 H40Z`));
const whaleTail = layer(() => {
  // Restore the hidden side of the bend with concentric bands of blue.
  // Feather the transition into the speckled outer edge of the source.
  const arc = 'M389 756 C623 728 680 647 694 460 L727 460 C839 727 665 929 475 874 Q414 848 389 756Z';
  fill(arc, ramp(ctx.createRadialGradient(527, 632, 110, 527, 632, 254),
    ['#152549', '#203e77', '#375b99', '#648cc4', '#9abde4', '#809cc6']));
  line(arc, '#264575', 1.3);
  for (let i = 0; i < 84; i++) {
    const a = (i * 0.65) % 1.42, r = 171 + (i * 23) % 44;
    oval(527 + Math.cos(a) * r, 632 + Math.sin(a) * r, i % 3 + 0.5, i % 4 + 1, '#d7ebff54');
  }
  const texture = createCanvas(W, H);
  const brush = texture.getContext('2d');
  brush.drawImage(rear, 0, 0);
  brush.globalCompositeOperation = 'destination-in';
  brush.fillStyle = ramp(brush.createLinearGradient(0, 480, 0, 612), ['#fff','#ffffff00']);
  brush.fillRect(0, 0, W, H);
  ctx.save();
  ctx.clip(new Path2D('M601 260 H865 V622 H690 L688 466 L610 428Z'));
  ctx.drawImage(texture, 0, 0);
  ctx.restore();
  ctx.globalCompositeOperation = 'destination-in';
  fill('M0 0 H842 Q864 324 858 378 Q849 435 810 462 L813 920 H0Z', '#fff');
});

// The inner layer continues behind both collar and skirt. Keep the master's
// shoe outlines and knee shading, with spare stocking length above the hem.
const bodyInner = layer(() => {
  fill('M374 390 H436 L439 472 L493 512 L479 741 H326 L310 515 L371 471Z',
    vertical(408, 490, '#a16f70', '#f0bcaa', '#ffecdf'));
  cut(base, 'M317 830 H493 L484 890 H326Z');
  for (const x of [357, 453]) oval(x, 832, 41, 65, vertical(830, 900, '#956669','#f1c5b3'));
  cut(master, 'M319 852 Q405 866 491 852 L495 1015 L508 1145 H304 L315 1015Z');
});
const neckShadow = layer(() => glow(405, 436, 82, 31, '#74384cca'));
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
    Q221 831 218 819 Q186 808 198 789 L204 769 L230 758 Q255 698 298 650Z`);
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
  const dress = 'M289 491 Q319 476 371 453 H439 Q491 476 521 491 L490 605 Q405 635 320 605Z';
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
  cut(master, `M365 441 Q406 450 443 441 L450 469 L458 478 L453 501
    L462 531 L466 551 Q468 598 397 605 L387 581 L363 565 L348 548
    L365 510 L371 489Z`);
});
function sleeve(mirror) {
  return layer(() => {
    const outline = `M304 480 Q278 469 267 532 Q239 551 244 591
      Q212 615 201 661 Q155 655 172 713 L189 725 Q159 750 158 792
      L168 793 Q176 775 196 760 Q188 786 198 784 L219 741 L231 742
      Q262 665 309 605 L306 498Z`;
    cut(master, outline);
  }, mirror);
}
const armR = sleeve(false), armL = sleeve(true);

// Draw the featureless skin all the way under the fringe. The painted
// contour follows the original chin, including the warm bounce light.
const faceBase = layer(() => {
  const jaw = 'M405 160 C603 160 580 342 505 409 C473 456 337 456 305 409 C230 342 207 160 405 160Z';
  ctx.save();
  ctx.clip(new Path2D(jaw));
  ctx.translate(405, 307);
  ctx.scale(1.14, 1);
  oval(0, 0, 184, 184, ramp(ctx.createRadialGradient(0, 0, 84, 0, 0, 138),
    ['#ffede4','#ffebe4','#fce7e1','#fbe4dc','#f6d8cf','#cb9187']));
  ctx.restore();
  line(jaw, '#854f54', 1.2);
  for (const x of [329, 481]) {
    glow(x, 385, 52, 34, '#ff797689');
    glow(x, 391, 36, 21, '#ff9a9238');
    for (let i = -3; i <= 3; i++) {
      const u = x + 4.7 * i;
      line('M' + u + ' 393 l4 -8', '#da65653d', 0.9);
    }
    oval(x - 10, 381, 3, 1, '#fff9f1d0');
  }
});
const nose = layer(() => {
  glow(403, 375, 12, 10, '#e4827077');
  oval(403, 377, 0.9, 1.5, '#c46a60');
  oval(406, 373, 1.6, 1.1, '#fff');
});

// Author lids once on the viewer's left and reflect about the face axis.
// A full iris disc permits gaze in both axes behind the animated stencil.
function makeEye(mirror) {
  const part = draw => layer(draw, mirror);
  const sclera = part(() => {
    fill('M298 349 C309 327 361 323 375 348 Q380 359 374 368 Q345 367 320 375 Q302 371 298 349Z',
      vertical(330, 372, '#9e818c', '#e9dada', '#fff9f4', '#fffdf9'));
  });
  const iris = part(() => {
    oval(339, 353, 26, 30, vertical(325, 381, '#111229','#142861','#2056ad','#70c7ff','#c2f6ff'));
    ctx.save();
    ctx.clip(new Path2D('M315 354 A24 28 0 1 0 363 354 A24 28 0 1 0 315 354'));
    for (let i = 0; i < 43; i++) {
      const t = i * 2.4, r = 13 + i % 10;
      oval(339 + Math.cos(t) * r, 353 + Math.sin(t) * r, 1 + i % 3, 1 + i % 4, '#8cdeff24');
    }
    glow(339, 371, 29, 18, '#8fe6ff');
    oval(339, 350, 5.5, 9, '#152c6c');
    oval(339, 353, 3.6, 5, '#4288e7');
    glow(339, 333, 34, 20, '#070729c9');
    ctx.restore();
  });
  const glowLayer = part(() => {
    glow(341, 369, 19, 11, '#fcffffdf');
    for (const [x,y,r] of [[332,365,3],[351,363,2],[324,358,1],[353,358,1.4],[336,369,2]]) {
      oval(x, y, r, r, '#c6f9ff9b');
    }
  });
  const hlMain = part(() => {
    glow(347, 342, 10, 8, '#94cdffb9');
    oval(347, 342, 4.4, 3.2, '#fff');
    oval(341, 346, 1.7, 1.5, '#f7ffff');
  });
  const hlSub = part(() => {
    oval(317, 360, 4.5, 1.9, '#ffffffef');
    oval(355, 363, 1.45, 1.5, '#fff');
  });
  const starry = part(() => {
    glow(339, 352, 25, 24, '#f0d1ff');
    fill('M339 331 Q342 350 357 352 Q342 354 339 373 Q336 354 321 352 Q336 350 339 331Z', '#fffdeb');
    fill('M354 356 Q355 362 360 363 Q355 364 354 370 Q353 364 348 363 Q353 362 354 356Z', '#fff');
  });
  const lashesUpper = part(() => {
    const ink = ramp(ctx.createLinearGradient(287, 0, 380, 0), ['#9f4842','#381f30','#15142b','#131736','#693836']);
    fill(`M303 366 Q297 361 295 351 L285 342 Q296 344 300 339 L291 332
      Q299 336 306 335 Q316 328 334 327 Q351 323 366 332 Q376 338 377 349
      C360 325 317 336 302 353 Q300 358 303 366Z`, ink);
    fill('M315 336 Q308 333 305 324 Q314 333 327 332 M340 330 Q331 326 329 318 Q337 327 348 328', ink);
    line('M317 333 Q335 326 352 329', '#41519388', 1.6);
    line('M310 335 Q305 336 298 331', '#4a2834', 1.2);
    line('M313 334 Q304 333 301 328', '#4a2834', 0.9);
  });
  const lashesLower = part(() => {
    line('M306 367 Q310 374 321 375 Q350 367 373 368', '#b6625b99', 1);
    line('M312 373 L307 374 M316 375 L313 377', '#a45450a6', 1.1);
  });
  const crease = part(() => {
    line('M316 325 Q354 310 372 330', '#bb554e8a', 1.8);
    line('M344 308 Q359 306 369 313', '#e48d7873', 1.3);
  });
  const closed = part(() => {
    fill('M293 361 Q335 321 372 353 Q337 340 304 365Z', '#281c35');
    cut(pout, 'M294 358 Q331 323 367 352 Q335 343 305 366Z', 0, 2);
    fill('M309 357 Q297 357 287 348 Q297 353 314 349 M326 347 Q316 345 310 337 Q318 342 333 343', '#312345');
  });
  const brow = part(() => fill('M302 291 Q338 261 372 278 Q342 269 302 291Z', '#27365e'));
  return { sclera, iris, glow: glowLayer, hlSub, hlMain, lashesLower, lashesUpper, crease, starry, closed, brow };
}
const eyeR = makeEye(false), eyeL = makeEye(true);


const mouthClosed = layer(() => {
  line('M387 398 Q394 403 402 400 Q405 399 408 400 Q416 403 423 398', '#c85a58', 2.1);
  oval(388, 399, 1.5, 1.3, '#903d43');
  oval(422, 399, 1.5, 1.3, '#903d43');
});
const lip = 'M378 394 C383 388 427 388 432 394 C439 411 423 431 405 431 C387 431 371 411 378 394Z';
const openMouth = {
  cavity: layer(() => fill(lip, vertical(391, 431, '#491721','#943439','#fc968b'))),
  tongue: layer(() => {
    oval(405, 421, 22, 15, '#db6261');
    oval(405, 424, 20, 13, '#fe9695');
    glow(400, 417, 9, 4, '#ffcfbe90');
  }),
  teeth: layer(() => cut(happy, 'M385 389 Q405 387 425 389 Q422 398 405 397 Q389 398 385 389Z', -1, 2)),
  lipOpen: layer(() => line(lip, vertical(390, 430, '#672431','#c2605f'), 1.8)),
};
const mouthPout = layer(() => {
  oval(405, 403, 10, 10, '#a34142');
  oval(405, 404, 9, 9, vertical(395, 413, '#843836','#ed8181','#ffc3b7'));
  oval(405, 397, 3.5, 1, '#fff7ed');
});

// Cut the keyed front sheet along its natural strand boundaries. Leave
// underlap at the crown, fin roots and temples for the pendulum motion.
const headFinR = layer(() => cut(front, 'M120 369 L242 333 Q237 396 259 415 L255 438 H120Z'));
const headFinL = layer(() => cut(front, 'M552 330 L700 347 V443 H552Z'));
const hairSideR = layer(() => cut(front, `M245 243 Q311 197 337 245 L311 284 L337 350
 L396 450 V660 H251 L259 411 Q237 397 242 335 L205 355Z`));
const hairSideL = layer(() => cut(front, `M483 229 L566 266 L595 329 L552 328 L550 441
 L540 642 H419 L443 395 L505 317Z`));
const maidHeaddress = layer(() => {
  cut(front, `M190 170 L286 109 L309 106 L322 77 H380 L402 107 L418 94 L425 75 H562
 L605 277 L556 306 Q503 196 409 165 Q303 179 235 294 L195 300Z`);
  // Continue the frill under the independently swinging forelock.
  fill('M392 96 Q410 89 422 97 L410 121 L397 122Z',
    ramp(ctx.createLinearGradient(396, 97, 419, 103), ['#ebe2ec','#beb6d3','#988eaf','#e6dce6']));
});
const bowHeadR = layer(() => cut(front, 'M225 269 L246 223 L247 247 L235 277Z'));
const bowHeadL = layer(() => cut(front, 'M537 214 L554 204 L562 231 L551 229 L576 265 L563 278Z'));
const hairBangs = layer(() => cut(front, `M222 288 Q254 246 297 173 Q355 115 393 122
 L402 132 Q415 107 480 151 Q536 191 566 283 L607 330 L558 327
 L545 277 L523 345 L450 305 L448 361 H339 L326 340 L302 299
 L290 316 L274 316 L258 278 L230 331 L203 328Z`));
const ahoge = layer(() => cut(front, 'M280 117 V16 H426 L416 92 L405 137 L397 94 L346 64Z'));
// ---------- write pack ----------

const writer = createAtomicPackWriter(TARGET_DIR, 'muse', W, H);
const reg = (o) => writer.registerPart(o);
const noSanity = { includeInSanity: false };

reg({ id: 'whale_tail', name: 'Whale Tail', nameZh: '鲸鱼尾巴', group: 'accessory', png: whaleTail, pivotPx: [481, 819], meshCols: 16, meshRows: 14 });
reg({ id: 'back_hair', name: 'Back Hair', nameZh: '波浪背发', group: 'hair', png: backHair, pivotPx: [AXIS, headPivot[1]], meshCols: 18, meshRows: 16 });
reg({ id: 'body_inner', name: 'Body, Neck & Legs', nameZh: '躯干、延伸颈与腿部', group: 'body', png: bodyInner, pivotPx: [AXIS, 640], meshCols: 16, meshRows: 36 });
reg({ id: 'neck_shadow', name: 'Neck Shadow', nameZh: '颈部动态阴影', group: 'body', png: neckShadow, pivotPx: [AXIS, 440], meshCols: 10, meshRows: 5, clipBy: 'body_inner' });
reg({ id: 'skirt_pleated', name: 'Pleated Skirt', nameZh: '女仆裙摆', group: 'body', png: skirtPleated, pivotPx: [AXIS, 665], meshCols: 16, meshRows: 14 });
reg({ id: 'waist_bow_back_R', name: 'Right Waist Frill', nameZh: '右腰侧围裙褶边', group: 'body', png: waistBowR, pivotPx: [300, 675], meshCols: 6, meshRows: 6 });
reg({ id: 'waist_bow_back_L', name: 'Left Waist Frill', nameZh: '左腰侧围裙褶边', group: 'body', png: waistBowL, pivotPx: [510, 675], meshCols: 6, meshRows: 6 });
reg({ id: 'apron_main', name: 'Apron', nameZh: '白色围裙', group: 'body', png: apronMain, pivotPx: [AXIS, 665], meshCols: 14, meshRows: 14 });
reg({ id: 'arm_R', name: 'Right Arm & Sleeve', nameZh: '右手臂与泡泡袖', group: 'body', png: armR, pivotPx: [300, 509], meshCols: 10, meshRows: 14 });
reg({ id: 'arm_L', name: 'Left Arm & Sleeve', nameZh: '左手臂与泡泡袖', group: 'body', png: armL, pivotPx: [510, 509], meshCols: 10, meshRows: 14 });
reg({ id: 'bodice_chest', name: 'Bodice & Chest Bow', nameZh: '上身与胸前蝴蝶结', group: 'body', png: bodiceChest, pivotPx: [AXIS, 525], meshCols: 14, meshRows: 12 });
reg({ id: 'head_fin_R', name: 'Right Whale Fin Ear', nameZh: '右鲸鱼鳍耳', group: 'accessory', png: headFinR, pivotPx: [253, 380], meshCols: 8, meshRows: 6 });
reg({ id: 'head_fin_L', name: 'Left Whale Fin Ear', nameZh: '左鲸鱼鳍耳', group: 'accessory', png: headFinL, pivotPx: [2 * AXIS - 253, 380], meshCols: 8, meshRows: 6 });
reg({ id: 'face_base', name: 'Earless Face', nameZh: '无耳脸部底模', group: 'head', png: faceBase, pivotPx: [AXIS, 378], meshCols: 16, meshRows: 18 });
reg({ id: 'nose', name: 'Nose', nameZh: '鼻尖', group: 'face', png: nose, pivotPx: [AXIS, 375], meshCols: 2, meshRows: 2 });

function regEye(side, eye, c) {
  reg({ id: `eye_${side}_sclera`, name: `${side} Sclera`, nameZh: `${side === 'R' ? '右' : '左'}眼眼白（蒙版）`, group: 'face', png: eye.sclera, pivotPx: c, meshCols: 12, meshRows: 6 });
  reg({ id: `eye_${side}_iris`, name: `${side} Iris`, nameZh: `${side === 'R' ? '右' : '左'}眼虹膜（鳞光）`, group: 'face', png: eye.iris, pivotPx: c, meshCols: 10, meshRows: 10, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_iris_glow`, name: `${side} Iris Glow`, nameZh: `${side === 'R' ? '右' : '左'}眼虹膜辉光`, group: 'face', png: eye.glow, pivotPx: [c[0], c[1] + 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_highlight_sub`, name: `${side} Sub Highlight`, nameZh: `${side === 'R' ? '右' : '左'}眼次高光`, group: 'face', png: eye.hlSub, pivotPx: [c[0] + (side === 'R' ? 4 : -4), c[1] + 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
  reg({ id: `eye_${side}_highlight_main`, name: `${side} Main Highlight`, nameZh: `${side === 'R' ? '右' : '左'}眼主高光`, group: 'face', png: eye.hlMain, pivotPx: [c[0] - (side === 'R' ? 4 : -4), c[1] - 4], meshCols: 6, meshRows: 6, clipBy: `eye_${side}_sclera` });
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
reg({ id: 'hair_bangs', name: 'Bangs', nameZh: '刘海与发冠', group: 'hair', png: hairBangs, pivotPx: [AXIS, 235], meshCols: 16, meshRows: 12 });
reg({ id: 'ahoge', name: 'Ahoge', nameZh: '呆毛', group: 'hair', png: ahoge, pivotPx: [AXIS, 140], meshCols: 6, meshRows: 8 });
reg({ id: 'bow_head_L', name: 'Left Headdress Bow', nameZh: '左头饰蝴蝶结', group: 'accessory', png: bowHeadL, pivotPx: [551, 222], meshCols: 6, meshRows: 6 });
reg({ id: 'bow_head_R', name: 'Right Headdress Bow', nameZh: '右头饰蝴蝶结', group: 'accessory', png: bowHeadR, pivotPx: [246, 222], meshCols: 6, meshRows: 6 });

const avatar = new PNG({ width: 550, height: 550 });
avatar.data.set(master.getContext('2d').getImageData(130, 10, 550, 550).data);
writer.writeAvatar(avatar);

const rig = writer.commit({
  modelName: 'muse-whale-maid-nb3',
  version: '1.2.0',
  deformScale: 1.65,
  headPivot, neckPivot, eyeLCenter, eyeRCenter, mouthCenter,
}, path.join(SRC_DIR, 'composite-check.png'));
console.log(`Wrote ${rig.parts.length} parts to ${TARGET_DIR}`);
