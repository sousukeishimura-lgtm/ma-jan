import { GameState, getRankings } from './rules';
import type { MatchTempo } from './engine';

export {
  GameEngine,
  getTempoDelayMs,
  type ClaimPromptKind,
  type EngineCallbacks,
  type HumanPromptPayload,
  type MatchTempo,
  type ParallelClaimCandidate,
  type RenderExtra,
  type VisualEvent,
} from './engine';

// ============================================================================
// 6. Web Audio Procedural Foley & Parlor Sound Synthesis
// ============================================================================

export class MahjongAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private volume = 0.78;
  private noiseBuffer: AudioBuffer | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private cinematicBus: GainNode | null = null;
  private gestureUnlocked = false;

  private ensureContext(fromGesture = false): { ctx: AudioContext; out: AudioNode } | null {
    if (this.muted || this.volume <= 0.001 || typeof window === 'undefined') return null;
    if (!this.ctx && !this.gestureUnlocked && !fromGesture) return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-8, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(8, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(12, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.14, this.ctx.currentTime);
        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume();
      } catch {
        // ignore
      }
    }
    if (!this.masterGain) {
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      if (this.compressor) {
        this.masterGain.connect(this.compressor);
      } else {
        this.masterGain.connect(this.ctx.destination);
      }
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  /**
   * Fade out any currently-ringing dramatic cinematic SFX over 50ms and allocate
   * a fresh sub-bus so high-priority events (e.g., Riichi -> immediate Ron) stay clean.
   */
  private acquireCinematicBus(c: AudioContext, masterOut: AudioNode): GainNode {
    const now = c.currentTime;
    if (this.cinematicBus) {
      const oldBus = this.cinematicBus;
      try {
        oldBus.gain.cancelScheduledValues(now);
        oldBus.gain.setValueAtTime(Math.max(oldBus.gain.value, 0.0001), now);
        oldBus.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
        window.setTimeout(() => {
          try {
            oldBus.disconnect();
          } catch {
            // ignore
          }
        }, 70);
      } catch {
        // ignore
      }
    }
    const fresh = c.createGain();
    fresh.gain.setValueAtTime(1, now);
    fresh.connect(masterOut);
    this.cinematicBus = fresh;
    return fresh;
  }

  stopCinematicSfx(): void {
    if (!this.ctx || !this.cinematicBus) return;
    const now = this.ctx.currentTime;
    const oldBus = this.cinematicBus;
    this.cinematicBus = null;
    try {
      oldBus.gain.cancelScheduledValues(now);
      oldBus.gain.setValueAtTime(Math.max(oldBus.gain.value, 0.0001), now);
      oldBus.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      window.setTimeout(() => {
        try {
          oldBus.disconnect();
        } catch {
          // ignore
        }
      }, 70);
    } catch {
      // ignore
    }
  }

  unlock(): void {
    this.gestureUnlocked = true;
    const res = this.ensureContext(true);
    if (res && res.ctx.state === 'suspended') {
      try {
        void res.ctx.resume();
      } catch {
        // ignore
      }
    }
  }

  private getNoiseBuffer(c: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === c.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(c.sampleRate * 0.14);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  playHoverTick(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1750 + Math.random() * 140, now);
    o.frequency.exponentialRampToValueAtTime(1180, now + 0.015);
    const g = c.createGain();
    g.gain.setValueAtTime(0.026, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.018);
    o.connect(g);
    g.connect(out);
    o.start(now);
    o.stop(now + 0.02);
  }

  /** Soft velvet-brush + subtle tile-finger tap on draw */
  playDraw(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650 * jitter, now);
    bp.Q.setValueAtTime(1.4, now);
    const gNoise = c.createGain();
    gNoise.gain.setValueAtTime(0.001, now);
    gNoise.gain.linearRampToValueAtTime(0.07, now + 0.014);
    gNoise.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
    src.connect(bp);
    bp.connect(gNoise);
    gNoise.connect(out);
    src.start(now);
    src.stop(now + 0.06);

    const tap = c.createOscillator();
    tap.type = 'triangle';
    tap.frequency.setValueAtTime(980 * jitter, now + 0.012);
    tap.frequency.exponentialRampToValueAtTime(640 * jitter, now + 0.036);
    const gTap = c.createGain();
    gTap.gain.setValueAtTime(0.055, now + 0.012);
    gTap.gain.exponentialRampToValueAtTime(0.0008, now + 0.042);
    tap.connect(gTap);
    gTap.connect(out);
    tap.start(now + 0.012);
    tap.stop(now + 0.046);
  }

  /** Layered porcelain-resin tile clack + felt thump with subtle micro-variation */
  playDiscard(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const jitter = 1 + (Math.random() * 0.09 - 0.045);

    // Layer 1: Hard crisp porcelain click (3.0-4.4kHz bandpass transient)
    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3550 * jitter, now);
    bp.Q.setValueAtTime(2.6, now);
    const g1 = c.createGain();
    g1.gain.setValueAtTime(0.36, now);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.011);
    src.connect(bp);
    bp.connect(g1);
    g1.connect(out);
    src.start(now);
    src.stop(now + 0.014);

    // Layer 2: Dense tile body resonance (1.2kHz -> 820Hz)
    const oscTile = c.createOscillator();
    oscTile.type = 'triangle';
    oscTile.frequency.setValueAtTime(1240 * jitter, now);
    oscTile.frequency.exponentialRampToValueAtTime(810 * jitter, now + 0.028);
    const g2 = c.createGain();
    g2.gain.setValueAtTime(0.21, now);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.034);
    oscTile.connect(g2);
    g2.connect(out);
    oscTile.start(now);
    oscTile.stop(now + 0.038);

    // Layer 3: Felt mat wooden core low thump (210Hz -> 128Hz)
    const oscMat = c.createOscillator();
    oscMat.type = 'sine';
    oscMat.frequency.setValueAtTime(215 * jitter, now);
    oscMat.frequency.exponentialRampToValueAtTime(126 * jitter, now + 0.052);
    const g3 = c.createGain();
    g3.gain.setValueAtTime(0.28, now);
    g3.gain.exponentialRampToValueAtTime(0.001, now + 0.058);
    oscMat.connect(g3);
    g3.connect(out);
    oscMat.start(now);
    oscMat.stop(now + 0.062);
  }

  /** Stage 1 Riichi declaration: hyoshigi lead-in + booming taiko + cascading golden suzu/koto shimmer */
  playRiichiDeclare(isDoubleRiichi = false): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    // Crisp hyoshigi wooden clack accent
    const clack = c.createOscillator();
    clack.type = 'triangle';
    clack.frequency.setValueAtTime(1820, now);
    clack.frequency.exponentialRampToValueAtTime(1280, now + 0.036);
    const gClack = c.createGain();
    gClack.gain.setValueAtTime(0.24, now);
    gClack.gain.exponentialRampToValueAtTime(0.0008, now + 0.042);
    clack.connect(gClack);
    gClack.connect(bus);
    clack.start(now);
    clack.stop(now + 0.048);

    this.synthTaikoOn(c, bus, now + 0.015, isDoubleRiichi ? 0.92 : 0.78, isDoubleRiichi ? 110 : 124);
    if (isDoubleRiichi) {
      this.synthTaikoOn(c, bus, now + 0.14, 0.96, 94);
    }

    // Crisp metallic suzu / koto harmonic cascade (D5 -> A5 -> D6 -> E6)
    const tones = isDoubleRiichi
      ? [587.33, 880.0, 1174.66, 1318.51]
      : [587.33, 880.0, 1174.66];
    for (let i = 0; i < tones.length; i++) {
      this.synthKotoPluckOn(c, bus, now + 0.035 + i * 0.048, tones[i], 0.16, 0.44);
    }
  }

  /** Stage 2 Riichi confirmation: tenbou stick snap on felt + resonant golden fifth */
  playRiichi(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;

    // Tenbou stick snap
    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const hp = c.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2950, now);
    hp.Q.setValueAtTime(3.4, now);
    const gSnap = c.createGain();
    gSnap.gain.setValueAtTime(0.34, now);
    gSnap.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    src.connect(hp);
    hp.connect(gSnap);
    gSnap.connect(out);
    src.start(now);
    src.stop(now + 0.032);

    // Subtle secondary body clink of the tenbou stick landing
    const clink = c.createOscillator();
    clink.type = 'triangle';
    clink.frequency.setValueAtTime(1480, now + 0.01);
    clink.frequency.exponentialRampToValueAtTime(920, now + 0.055);
    const gClink = c.createGain();
    gClink.gain.setValueAtTime(0.14, now + 0.01);
    gClink.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    clink.connect(gClink);
    gClink.connect(out);
    clink.start(now + 0.01);
    clink.stop(now + 0.065);

    // Warm resonant harmonic fifth (A5) confirmation bell
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(880.0, now + 0.03);
    const g = c.createGain();
    g.gain.setValueAtTime(0.11, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);
    o.connect(g);
    g.connect(out);
    o.start(now + 0.03);
    o.stop(now + 0.32);
  }

  /** Dry wooden hyoshigi-like clack for Pon / Chi / Kan */
  playCall(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;

    const partials = [
      { f: 1460, amp: 0.22, decay: 0.055 },
      { f: 2240, amp: 0.15, decay: 0.042 },
      { f: 700, amp: 0.13, decay: 0.075 },
    ];
    for (const p of partials) {
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(p.f, now);
      o.frequency.exponentialRampToValueAtTime(p.f * 0.92, now + p.decay);
      const g = c.createGain();
      g.gain.setValueAtTime(p.amp, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + p.decay);
      o.connect(g);
      g.connect(out);
      o.start(now);
      o.stop(now + p.decay + 0.01);
    }

    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2450, now);
    bp.Q.setValueAtTime(2.0, now);
    const gn = c.createGain();
    gn.gain.setValueAtTime(0.24, now);
    gn.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    src.connect(bp);
    bp.connect(gn);
    gn.connect(out);
    src.start(now);
    src.stop(now + 0.022);
  }

  /** Phase 1 Ron / Tsumo immediate dramatic impact strike */
  playWinImpact(kind: 'ron' | 'tsumo', isDealIn = false): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    if (isDealIn) {
      // Heavy solemn dark taiko drop + tense minor second shimmer
      this.synthTaikoOn(c, bus, now, 0.95, 92);
      this.synthTaikoOn(c, bus, now + 0.18, 0.72, 74);
      const dreadFreqs = [220.0, 233.08];
      for (const f of dreadFreqs) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f, now + 0.02);
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(520, now + 0.02);
        lp.frequency.exponentialRampToValueAtTime(180, now + 0.55);
        const g = c.createGain();
        g.gain.setValueAtTime(0.09, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.58);
        o.connect(lp);
        lp.connect(g);
        g.connect(bus);
        o.start(now + 0.02);
        o.stop(now + 0.6);
      }
      return;
    }

    if (kind === 'ron') {
      // Sharp shamisen/katana-zing crack + booming double-body taiko hit + metallic harmonic chord
      this.synthTaikoOn(c, bus, now, 0.96, 114);
      this.synthTaikoOn(c, bus, now + 0.09, 0.56, 84);
      const crack = c.createBufferSource();
      crack.buffer = this.getNoiseBuffer(c);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2600, now);
      bp.frequency.exponentialRampToValueAtTime(1400, now + 0.09);
      bp.Q.setValueAtTime(2.2, now);
      const gc = c.createGain();
      gc.gain.setValueAtTime(0.36, now);
      gc.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      crack.connect(bp);
      bp.connect(gc);
      gc.connect(bus);
      crack.start(now);
      crack.stop(now + 0.095);

      this.synthKotoPluckOn(c, bus, now + 0.015, 587.33, 0.17, 0.42);
      this.synthKotoPluckOn(c, bus, now + 0.04, 880.0, 0.16, 0.48);
      this.synthKotoPluckOn(c, bus, now + 0.075, 1174.66, 0.14, 0.52);
    } else {
      // Tsumo: resonant taiko + sparkling 5-note rising celestial koto flourish
      this.synthTaikoOn(c, bus, now, 0.88, 126);
      const notes = [440.0, 587.33, 659.25, 880.0, 1174.66];
      for (let i = 0; i < notes.length; i++) {
        this.synthKotoPluckOn(c, bus, now + 0.025 + i * 0.042, notes[i], 0.155, 0.46);
      }
    }
  }

  /** Crisp porcelain flip sound for Riichi Ura-Dora reveal */
  playUraFlip(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1046.5, now);
    o.frequency.exponentialRampToValueAtTime(1567.98, now + 0.09);
    const g = c.createGain();
    g.gain.setValueAtTime(0.085, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    o.connect(g);
    g.connect(out);
    o.start(now);
    o.stop(now + 0.17);
  }

  /** Subtle ceremonial chime when a new round opens */
  playRoundStart(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const notes = [440, 659.25];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.07;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(notes[i], t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.075, t);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.34);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + 0.36);
    }
  }

  /** Crisp incremental koto-pluck tick for sequential yaku reveal */
  playYakuStep(stepIndex = 0): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const scale = [587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const freq = scale[Math.min(stepIndex, scale.length - 1)];

    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, now);
    const g = c.createGain();
    g.gain.setValueAtTime(0.095, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
    o.connect(g);
    g.connect(out);
    o.start(now);
    o.stop(now + 0.15);
  }

  /** Warm Japanese pentatonic pluck cadence for standard wins */
  playWin(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;
    this.synthTaikoOn(c, bus, now, 0.48, 128);
    const notes = [587.33, 659.25, 880.0, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      const t = now + 0.04 + i * 0.075;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(notes[i], t);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2800, t);
      lp.frequency.exponentialRampToValueAtTime(900, t + 0.32);
      const g = c.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.34);
      o.connect(lp);
      lp.connect(g);
      g.connect(bus);
      o.start(t);
      o.stop(t + 0.36);
    }
  }

  /** Multi-layered Taiko drum optimized for both studio headphones and small laptop speakers */
  private synthTaikoOn(
    c: AudioContext,
    target: AudioNode,
    atTime: number,
    volume = 0.6,
    basePitch = 122,
  ): void {
    // Layer 1: Low chest body resonance (sub/low sweep)
    const low = c.createOscillator();
    low.type = 'sine';
    low.frequency.setValueAtTime(basePitch, atTime);
    low.frequency.exponentialRampToValueAtTime(Math.max(42, basePitch * 0.38), atTime + 0.32);
    const gLow = c.createGain();
    gLow.gain.setValueAtTime(volume * 0.78, atTime);
    gLow.gain.exponentialRampToValueAtTime(0.0008, atTime + 0.52);
    low.connect(gLow);
    gLow.connect(target);
    low.start(atTime);
    low.stop(atTime + 0.55);

    // Layer 2: Mid-low harmonic warmth (150-230Hz) so small laptop/tablet speakers feel rich punch
    const mid = c.createOscillator();
    mid.type = 'triangle';
    mid.frequency.setValueAtTime(basePitch * 1.82, atTime);
    mid.frequency.exponentialRampToValueAtTime(basePitch * 1.18, atTime + 0.16);
    const lpMid = c.createBiquadFilter();
    lpMid.type = 'lowpass';
    lpMid.frequency.setValueAtTime(620, atTime);
    const gMid = c.createGain();
    gMid.gain.setValueAtTime(volume * 0.42, atTime);
    gMid.gain.exponentialRampToValueAtTime(0.0008, atTime + 0.24);
    mid.connect(lpMid);
    lpMid.connect(gMid);
    gMid.connect(target);
    mid.start(atTime);
    mid.stop(atTime + 0.26);

    // Layer 3: Bachi stick skin slap transient (bandpass noise)
    const slap = c.createBufferSource();
    slap.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920, atTime);
    bp.Q.setValueAtTime(1.1, atTime);
    const gSlap = c.createGain();
    gSlap.gain.setValueAtTime(volume * 0.48, atTime);
    gSlap.gain.exponentialRampToValueAtTime(0.001, atTime + 0.055);
    slap.connect(bp);
    bp.connect(gSlap);
    gSlap.connect(target);
    slap.start(atTime);
    slap.stop(atTime + 0.065);

    // Layer 4: Short resonant wooden hall tail
    const tail = c.createBufferSource();
    tail.buffer = this.getNoiseBuffer(c);
    const lpTail = c.createBiquadFilter();
    lpTail.type = 'lowpass';
    lpTail.frequency.setValueAtTime(310, atTime + 0.015);
    const gTail = c.createGain();
    gTail.gain.setValueAtTime(volume * 0.16, atTime + 0.015);
    gTail.gain.exponentialRampToValueAtTime(0.0008, atTime + 0.18);
    tail.connect(lpTail);
    lpTail.connect(gTail);
    gTail.connect(target);
    tail.start(atTime + 0.015);
    tail.stop(atTime + 0.2);
  }

  playTaiko(timeOffset = 0, volume = 0.55): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    this.synthTaikoOn(c, out, c.currentTime + timeOffset, volume);
  }

  /** Plucked Japanese Koto string with bright initial harmonic transient + warm body decay */
  private synthKotoPluckOn(
    c: AudioContext,
    target: AudioNode,
    atTime: number,
    freq: number,
    volume = 0.16,
    duration = 0.52,
  ): void {
    const osc = c.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.006, atTime);
    osc.frequency.exponentialRampToValueAtTime(freq, atTime + 0.035);

    const overtone = c.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2.0, atTime);

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(5400, freq * 5.2), atTime);
    lp.frequency.exponentialRampToValueAtTime(Math.max(680, freq * 1.4), atTime + duration);

    const g = c.createGain();
    g.gain.setValueAtTime(0.0008, atTime);
    g.gain.linearRampToValueAtTime(volume, atTime + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, atTime + duration);

    const gOver = c.createGain();
    gOver.gain.setValueAtTime(volume * 0.34, atTime);
    gOver.gain.exponentialRampToValueAtTime(0.0008, atTime + duration * 0.42);

    osc.connect(lp);
    lp.connect(g);
    g.connect(target);
    overtone.connect(gOver);
    gOver.connect(target);

    osc.start(atTime);
    overtone.start(atTime);
    osc.stop(atTime + duration + 0.04);
    overtone.stop(atTime + duration * 0.45 + 0.03);
  }

  /** Ethereal Gagaku Sho bamboo-organ fifth/octave harmonic bloom */
  private synthShoChordOn(
    c: AudioContext,
    target: AudioNode,
    atTime: number,
    freqs: readonly number[],
    volume = 0.06,
    duration = 1.45,
  ): void {
    for (let i = 0; i < freqs.length; i++) {
      const o = c.createOscillator();
      o.type = i % 2 === 0 ? 'sine' : 'triangle';
      o.frequency.setValueAtTime(freqs[i], atTime);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, atTime);
      const g = c.createGain();
      const peak = volume / Math.sqrt(freqs.length);
      g.gain.setValueAtTime(0.0005, atTime);
      g.gain.linearRampToValueAtTime(peak, atTime + 0.24);
      g.gain.exponentialRampToValueAtTime(0.0005, atTime + duration);
      o.connect(lp);
      lp.connect(g);
      g.connect(target);
      o.start(atTime);
      o.stop(atTime + duration + 0.05);
    }
  }

  /** Deep ceremonial temple Bonsho bell with slightly detuned metallic partials */
  private synthBonshoGongOn(
    c: AudioContext,
    target: AudioNode,
    atTime: number,
    baseFreq = 146.83,
    volume = 0.16,
    duration = 1.9,
  ): void {
    const partials = [
      { ratio: 1.0, amp: 1.0, dec: 1.0 },
      { ratio: 2.003, amp: 0.56, dec: 0.85 },
      { ratio: 2.996, amp: 0.34, dec: 0.72 },
      { ratio: 4.18, amp: 0.2, dec: 0.54 },
      { ratio: 5.95, amp: 0.12, dec: 0.38 },
    ];
    for (const p of partials) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(baseFreq * p.ratio, atTime);
      const g = c.createGain();
      g.gain.setValueAtTime(volume * p.amp, atTime);
      g.gain.exponentialRampToValueAtTime(0.0004, atTime + duration * p.dec);
      o.connect(g);
      g.connect(target);
      o.start(atTime);
      o.stop(atTime + duration * p.dec + 0.05);
    }
  }

  playManganFanfare(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.66, 122);
    this.synthTaikoOn(c, bus, now + 0.15, 0.82, 106);

    const notes = [293.66, 329.63, 440.0, 587.33, 659.25, 880.0];
    for (let i = 0; i < notes.length; i++) {
      this.synthKotoPluckOn(c, bus, now + 0.21 + i * 0.072, notes[i], 0.17, 0.58);
    }
    this.synthShoChordOn(c, bus, now + 0.28, [293.66, 440.0, 587.33], 0.075, 1.05);
  }

  playHanemanFanfare(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    // Electric thunder crack transient
    const crack = c.createBufferSource();
    crack.buffer = this.getNoiseBuffer(c);
    const hp = c.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2400, now);
    hp.frequency.exponentialRampToValueAtTime(520, now + 0.28);
    hp.Q.setValueAtTime(1.8, now);
    const gCrack = c.createGain();
    gCrack.gain.setValueAtTime(0.32, now);
    gCrack.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    crack.connect(hp);
    hp.connect(gCrack);
    gCrack.connect(bus);
    crack.start(now);
    crack.stop(now + 0.35);

    // Sharp twin thunder taiko strikes
    this.synthTaikoOn(c, bus, now + 0.02, 0.72, 128);
    this.synthTaikoOn(c, bus, now + 0.16, 0.88, 98);

    // High-voltage soaring Miyako-bushi / Yo scale koto flash
    const notes = [329.63, 440.0, 587.33, 659.25, 880.0, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      this.synthKotoPluckOn(c, bus, now + 0.2 + i * 0.062, notes[i], 0.18, 0.62);
    }
    this.synthShoChordOn(c, bus, now + 0.26, [329.63, 440.0, 659.25, 880.0], 0.085, 1.2);
  }

  playBaimanFanfare(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    // Roaring crimson flame whoosh
    const flame = c.createBufferSource();
    flame.buffer = this.getNoiseBuffer(c);
    const lp = c.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.exponentialRampToValueAtTime(1350, now + 0.24);
    lp.Q.setValueAtTime(0.9, now);
    const gFlame = c.createGain();
    gFlame.gain.setValueAtTime(0.01, now);
    gFlame.gain.linearRampToValueAtTime(0.24, now + 0.14);
    gFlame.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    flame.connect(lp);
    lp.connect(gFlame);
    gFlame.connect(bus);
    flame.start(now);
    flame.stop(now + 0.58);

    this.synthTaikoOn(c, bus, now, 0.72, 120);
    this.synthTaikoOn(c, bus, now + 0.13, 0.84, 104);
    this.synthTaikoOn(c, bus, now + 0.27, 0.94, 94);
    this.synthBonshoGongOn(c, bus, now + 0.27, 146.83, 0.11, 1.35);

    const chord = [293.66, 440.0, 587.33, 659.25, 880.0, 1174.66];
    for (let i = 0; i < chord.length; i++) {
      this.synthKotoPluckOn(c, bus, now + 0.31 + i * 0.066, chord[i], 0.185, 0.72);
    }
    this.synthShoChordOn(c, bus, now + 0.34, [293.66, 440.0, 587.33, 659.25, 880.0], 0.095, 1.35);
  }

  playSanbaimanFanfare(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    // Ascending twin-dragon taiko cadence
    this.synthTaikoOn(c, bus, now, 0.7, 124);
    this.synthTaikoOn(c, bus, now + 0.12, 0.82, 108);
    this.synthTaikoOn(c, bus, now + 0.24, 0.94, 92);

    // Resonant Bonsho bell + luminous aurora Sho cluster
    this.synthBonshoGongOn(c, bus, now + 0.25, 164.81, 0.15, 1.75);
    this.synthShoChordOn(
      c,
      bus,
      now + 0.28,
      [293.66, 440.0, 587.33, 659.25, 880.0, 1174.66],
      0.105,
      1.65,
    );

    // Soaring 7-note dual-dragon koto cascade
    const notes = [293.66, 392.0, 440.0, 587.33, 783.99, 880.0, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      this.synthKotoPluckOn(c, bus, now + 0.3 + i * 0.064, notes[i], 0.19, 0.82);
    }
  }

  playYakumanSpecial(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    // Imperial 4-strike escalating taiko cadence
    this.synthTaikoOn(c, bus, now, 0.68, 126);
    this.synthTaikoOn(c, bus, now + 0.12, 0.8, 112);
    this.synthTaikoOn(c, bus, now + 0.24, 0.9, 98);
    this.synthTaikoOn(c, bus, now + 0.34, 1.0, 86);

    // Majestic temple Bonsho gong + shimmering Gagaku Sho aura
    this.synthBonshoGongOn(c, bus, now + 0.34, 146.83, 0.18, 2.0);
    this.synthShoChordOn(
      c,
      bus,
      now + 0.36,
      [293.66, 440.0, 587.33, 659.25, 880.0, 1174.66],
      0.115,
      1.85,
    );

    // Soaring 7-note royal Koto cascade
    const fanfare = [293.66, 440.0, 587.33, 659.25, 880.0, 1174.66, 1318.51];
    for (let i = 0; i < fanfare.length; i++) {
      this.synthKotoPluckOn(c, bus, now + 0.38 + i * 0.078, fanfare[i], 0.2, 0.88);
    }
  }

  /** Heavy calligraphic brush-stamp slam hit synchronized with Act 2 giant rank splash */
  playRankStampImpact(intensity: 1 | 2 | 3 = 2): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;
    const vol = intensity === 3 ? 0.96 : intensity === 2 ? 0.82 : 0.68;
    const pitch = intensity === 3 ? 88 : intensity === 2 ? 102 : 114;
    this.synthTaikoOn(c, bus, now, vol, pitch);
    if (intensity >= 2) {
      this.synthBonshoGongOn(c, bus, now + 0.02, intensity === 3 ? 130.81 : 164.81, 0.11, 1.15);
    }
  }

  /** Solemn heavy low-taiko resonance when the player deals into an opponent's Ron */
  playDealInImpact(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.82, 86);
    const sub = c.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(146.83, now + 0.08);
    sub.frequency.exponentialRampToValueAtTime(110.0, now + 0.72);
    const g = c.createGain();
    g.gain.setValueAtTime(0.14, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.76);
    sub.connect(g);
    g.connect(bus);
    sub.start(now + 0.08);
    sub.stop(now + 0.8);
  }

  /** Understated neutral bell cadence when two opponents resolve a hand */
  playOtherWinChime(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.38, 124);
    const notes = [440.0, 587.33];
    for (let i = 0; i < notes.length; i++) {
      const t = now + 0.05 + i * 0.09;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(notes[i], t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);
      o.connect(g);
      g.connect(bus);
      o.start(t);
      o.stop(t + 0.35);
    }
  }

  playWinCue(
    cue: 'win' | 'mangan' | 'haneman' | 'baiman' | 'sanbaiman' | 'yakuman' | 'deal_in' | 'other_win',
  ): void {
    switch (cue) {
      case 'yakuman':
        this.playYakumanSpecial();
        break;
      case 'sanbaiman':
        this.playSanbaimanFanfare();
        break;
      case 'baiman':
        this.playBaimanFanfare();
        break;
      case 'haneman':
        this.playHanemanFanfare();
        break;
      case 'mangan':
        this.playManganFanfare();
        break;
      case 'deal_in':
        this.playDealInImpact();
        break;
      case 'other_win':
        this.playOtherWinChime();
        break;
      default:
        this.playWin();
        break;
    }
  }

  setVolume(val: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(val) ? val : 0.78));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  setMuted(val: boolean, skipUnlock = false): void {
    this.muted = val;
    if (val) {
      this.stopCinematicSfx();
      if (this.masterGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(0, now);
      }
    } else {
      if (!skipUnlock && (!this.ctx || this.ctx.state === 'suspended')) {
        this.unlock();
      }
      if (this.masterGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.volume, now);
      }
    }
  }

  isMuted(): boolean {
    return this.muted;
  }
}

export const audio = new MahjongAudio();

if (typeof window !== 'undefined') {
  const onGesture = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
}

// ============================================================================
// 6b. Local User Preferences Persistence (Volume / Mute / Tempo)
// ============================================================================

export type FourPlayerRulePreset = 'mleague' | 'standard_dan';

export interface UserPrefs {
  volume: number;
  muted: boolean;
  tempo: MatchTempo;
  rulePreset?: FourPlayerRulePreset;
  playerCount?: 3 | 4;
}

const PREFS_STORAGE_KEY = 'mj4p_3d_prefs_v1';
const DEFAULT_PREFS: UserPrefs = {
  volume: 0.78,
  muted: false,
  tempo: 'normal',
  rulePreset: 'mleague',
  playerCount: 4,
};
let memoryPrefs: UserPrefs = { ...DEFAULT_PREFS };

export function normalizePrefs(raw: Partial<UserPrefs> | null | undefined): UserPrefs {
  const vol =
    typeof raw?.volume === 'number' && Number.isFinite(raw.volume)
      ? Math.max(0, Math.min(1, raw.volume))
      : DEFAULT_PREFS.volume;
  const muted = typeof raw?.muted === 'boolean' ? raw.muted : DEFAULT_PREFS.muted;
  const tempo: MatchTempo = raw?.tempo === 'fast' ? 'fast' : 'normal';
  const rulePreset: FourPlayerRulePreset =
    raw?.rulePreset === 'standard_dan' ? 'standard_dan' : 'mleague';
  const playerCount: 3 | 4 = raw?.playerCount === 3 ? 3 : 4;
  return { volume: vol, muted, tempo, rulePreset, playerCount };
}

export function loadPrefs(): UserPrefs {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        memoryPrefs = normalizePrefs(JSON.parse(raw) as Partial<UserPrefs>);
        return { ...memoryPrefs };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...memoryPrefs };
}

export function savePrefs(next: Partial<UserPrefs>): UserPrefs {
  memoryPrefs = normalizePrefs({ ...memoryPrefs, ...next });
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(memoryPrefs));
    }
  } catch {
    // ignore storage errors
  }
  return { ...memoryPrefs };
}

// ============================================================================
// 7. Local Stats Persistence (localStorage: 4p & 3p Separated)
// ============================================================================

export interface LocalStats {
  games: number;
  ranks: [number, number, number, number];
  bestScore: number;
}

export interface LocalStats3p {
  games: number;
  ranks: [number, number, number];
  bestScore: number;
}

const STORAGE_KEY = 'mj4p_3d_stats_v1';
const STORAGE_KEY_3P = 'mj3p_3d_stats_v1';
let memoryStats: LocalStats = { games: 0, ranks: [0, 0, 0, 0], bestScore: 25000 };
let memoryStats3p: LocalStats3p = { games: 0, ranks: [0, 0, 0], bestScore: 35000 };

function cloneStats(stats: LocalStats): LocalStats {
  return {
    games: stats.games,
    ranks: [stats.ranks[0], stats.ranks[1], stats.ranks[2], stats.ranks[3]],
    bestScore: stats.bestScore,
  };
}

function cloneStats3p(stats: LocalStats3p): LocalStats3p {
  return {
    games: stats.games,
    ranks: [stats.ranks[0], stats.ranks[1], stats.ranks[2]],
    bestScore: stats.bestScore,
  };
}

export function loadStats(): LocalStats {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LocalStats>;
        if (
          parsed &&
          typeof parsed.games === 'number' &&
          Number.isFinite(parsed.games) &&
          Array.isArray(parsed.ranks) &&
          parsed.ranks.length === 4
        ) {
          const r0 = Number(parsed.ranks[0]);
          const r1 = Number(parsed.ranks[1]);
          const r2 = Number(parsed.ranks[2]);
          const r3 = Number(parsed.ranks[3]);
          memoryStats = {
            games: parsed.games,
            ranks: [
              Number.isFinite(r0) ? r0 : 0,
              Number.isFinite(r1) ? r1 : 0,
              Number.isFinite(r2) ? r2 : 0,
              Number.isFinite(r3) ? r3 : 0,
            ],
            bestScore:
              typeof parsed.bestScore === 'number' && Number.isFinite(parsed.bestScore)
                ? parsed.bestScore
                : 25000,
          };
          return cloneStats(memoryStats);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return cloneStats(memoryStats);
}

export function saveStats(stats: LocalStats): void {
  memoryStats = cloneStats(stats);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryStats));
    }
  } catch {
    // ignore storage errors
  }
}

export function resetStats(): LocalStats {
  const empty: LocalStats = { games: 0, ranks: [0, 0, 0, 0], bestScore: 25000 };
  saveStats(empty);
  return cloneStats(empty);
}

export function loadStats3p(): LocalStats3p {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY_3P);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LocalStats3p>;
        if (
          parsed &&
          typeof parsed.games === 'number' &&
          Number.isFinite(parsed.games) &&
          Array.isArray(parsed.ranks) &&
          parsed.ranks.length === 3
        ) {
          const r0 = Number(parsed.ranks[0]);
          const r1 = Number(parsed.ranks[1]);
          const r2 = Number(parsed.ranks[2]);
          memoryStats3p = {
            games: parsed.games,
            ranks: [
              Number.isFinite(r0) ? r0 : 0,
              Number.isFinite(r1) ? r1 : 0,
              Number.isFinite(r2) ? r2 : 0,
            ],
            bestScore:
              typeof parsed.bestScore === 'number' && Number.isFinite(parsed.bestScore)
                ? parsed.bestScore
                : 35000,
          };
          return cloneStats3p(memoryStats3p);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return cloneStats3p(memoryStats3p);
}

export function saveStats3p(stats: LocalStats3p): void {
  memoryStats3p = cloneStats3p(stats);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY_3P, JSON.stringify(memoryStats3p));
    }
  } catch {
    // ignore storage errors
  }
}

export function resetStats3p(): LocalStats3p {
  const empty: LocalStats3p = { games: 0, ranks: [0, 0, 0], bestScore: 35000 };
  saveStats3p(empty);
  return cloneStats3p(empty);
}

export function loadStatsByMode(playerCount: 3 | 4): LocalStats | LocalStats3p {
  return playerCount === 3 ? loadStats3p() : loadStats();
}

export function resetStatsByMode(playerCount: 3 | 4): LocalStats | LocalStats3p {
  return playerCount === 3 ? resetStats3p() : resetStats();
}

export function recordGameStats3p(state: GameState, targetSeat = 0): LocalStats3p {
  const rankings = getRankings(state);
  const stats = loadStats3p();
  const next: LocalStats3p = {
    games: stats.games + 1,
    ranks: [...stats.ranks] as [number, number, number],
    bestScore: stats.bestScore,
  };
  for (let i = 0; i < rankings.length; i++) {
    if (rankings[i].seat === targetSeat) {
      const rankIdx = Math.max(0, Math.min(2, (rankings[i].rank || i + 1) - 1));
      next.ranks[rankIdx] = (next.ranks[rankIdx] || 0) + 1;
      if (rankings[i].score > next.bestScore) {
        next.bestScore = rankings[i].score;
      }
      break;
    }
  }
  saveStats3p(next);
  return next;
}

export function recordGameStats(state: GameState, targetSeat = 0): LocalStats {
  if (state.players.length === 3) {
    recordGameStats3p(state, targetSeat);
    return loadStats();
  }
  const rankings = getRankings(state);
  const stats = loadStats();
  const next: LocalStats = {
    games: stats.games + 1,
    ranks: [...stats.ranks] as [number, number, number, number],
    bestScore: stats.bestScore,
  };
  for (let i = 0; i < rankings.length; i++) {
    if (rankings[i].seat === targetSeat) {
      const rankIdx = Math.max(0, Math.min(3, (rankings[i].rank || i + 1) - 1));
      next.ranks[rankIdx] = (next.ranks[rankIdx] || 0) + 1;
      if (rankings[i].score > next.bestScore) {
        next.bestScore = rankings[i].score;
      }
      break;
    }
  }
  saveStats(next);
  return next;
}

export function recordGameStatsForState(
  state: GameState,
  targetSeat = 0,
): { playerCount: 3 | 4; stats4p: LocalStats; stats3p: LocalStats3p } {
  if (state.players.length === 3) {
    const stats3p = recordGameStats3p(state, targetSeat);
    return { playerCount: 3, stats4p: loadStats(), stats3p };
  }
  const stats4p = recordGameStats(state, targetSeat);
  return { playerCount: 4, stats4p, stats3p: loadStats3p() };
}
