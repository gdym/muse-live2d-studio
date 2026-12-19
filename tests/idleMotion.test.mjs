import assert from 'node:assert/strict';
import test from 'node:test';
import { Live2DPhysicsEngine } from '../src/engine/physics.ts';
import { createDefaultParams } from '../src/types/live2d.ts';

const defaults = {
  enabled: true, hairStiffness: 1, hairDamping: 0.72, eyeJellyIntensity: 1.15,
  clothIntensity: 1.15, earBounce: 1.1, breathEnabled: true, breathSpeed: 1,
  breathAmp: 1, autoBlink: true, blinkInterval: 3.4, ledPulse: true,
};

test('20 seconds of idle animation includes full symmetric blinks even at low frame rates', () => {
  for (const fps of [1, 2, 5, 12, 24, 60, 120]) {
    const engine = new Live2DPhysicsEngine();
    const input = createDefaultParams();
    let closed = false, count = 0, first = 0, peakTail = 0, peakHair = 0;
    for (let frame = 1; frame <= fps * 20; frame++) {
      const p = engine.update(1 / fps, input, defaults, true);
      assert.equal(p.ParamEyeLOpen, p.ParamEyeROpen);
      assert.ok(p.ParamEyeLOpen >= 0 && p.ParamEyeLOpen <= 1);
      if (p.ParamEyeLOpen === 0 && !closed) {
        count++;
        if (!first) first = frame / fps;
      }
      closed = p.ParamEyeLOpen === 0;
      const expected = 0.5 + 0.5 * Math.sin(frame / fps * 1.82);
      assert.ok(Math.abs(p.ParamBreath - expected) < 1e-9);
      peakTail = Math.max(peakTail, Math.abs(p.ParamTailSway));
      peakHair = Math.max(peakHair, Math.abs(p.ParamHairSide2));
    }
    assert.ok(first > 1.5 && first < 2.3, `${fps} fps first contact at ${first}s`);
    assert.ok(count >= 4, `${fps} fps only showed ${count} blinks`);
    assert.ok(peakTail > 0.3 && peakTail < 1, `${fps} fps tail swing ${peakTail}`);
    assert.ok(peakHair > 0.08 && peakHair < 0.2, `${fps} fps hair swing ${peakHair}`);
    assert.deepEqual(input, createDefaultParams());
  }
});

test('a blink eases shut and reopens to the original expression, including a held wink', () => {
  const engine = new Live2DPhysicsEngine();
  const input = { ...createDefaultParams(), ParamEyeLOpen: 0, ParamEyeROpen: 0.82 };
  const samples = Array.from({ length: 135 }, () => {
    const p = engine.update(1 / 60, input, defaults, true);
    assert.equal(p.ParamEyeLOpen, 0);
    return p.ParamEyeROpen;
  });
  const contact = samples.indexOf(0);
  assert.ok(contact > 0 && samples.lastIndexOf(0) - contact >= 3);
  assert.ok(samples.slice(0, contact).some(v => v > 0 && v < 0.82));
  assert.ok(samples.slice(contact).some(v => v > 0 && v < 0.82));
  assert.equal(samples.at(-1), 0.82);
});

test('live face data cancels a blink and switches leave manual eye and breath settings intact', () => {
  const engine = new Live2DPhysicsEngine();
  const input = { ...createDefaultParams(), ParamEyeLOpen: 0.75, ParamEyeROpen: 1.1, ParamBreath: 0.22 };
  assert.equal(engine.update(2, input, defaults, true).ParamEyeLOpen, 0);
  assert.equal(engine.update(0.01, input, defaults, false).ParamEyeLOpen, 0.75);
  assert.equal(engine.update(0.01, input, defaults, true).ParamEyeROpen, 1.1);
  const manual = { ...defaults, autoBlink: false, breathEnabled: false, enabled: false, ledPulse: false };
  assert.deepEqual(engine.update(5, input, manual, true), input);
});
