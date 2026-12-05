import type { GameState } from '../mahjong/rules';
import type { MatchTempo } from '../mahjong/runtime';

// ============================================================================
// Pure 3D Motion Kinematics, Spring Solver & Frame Stability Utilities
// (Zero Three.js dependency — deterministic & directly unit-testable)
// ============================================================================

export interface SpringStepResult {
  value: number;
  velocity: number;
}

export interface HandMotionTuning {
  smoothTimeX: number;
  smoothTimeY: number;
  smoothTimeZ: number;
  smoothTimeRotX: number;
  neighborNudge: number;
}

export interface DiscardTrajectoryInput {
  startX: number;
  startY: number;
  startZ: number;
  startRotX: number;
  startRotY: number;
  startScale: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetRotY: number;
  isRiichiDeclare: boolean;
  reducedMotion: boolean;
}

export interface DiscardPoseSample {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
}

export interface LandingSettleSample {
  offsetY: number;
  offsetRotX: number;
  scaleY: number;
}

export interface RiichiStickPoseSample {
  x: number;
  y: number;
  z: number;
}

export interface TileSlideOffsetSample {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  offsetRotX: number;
}

export function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

export function easeOutCubic(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

export function easeOutQuart(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 4);
}

export function easeInOutCubic(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

/**
 * Critically-damped second-order spring solver (Game Programming Gems 4 SmoothDamp).
 * Frame-rate independent, C1 continuous (smooth launch + smooth settle), zero overshoot.
 */
export function stepSmoothDamp(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  dt: number,
  maxSpeed = Infinity,
): SpringStepResult {
  if (!Number.isFinite(current) || !Number.isFinite(target)) {
    return { value: Number.isFinite(target) ? target : 0, velocity: 0 };
  }
  const safeVel = Number.isFinite(velocity) ? velocity : 0;
  if (dt <= 0 || !Number.isFinite(dt)) {
    return { value: current, velocity: safeVel };
  }
  if (smoothTime <= 0.0005) {
    return { value: target, velocity: 0 };
  }

  const omega = 2 / smoothTime;
  const exp = Math.exp(-omega * dt);

  let change = current - target;
  const originalTo = target;

  if (Number.isFinite(maxSpeed) && maxSpeed > 0) {
    const maxChange = maxSpeed * smoothTime;
    if (change > maxChange) change = maxChange;
    else if (change < -maxChange) change = -maxChange;
  }

  const clampedTarget = current - change;
  const temp = (safeVel + omega * change) * dt;
  let nextVelocity = (safeVel - omega * temp) * exp;
  let nextValue = clampedTarget + (change + temp) * exp;

  // Prevent overshooting the target on large time steps
  if (originalTo !== current && (originalTo - current > 0) === (nextValue > originalTo)) {
    nextValue = originalTo;
    nextVelocity = 0;
  }

  // Clean rest snap once visually settled
  if (Math.abs(originalTo - nextValue) < 1e-4 && Math.abs(nextVelocity) < 1e-3) {
    return { value: originalTo, velocity: 0 };
  }

  return { value: nextValue, velocity: nextVelocity };
}

/**
 * Returns calibrated spring constants for the 3D human hand.
 * Contrasting tempo: crisp magnetic hover pickup (~115ms) + silky horizontal rihai (~185ms).
 */
export function getHandMotionTuning(
  tempo: MatchTempo,
  reducedMotion: boolean,
): HandMotionTuning {
  if (reducedMotion) {
    return {
      smoothTimeX: 0.015,
      smoothTimeY: 0.012,
      smoothTimeZ: 0.012,
      smoothTimeRotX: 0.012,
      neighborNudge: 0,
    };
  }
  if (tempo === 'fast') {
    return {
      smoothTimeX: 0.056,
      smoothTimeY: 0.042,
      smoothTimeZ: 0.045,
      smoothTimeRotX: 0.046,
      neighborNudge: 0.024,
    };
  }
  return {
    smoothTimeX: 0.072,
    smoothTimeY: 0.052,
    smoothTimeZ: 0.056,
    smoothTimeRotX: 0.058,
    neighborNudge: 0.028,
  };
}

/**
 * Subtle tactile parting nudge for immediate left/right neighbors of an actively hovered tile.
 */
export function computeHoverNeighborOffset(
  slotIdx: number,
  hoveredIdx: number,
  isHoveredAllowed: boolean,
  nudgeAmount: number,
): number {
  if (!isHoveredAllowed || hoveredIdx < 0 || nudgeAmount <= 0) return 0;
  const diff = slotIdx - hoveredIdx;
  if (diff === -1) return -nudgeAmount;
  if (diff === 1) return nudgeAmount;
  return 0;
}

/**
 * Graceful micro-lift arc when a tile glides across multiple slots during rihai (sorting),
 * preventing visual clipping through neighboring tiles. Returns { liftY, tiltX }.
 */
export function sampleRihaiLiftArc(
  uRaw: number,
  shiftDistance: number,
  tileStep: number,
  reducedMotion: boolean,
): { liftY: number; liftZ: number; tiltX: number } {
  if (reducedMotion || shiftDistance <= tileStep * 1.35) {
    return { liftY: 0, liftZ: 0, tiltX: 0 };
  }
  const u = clamp01(uRaw);
  if (u <= 0 || u >= 1) return { liftY: 0, liftZ: 0, tiltX: 0 };
  // Fuller arc envelope (exponent 0.78) lifts quickly off the rail and stays high until reaching the target slot
  const envelope = Math.pow(Math.sin(u * Math.PI), 0.78);
  const peakY = Math.min(1.18, 0.72 + shiftDistance * 0.08);
  const peakZ = Math.min(0.42, 0.22 + shiftDistance * 0.032);
  return {
    liftY: envelope * peakY,
    liftZ: -envelope * peakZ,
    tiltX: -envelope * 0.16,
  };
}

/**
 * Duration (ms) for 3D tile motions aligned with the contrasting brisk/silky tempo.
 */
export function resolveTileMotionDurationMs(
  kind: 'discard' | 'landing' | 'riichi_stick' | 'meld_slide' | 'cpu_draw' | 'rihai_arc',
  tempo: MatchTempo,
  reducedMotion: boolean,
): number {
  if (reducedMotion) {
    switch (kind) {
      case 'discard':
        return 115;
      case 'landing':
        return 0;
      case 'riichi_stick':
        return 140;
      case 'meld_slide':
        return 90;
      case 'cpu_draw':
        return 75;
      case 'rihai_arc':
        return 0;
    }
  }
  const fast = tempo === 'fast';
  switch (kind) {
    case 'discard':
      return fast ? 132 : 196;
    case 'landing':
      return fast ? 72 : 98;
    case 'riichi_stick':
      return fast ? 175 : 255;
    case 'meld_slide':
      return fast ? 135 : 195;
    case 'cpu_draw':
      return fast ? 105 : 155;
    case 'rihai_arc':
      return fast ? 210 : 285;
  }
}

/**
 * Two-stage physical discard trajectory:
 * smooth wrist-flick launch -> distance-scaled parabolic arc with subtle lateral banking -> crisp river alignment.
 */
export function sampleDiscardTrajectory(
  uRaw: number,
  input: DiscardTrajectoryInput,
): DiscardPoseSample {
  const u = clamp01(uRaw);
  const posEase = 1 - Math.pow(1 - u, 2.85);
  const rotYEase = input.isRiichiDeclare ? easeInOutCubic(u) : easeOutCubic(u);
  const scaleEase = easeOutCubic(u);

  const dx = input.targetX - input.startX;
  const dz = input.targetZ - input.startZ;
  const dist = Math.hypot(dx, dz);

  const arcPeak = input.reducedMotion
    ? 0.24
    : Math.min(1.24, Math.max(0.78, 0.68 + dist * 0.048));
  // Slightly front-loaded peak (u ~ 0.43) mimics natural hand release
  const arcEnv = u <= 0 || u >= 1 ? 0 : Math.sin(Math.pow(u, 0.84) * Math.PI);
  const arcY = arcEnv * arcPeak;

  const x = input.startX + dx * posEase;
  const z = input.startZ + dz * posEase;
  const y = input.startY + (input.targetY - input.startY) * posEase + arcY;

  const pitchFollowThrough = input.reducedMotion ? 0 : Math.sin(u * Math.PI) * 0.08;
  const rotX = input.startRotX * (1 - easeOutCubic(u)) + pitchFollowThrough;
  let deltaRotY = input.targetRotY - input.startRotY;
  while (deltaRotY > Math.PI) deltaRotY -= Math.PI * 2;
  while (deltaRotY <= -Math.PI) deltaRotY += Math.PI * 2;
  const rotY = input.startRotY + deltaRotY * rotYEase;

  const bankMag = input.reducedMotion
    ? 0
    : Math.max(-0.14, Math.min(0.14, -dx * 0.022));
  const rotZ = bankMag * Math.sin(u * Math.PI);

  const scale = input.startScale + (1.0 - input.startScale) * scaleEase;

  return { x, y, z, rotX, rotY, rotZ, scale };
}

/**
 * Soft tactile touchdown settle on the river tile right after the flying proxy lands.
 */
export function sampleLandingSettle(
  uRaw: number,
  reducedMotion: boolean,
): LandingSettleSample {
  if (reducedMotion) return { offsetY: 0, offsetRotX: 0, scaleY: 1 };
  const u = clamp01(uRaw);
  if (u >= 1) return { offsetY: 0, offsetRotX: 0, scaleY: 1 };
  const decay = (1 - u) * (1 - u);
  // Brief micro-cushion settle onto wool felt (zero cartoon bounce)
  const offsetY = Math.cos(u * Math.PI * 1.35) * 0.036 * decay;
  const offsetRotX = 0.052 * decay;
  const scaleY = 1 - Math.sin(u * Math.PI) * 0.035 * (1 - u);
  return { offsetY, offsetRotX, scaleY };
}

/**
 * Low-skim Riichi tenbou stick glide from the declaring player's edge toward center compass.
 */
export function sampleRiichiStickTrajectory(
  uRaw: number,
  startX: number,
  startZ: number,
  targetX: number,
  targetZ: number,
  reducedMotion: boolean,
): RiichiStickPoseSample {
  const u = clamp01(uRaw);
  const e = easeOutQuart(u);
  const lift = reducedMotion ? 0.04 : 0.22;
  return {
    x: startX + (targetX - startX) * e,
    y: 0.055 + Math.sin(u * Math.PI) * lift,
    z: startZ + (targetZ - startZ) * e,
  };
}

/**
 * Non-blocking smooth inward slide for newly formed Pon/Chi/Kan melds (seat-local offsets).
 */
export function sampleMeldSlideOffset(
  uRaw: number,
  reducedMotion: boolean,
): TileSlideOffsetSample {
  const u = clamp01(uRaw);
  if (u >= 1) return { offsetX: 0, offsetY: 0, offsetZ: 0, offsetRotX: 0 };
  const rem = 1 - easeOutQuart(u);
  if (reducedMotion) {
    return {
      offsetX: -0.35 * rem,
      offsetY: 0,
      offsetZ: -0.22 * rem,
      offsetRotX: 0,
    };
  }
  return {
    offsetX: -0.95 * rem,
    offsetY: Math.sin(u * Math.PI) * 0.24,
    offsetZ: -0.58 * rem,
    offsetRotX: -0.1 * rem,
  };
}

/**
 * Non-blocking soft drop-in for newly drawn CPU tiles at the right edge of their rack.
 */
export function sampleCpuDrawOffset(
  uRaw: number,
  reducedMotion: boolean,
): TileSlideOffsetSample {
  const u = clamp01(uRaw);
  if (u >= 1) return { offsetX: 0, offsetY: 0, offsetZ: 0, offsetRotX: 0 };
  const rem = 1 - easeOutCubic(u);
  if (reducedMotion) {
    return {
      offsetX: 0,
      offsetY: 0.12 * rem,
      offsetZ: 0,
      offsetRotX: 0,
    };
  }
  return {
    offsetX: 0.14 * rem,
    offsetY: 0.42 * rem,
    offsetZ: -0.08 * rem,
    offsetRotX: -0.16 * rem,
  };
}

/**
 * Smooths raw frame delta times to remove compositor micro-jitter and guard tab-switch spikes.
 */
export class FrameDeltaSmoother {
  private emaDt = 1 / 60;
  private initialized = false;

  public reset(): void {
    this.emaDt = 1 / 60;
    this.initialized = false;
  }

  public step(rawDeltaMs: number, isSoftwareGl: boolean): number {
    if (!Number.isFinite(rawDeltaMs) || rawDeltaMs <= 0) {
      return 1 / 60;
    }
    // Tab-switch or OS stall guard: reset filter and emit one clean nominal frame
    if (rawDeltaMs > 120) {
      this.emaDt = 1 / 60;
      this.initialized = true;
      return isSoftwareGl ? 0.05 : 1 / 60;
    }
    const clampedSec = Math.min(Math.max(rawDeltaMs * 0.001, 0.001), 0.05);
    if (isSoftwareGl) {
      this.emaDt = clampedSec;
      this.initialized = true;
      return clampedSec;
    }
    if (!this.initialized) {
      this.emaDt = clampedSec;
      this.initialized = true;
      return clampedSec;
    }
    // Gentle EMA (alpha 0.35) irons out 14ms/19ms OS pacing jitter while staying responsive
    this.emaDt = this.emaDt + (clampedSec - this.emaDt) * 0.35;
    return this.emaDt;
  }
}

/**
 * Deterministic dirty-check key for the 512x512 center compass canvas texture.
 * Only changes when values visually rendered by updateCenterHubCanvas actually change.
 */
export function computeHubStateKey(st: GameState): string {
  const playerSig = st.players
    .map((pl) => `${pl.score}:${pl.isRiichi ? 1 : 0}:${pl.kitaTiles.length}`)
    .join('|');
  return `${st.players.length}|${st.roundWind}|${st.roundNumber}|${st.dealer}|${st.drawCursor}|${st.drawLimit}|${st.honba}|${st.riichiSticks}|${st.turn}|${playerSig}`;
}
