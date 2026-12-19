import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PNG } from 'pngjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url));
const rig = JSON.parse(read('public/characters/muse/rig.json'));
const png = file => PNG.sync.read(read(file));

test('all 50 parts have visible pixels, valid bounds and ordered masks', () => {
  const ids = new Set();
  assert.equal(rig.parts.length, 50);
  for (const part of rig.parts) {
    const { id, clipBy, bounds: { x, y, w, h } } = part;
    assert.ok(!ids.has(id), id);
    if (clipBy) assert.ok(ids.has(clipBy), id);
    ids.add(id);
    const img = png('public/' + part.src);
    const scale = /^(eye_|brow_|nose$|mouth_(?!teeth))/.test(id) ? 3 : 1;
    assert.deepEqual([w * scale, h * scale], [img.width, img.height], id);
    assert.ok(x >= 0 && y >= 0 && x + w <= rig.canvasWidth && y + h <= rig.canvasHeight, id);
    assert.ok(img.data.some((v, i) => i % 4 === 3 && v > 32), id);
  }
});

test('both eyes share the same light source and clip all lens layers to the lids', () => {
  for (const side of ['L', 'R']) {
    const eye = name => rig.parts.find(p => p.id === `eye_${side}_${name}`);
    const [cx, cy] = eye('iris').pivot;
    for (const name of ['iris', 'iris_glow', 'highlight_main', 'highlight_sub', 'starry']) {
      assert.equal(eye(name).clipBy, eye('sclera').id);
    }
    const glint = eye('highlight_main');
    const { x, y, w, h } = glint.bounds;
    const img = png('public/' + glint.src);
    let pixels = 0;
    for (let i = 0; i < img.width * img.height; i++) {
      if (img.data[i * 4 + 3] < 230) continue;
      const px = x + (i % img.width) * w / img.width;
      const py = y + Math.floor(i / img.width) * h / img.height;
      assert.ok(px < cx && py < cy, `misplaced catchlight in ${side} eye`);
      pixels++;
    }
    assert.ok(pixels > 0);
  }
});

test('neutral jaw tapers below the cheeks and both eyes fit the narrower face', () => {
  const face = rig.parts.find(p => p.id === 'face_base');
  const img = png('public/' + face.src);
  function widthAt(y) {
    const row = (y - face.bounds.y) * img.width;
    let width = 0;
    for (let x = 0; x < img.width; x++) {
      if (img.data[4 * (row + x) + 3] >= 128) width++;
    }
    return width;
  }
  const cheekWidth = widthAt(rig.parts.find(p => p.id === 'nose').pivot[1]);
  const jawWidth = widthAt(rig.mouthCenter[1]);
  assert.ok(jawWidth > 0.75 * cheekWidth && jawWidth < 0.85 * cheekWidth);
  for (const side of ['L', 'R']) {
    const mask = rig.parts.find(p => p.id === `eye_${side}_sclera`);
    const { w, h } = mask.bounds;
    const faceWidth = widthAt(mask.pivot[1]);
    // Bounds include two pixels of padding on all four sides.
    assert.ok(w - 4 < 0.28 * faceWidth);
    assert.ok(h - 4 < 0.69 * (w - 4));
    assert.deepEqual(mask.pivot, rig[`eye${side}Center`]);
  }
});

test('neutral composite retains the original outline and solid interior', () => {
  const master = png('assets-src/muse/master_front.png');
  const check = png('assets-src/muse/composite-check.png');
  assert.deepEqual([check.width, check.height], [master.width, master.height]);
  let foreground = 0, missing = 0;
  for (let i = 0; i < master.data.length; i += 4) {
    const d = master.data;
    if (d[i + 1] > Math.max(d[i], d[i + 2]) + 10) continue;
    foreground++;
    if (check.data[i + 3] < 128) missing++;
  }
  // Allow for loose curls and the tapered tail tip at the sheet edge.
  assert.ok(missing / foreground < 0.02, `${missing} missing of ${foreground} foreground pixels`);
  for (const [x, top, bottom] of [[405, 135, 855], [355, 865, 1100], [450, 865, 1100]]) {
    for (let y = top; y <= bottom; y++) {
      assert.ok(check.data[(y * check.width + x) * 4 + 3] >= 240, `gap at ${x},${y}`);
    }
  }
});

test('eyes, mouth and neck are registered on the master’s face axis', () => {
  const axis = rig.headPivot[0];
  assert.equal(axis, 405);
  assert.equal(rig.neckPivot[0], axis);
  assert.equal(rig.mouthCenter[0], axis);
  assert.equal(rig.eyeLCenter[1], rig.eyeRCenter[1]);
  assert.equal(rig.eyeLCenter[0] + rig.eyeRCenter[0], axis * 2);
  for (const [id, center] of [
    ['eye_L_iris', rig.eyeLCenter], ['eye_R_iris', rig.eyeRCenter], ['mouth_closed', rig.mouthCenter],
  ]) {
    const { x, y, w, h } = rig.parts.find(p => p.id === id).bounds;
    assert.equal(x + w / 2, center[0], id);
    assert.equal(y + h / 2, center[1], id);
  }
});
