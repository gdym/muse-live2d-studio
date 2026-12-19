import { createDefaultParams, type ParamValues, type PhysicsConfig } from '../types/live2d.ts';
import { MultiPendulumChain } from './bezierWarp.ts';

const FIRST_BLINK = 1.9;
const CLOSE_TIME = 0.075;
const OPEN_START = CLOSE_TIME + 0.07;
const OPEN_TIME = 0.14;

/**
 * Commercial Live2D Physics3 Engine
 *
 * Implements coupled multi-stage pendulum chains (Live2D Cubism Physics3 spec):
 * - 2-step Bangs chain
 * - 3-step Side Hair chain (mid + trailing sky-cyan tips)
 * - 3-step Back Hair chain (mid + trailing fluffy tips)
 * - 2-step High-Bounce Ahoge chain
 * - 2-step Cybernetic Cat-Ear metallic spring
 * - 2D Liquid "Eye Jelly" X/Y wobble oscillator (for glossy iris highlights)
 * - High-frequency Outer Eyelash Wing micro-wiggle
 * - 2-step Heavy Pleated Skirt cloth pendulum
 * - 3-step Light Dangling Ribbon & Hip Pouch pendulum
 * - 3-step Aquatic Whale Tail coupled S-wave pendulum (Dafeiyu)
 * - Smooth Shoulder/Sleeve Arm follow-through
 */
export class Live2DPhysicsEngine {
  private hairFrontChain = new MultiPendulumChain([
    { length: 0.8, reaction: 0.95, damping: 6.4, stiffness: 52, scale: 1.0 },
  ]);

  private hairSideChain = new MultiPendulumChain([
    { length: 0.95, reaction: 1.0, damping: 5.5, stiffness: 46, scale: 0.85 },
    { length: 1.25, reaction: 1.15, damping: 4.4, stiffness: 36, scale: 1.15 },
  ]);

  private hairBackChain = new MultiPendulumChain([
    { length: 1.15, reaction: 0.92, damping: 5.0, stiffness: 38, scale: 0.85 },
    { length: 1.45, reaction: 1.1, damping: 4.0, stiffness: 30, scale: 1.15 },
  ]);

  private ahogeChain = new MultiPendulumChain([
    { length: 0.65, reaction: 1.45, damping: 3.6, stiffness: 68, scale: 1.15 },
  ]);

  private catEarChain = new MultiPendulumChain([
    { length: 0.6, reaction: 1.25, damping: 5.4, stiffness: 88, scale: 1.0 },
  ]);

  private eyeJellyXChain = new MultiPendulumChain([
    { length: 0.55, reaction: 1.35, damping: 4.2, stiffness: 95, scale: 1.0 },
  ]);

  private eyeJellyYChain = new MultiPendulumChain([
    { length: 0.55, reaction: 1.45, damping: 4.0, stiffness: 98, scale: 1.0 },
  ]);

  private lashWiggleChain = new MultiPendulumChain([
    { length: 0.45, reaction: 1.5, damping: 5.8, stiffness: 120, scale: 1.0 },
  ]);

  private skirtChain = new MultiPendulumChain([
    { length: 1.45, reaction: 0.95, damping: 4.3, stiffness: 32, scale: 1.05 },
  ]);

  private ribbonChain = new MultiPendulumChain([
    { length: 1.1, reaction: 1.15, damping: 3.8, stiffness: 34, scale: 0.85 },
    { length: 1.4, reaction: 1.35, damping: 3.1, stiffness: 26, scale: 1.2 },
  ]);

  private whaleTailChain = new MultiPendulumChain([
    { length: 1.05, reaction: 0.9, damping: 3.4, stiffness: 28, scale: 0.85 },
    { length: 1.35, reaction: 1.15, damping: 2.8, stiffness: 22, scale: 1.05 },
    { length: 1.65, reaction: 1.35, damping: 2.3, stiffness: 17, scale: 1.2 },
  ]);

  private prevAngleX = 0;
  private prevAngleY = 0;
  private prevAngleZ = 0;
  private prevBodyX = 0;
  private prevBodyZ = 0;
  private prevGazeX = 0;
  private prevGazeY = 0;
  private prevEyeOpen = 1;
  private prevInitialized = false;

  private elapsed = 0;
  private breathPhase = 0;
  private blinkTimer = FIRST_BLINK;
  private blinkPhase = -1;
  private doubleBlink = false;
  private stageScratch = new Float32Array(4);
  private outParams: ParamValues = createDefaultParams();

  public reset(): void {
    this.hairFrontChain.reset();
    this.hairSideChain.reset();
    this.hairBackChain.reset();
    this.ahogeChain.reset();
    this.catEarChain.reset();
    this.eyeJellyXChain.reset();
    this.eyeJellyYChain.reset();
    this.lashWiggleChain.reset();
    this.skirtChain.reset();
    this.ribbonChain.reset();
    this.whaleTailChain.reset();
    this.prevInitialized = false;
    this.elapsed = 0;
    this.breathPhase = 0;
    this.blinkPhase = -1;
    this.blinkTimer = FIRST_BLINK;
    this.doubleBlink = false;
  }

  private blinkOpenness(elapsed: number, interval: number): number {
    if (this.blinkPhase < 0) {
      this.blinkTimer -= elapsed;
      if (this.blinkTimer > 0) return 1;
      this.blinkPhase = 0;
      // Keep double blinks occasional and separated by an open frame.
      this.doubleBlink = !this.doubleBlink && Math.random() < 0.12;
      this.blinkTimer = this.doubleBlink ? 0.18 : Math.max(1.2, interval * (0.75 + Math.random() * 0.5));
    }

    // Even a slow renderer must show one full closure before reopening.
    const next = this.blinkPhase + elapsed;
    this.blinkPhase = this.blinkPhase < CLOSE_TIME ? Math.min(next, OPEN_START) : next;
    if (this.blinkPhase >= OPEN_START + OPEN_TIME) {
      this.blinkPhase = -1;
      return 1;
    }
    const t = this.blinkPhase < CLOSE_TIME
      ? 1 - this.blinkPhase / CLOSE_TIME
      : Math.max(0, this.blinkPhase - OPEN_START) / OPEN_TIME;
    return t * t * (3 - 2 * t);
  }

  public update(
    dtRaw: number,
    input: ParamValues,
    config: PhysicsConfig,
    allowAutoBlink: boolean
  ): ParamValues {
    // Only the spring solver needs a capped step. At 2 fps, using that step
    // as a clock would take 19 real seconds to reach the first blink.
    const elapsed = Math.max(0, dtRaw);
    this.elapsed += elapsed;

    const out = this.outParams;
    Object.assign(out, input);

    // 1. Natural Breathing cycle
    if (config.breathEnabled) {
      this.breathPhase += elapsed * 1.82 * config.breathSpeed;
      const wave = Math.sin(this.breathPhase);
      out.ParamBreath = Math.min(1, Math.max(0, 0.5 + 0.5 * wave * config.breathAmp));
    }

    // 2. Cybernetic Cat-Ear LED subtle alive pulse
    if (config.ledPulse) {
      const pulse = 0.09 * Math.sin(this.elapsed * 2.55) + 0.03 * Math.sin(this.elapsed * 5.2);
      out.ParamCatEarGlow = Math.max(0, Math.min(1.5, out.ParamCatEarGlow + pulse));
    }

    // 3. A shared lid envelope preserves asymmetric expressions and winks.
    if (config.autoBlink && allowAutoBlink) {
      const openness = this.blinkOpenness(elapsed, config.blinkInterval);
      out.ParamEyeLOpen *= openness;
      out.ParamEyeROpen *= openness;
    } else {
      // Do not resume a stale partial blink after live tracking releases the eyes.
      this.blinkPhase = -1;
      this.blinkTimer = FIRST_BLINK;
      this.doubleBlink = false;
    }

    // 4. Multi-Stage Coupled Pendulum Physics3 Simulation
    if (config.enabled) {
      // Match the spring clock to the breathing and breeze frequencies. A
      // single capped step per frame makes the tail resonate at low fps.
      // Limit catch-up after tab suspension and apply input velocity once
      // over the whole frame, independent of the number of solver steps.
      const frameTime = Math.max(0.001, Math.min(elapsed, 1));
      const steps = Math.ceil(frameTime / 0.05);
      const dt = frameTime / steps;
      for (let i = steps - 1; i >= 0; i--) {
        this.stepSprings(out, config, this.elapsed - i * dt, dt, frameTime);
      }
    }

    this.prevAngleX = out.ParamAngleX;
    this.prevAngleY = out.ParamAngleY;
    this.prevAngleZ = out.ParamAngleZ;
    this.prevBodyX = out.ParamBodyAngleX;
    this.prevBodyZ = out.ParamBodyAngleZ;
    this.prevGazeX = out.ParamEyeBallX;
    this.prevGazeY = out.ParamEyeBallY;
    this.prevEyeOpen = (out.ParamEyeLOpen + out.ParamEyeROpen) * 0.5;

    return out;
  }

  private stepSprings(
    out: ParamValues,
    config: PhysicsConfig,
    time: number,
    dt: number,
    frameTime: number
  ): void {
    const avgEyeOpen = (out.ParamEyeLOpen + out.ParamEyeROpen) * 0.5;
    if (!this.prevInitialized) {
      this.prevAngleX = out.ParamAngleX;
      this.prevAngleY = out.ParamAngleY;
      this.prevAngleZ = out.ParamAngleZ;
      this.prevBodyX = out.ParamBodyAngleX;
      this.prevBodyZ = out.ParamBodyAngleZ;
      this.prevGazeX = out.ParamEyeBallX;
      this.prevGazeY = out.ParamEyeBallY;
      this.prevEyeOpen = avgEyeOpen;
      this.prevInitialized = true;
    }
    const vx = (out.ParamAngleX - this.prevAngleX) / frameTime;
    const vy = (out.ParamAngleY - this.prevAngleY) / frameTime;
    const vz = (out.ParamAngleZ - this.prevAngleZ) / frameTime;
    const vbx = (out.ParamBodyAngleX - this.prevBodyX) / frameTime;
    const vbz = (out.ParamBodyAngleZ - this.prevBodyZ) / frameTime;
    const vgx = (out.ParamEyeBallX - this.prevGazeX) / frameTime;
    const vgy = (out.ParamEyeBallY - this.prevGazeY) / frameTime;
    const vEyeOpen = (avgEyeOpen - this.prevEyeOpen) / frameTime;

    const kMult = config.hairStiffness;
    const dMult = config.hairDamping;
    const clothMult = config.clothIntensity;
    const jellyMult = config.eyeJellyIntensity;

    // Ambient subtle studio breeze so hair & ribbons never look completely frozen
    const breeze1 = Math.sin(time * 1.45) * 0.042 + Math.sin(time * 2.7) * 0.014;
    const breeze2 = Math.sin(time * 1.2 + 0.8) * 0.05;

    const headGravityTilt = (-out.ParamAngleZ / 30) * 0.72 + (-out.ParamBodyAngleZ / 15) * 0.35;
    const hairImpulse = (-vx * 0.017 - vz * 0.025 - vbz * 0.032) * 16;

    // Front Bangs
    this.hairFrontChain.stepInto(
      dt,
      headGravityTilt * 0.68 + breeze1 * 0.75,
      hairImpulse * 0.85,
      kMult,
      dMult,
      this.stageScratch
    );
    out.ParamHairFront = this.stageScratch[0];

    // Side Hair 2-Stage Coupled Chain (Mid -> Sky-Cyan Tips cascading lag!)
    this.hairSideChain.stepInto(
      dt,
      headGravityTilt + breeze1 * 1.45,
      hairImpulse * 1.15,
      kMult,
      dMult,
      this.stageScratch
    );
    out.ParamHairSide1 = this.stageScratch[0];
    out.ParamHairSide2 = this.stageScratch[1];

    // Back Hair 2-Stage Coupled Chain
    this.hairBackChain.stepInto(
      dt,
      headGravityTilt * 0.92 - (out.ParamAngleX / 30) * 0.25 + breeze2 * 1.4,
      hairImpulse * 0.95,
      kMult,
      dMult,
      this.stageScratch
    );
    out.ParamHairBack1 = this.stageScratch[0];
    out.ParamHairBack2 = this.stageScratch[1];

    // Bouncy Ahoge reacts delightfully to nods, head rolls, breathing & happy emotions!
    const happyPerk = ((out.ParamEyeLSmile + out.ParamEyeRSmile) * 0.5) * 0.2;
    const ahogeImpulse = (-vx * 0.024 - vz * 0.038 + vy * 0.022) * 18;
    this.ahogeChain.stepInto(
      dt,
      headGravityTilt * 0.85 + breeze1 * 1.6 + happyPerk,
      ahogeImpulse,
      kMult,
      dMult,
      this.stageScratch
    );
    out.ParamAhoge = this.stageScratch[0];

    // Cybernetic Cat Ears / Dafeiyu Head Fins
    const earImpulse = (-vy * 0.036 + Math.abs(vz) * 0.014) * 20 * config.earBounce;
    const earTarget = (out.ParamBreath - 0.5) * 0.14 * config.earBounce;
    this.catEarChain.stepInto(dt, earTarget, earImpulse, kMult, dMult, this.stageScratch);
    out.ParamCatEarBounce = this.stageScratch[0];

    // Eye Jelly 2D Liquid Wobble (driven by gaze flicks, head movement, and blink bounce!)
    const jellyImpulseX = (-vgx * 0.95 - vx * 0.016 - vz * 0.018) * 18 * jellyMult;
    const jellyImpulseY = (-vgy * 0.95 + vy * 0.018 + vEyeOpen * 0.55) * 18 * jellyMult;
    this.eyeJellyXChain.stepInto(dt, 0, jellyImpulseX, 1.0, 0.85, this.stageScratch);
    out.ParamEyeJellyX = this.stageScratch[0];
    this.eyeJellyYChain.stepInto(dt, 0, jellyImpulseY, 1.0, 0.85, this.stageScratch);
    out.ParamEyeJellyY = this.stageScratch[0];

    // Outer Eyelash Tip Micro-Wiggle (reacts crisply to blinks & head snaps)
    const lashImpulse = (vEyeOpen * 0.72 - vz * 0.018) * 16 * jellyMult;
    this.lashWiggleChain.stepInto(dt, 0, lashImpulse, 1.0, 1.0, this.stageScratch);
    out.ParamLashWiggle = this.stageScratch[0];

    // Pleated Skirt Heavy Cloth Sway (driven by body turn, lean, and head follow-through)
    const bodyGravityTilt = (-out.ParamBodyAngleZ / 12) * 0.85 + (-out.ParamBodyAngleX / 15) * 0.25;
    const clothImpulse = (-vbx * 0.042 - vbz * 0.055 - vx * 0.008) * 18 * clothMult;
    this.skirtChain.stepInto(
      dt,
      (bodyGravityTilt + breeze2 * 0.65) * clothMult,
      clothImpulse,
      kMult * 0.9,
      dMult,
      this.stageScratch
    );
    out.ParamSkirtSway = this.stageScratch[0];

    // Dangling Tech Ribbons & Hip Pouch 2-Stage Chain
    this.ribbonChain.stepInto(
      dt,
      (bodyGravityTilt * 1.15 + breeze1 * 1.25) * clothMult,
      clothImpulse * 1.32,
      kMult * 0.85,
      dMult * 0.92,
      this.stageScratch
    );
    out.ParamRibbonSway = this.stageScratch[1];

    // Dafeiyu 3-Stage Aquatic Whale Tail S-Wave Pendulum (BodyAngleX/Z + gentle breath buoyancy)
    const aquaticWave =
      Math.sin(time * 1.35) * 0.16 +
      Math.sin(time * 0.68 + 1.1) * 0.09 +
      (out.ParamBreath - 0.5) * 0.12;
    const tailGravityTarget =
      ((-out.ParamBodyAngleZ / 12) * 0.72 + (-out.ParamBodyAngleX / 15) * 0.45) * clothMult +
      aquaticWave * (0.65 + 0.35 * clothMult);
    const tailImpulse = (-vbx * 0.048 - vbz * 0.052) * 16 * clothMult;
    this.whaleTailChain.stepInto(
      dt,
      tailGravityTarget,
      tailImpulse,
      kMult * 0.78,
      dMult * 0.82,
      this.stageScratch
    );
    out.ParamTailSway = Math.max(-1.2, Math.min(1.2, this.stageScratch[2]));
  }
}
