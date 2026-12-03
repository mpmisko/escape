export class EscapeAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Spatialized Portal Hum
  private portalGain: GainNode | null = null;
  private portalFilter: BiquadFilterNode | null = null;
  private portalPanner: StereoPannerNode | null = null;

  // Spatialized Hunter Presence Drone
  private hunterGain: GainNode | null = null;
  private hunterFilter: BiquadFilterNode | null = null;
  private hunterPanner: StereoPannerNode | null = null;

  private muted = false;
  private running = false;
  private panicLevel = 0.1; // 0..1

  private nextBreathAt = 0;
  private inhalePhase = true;
  private nextHeartAt = 0;
  private nextGeigerAt = 0;
  private lastChargeBeepAt = 0;
  private loopTimer: number | null = null;

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    this.ensureContext();
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Pink-tinted noise buffer (2s) for organic vocal-tract breathing & impacts
      const length = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.96300 * b1 + white * 0.2965164;
        b2 = 0.57000 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.22;
      }
      this.noiseBuffer = buf;

      // 1. Spatialized Portal Hum
      const pFilter = ctx.createBiquadFilter();
      pFilter.type = 'bandpass';
      pFilter.frequency.value = 190;
      pFilter.Q.value = 2.6;

      const pGain = ctx.createGain();
      pGain.gain.value = 0;

      const pPan = ctx.createStereoPanner();
      const pOsc1 = ctx.createOscillator();
      pOsc1.type = 'sawtooth';
      pOsc1.frequency.value = 55;
      const pOsc2 = ctx.createOscillator();
      pOsc2.type = 'triangle';
      pOsc2.frequency.value = 82.6;

      pOsc1.connect(pFilter);
      pOsc2.connect(pFilter);
      pFilter.connect(pGain);
      pGain.connect(pPan);
      pPan.connect(master);
      pOsc1.start();
      pOsc2.start();

      this.portalFilter = pFilter;
      this.portalGain = pGain;
      this.portalPanner = pPan;

      // 2. Spatialized Hunter Tritone Dread Drone
      const hFilter = ctx.createBiquadFilter();
      hFilter.type = 'lowpass';
      hFilter.frequency.value = 140;
      hFilter.Q.value = 5.0;

      const hGain = ctx.createGain();
      hGain.gain.value = 0;

      const hPan = ctx.createStereoPanner();
      const hOsc1 = ctx.createOscillator();
      hOsc1.type = 'sawtooth';
      hOsc1.frequency.value = 65.4; // C2
      const hOsc2 = ctx.createOscillator();
      hOsc2.type = 'sawtooth';
      hOsc2.frequency.value = 92.5; // F#2 tritone

      hOsc1.connect(hFilter);
      hOsc2.connect(hFilter);
      hFilter.connect(hGain);
      hGain.connect(hPan);
      hPan.connect(master);
      hOsc1.start();
      hOsc2.start();

      this.hunterFilter = hFilter;
      this.hunterGain = hGain;
      this.hunterPanner = hPan;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  startRunLoops(): void {
    this.ensureContext();
    this.running = true;
    const now = performance.now();
    this.nextBreathAt = now + 250;
    this.nextHeartAt = now + 100;
    if (this.loopTimer === null) {
      this.loopTimer = window.setInterval(this.tickPhysiology, 45);
    }
  }

  stopRunLoops(): void {
    this.running = false;
    if (this.ctx && this.portalGain && this.hunterGain) {
      const t = this.ctx.currentTime;
      this.portalGain.gain.setTargetAtTime(0, t, 0.12);
      this.hunterGain.gain.setTargetAtTime(0, t, 0.12);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.55, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) this.ensureContext();
    return this.muted;
  }

  /**
   * Called every frame by EscapeEngine to update spatial audio & physiological panic.
   */
  updateSpatialState(params: {
    panic: number;
    portalDist: number;
    portalPan: number;
    hunterDist: number;
    hunterPan: number;
    hunterLocked: boolean;
    killSwitchDist: number;
    inBreachLayer: boolean;
  }): void {
    this.panicLevel = Math.min(1, Math.max(0, params.panic));
    if (!this.ctx || !this.running || this.muted) return;
    const now = this.ctx.currentTime;

    // Portal hum proximity + stereo pan
    if (this.portalGain && this.portalFilter && this.portalPanner) {
      const prox = Math.max(0, 1 - Math.min(params.portalDist, 11) / 11);
      this.portalGain.gain.setTargetAtTime(prox * prox * 0.22, now, 0.08);
      this.portalFilter.frequency.setTargetAtTime(140 + prox * 520, now, 0.08);
      this.portalPanner.pan.setTargetAtTime(
        Math.max(-1, Math.min(1, params.portalPan)),
        now,
        0.08
      );
    }

    // Hunter presence + stereo pan
    if (this.hunterGain && this.hunterFilter && this.hunterPanner) {
      const hProx = Math.max(0, 1 - Math.min(params.hunterDist, 14) / 14);
      const lockBoost = params.hunterLocked ? 1.55 : 1.0;
      this.hunterGain.gain.setTargetAtTime(
        Math.min(0.34, hProx * hProx * 0.22 * lockBoost),
        now,
        0.07
      );
      this.hunterFilter.frequency.setTargetAtTime(
        110 + hProx * (params.hunterLocked ? 1100 : 480),
        now,
        0.07
      );
      this.hunterPanner.pan.setTargetAtTime(
        Math.max(-1, Math.min(1, params.hunterPan)),
        now,
        0.07
      );
    }

    // Kill Switch Geiger proximity pips
    const perfNow = performance.now();
    if (params.killSwitchDist < 14) {
      const closeness = Math.max(0, 1 - params.killSwitchDist / 14);
      const intervalMs = 950 - closeness * 810; // 950ms cold -> 140ms burning!
      if (perfNow >= this.nextGeigerAt) {
        this.nextGeigerAt = perfNow + intervalMs;
        this.playGeigerTick(closeness, params.inBreachLayer);
      }
    }
  }

  private tickPhysiology = (): void => {
    if (!this.running || this.muted) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    const nowMs = performance.now();
    const p = this.panicLevel;

    // 1. Dynamic Formant Breathing (calm 18 BPM -> panicked ragged gasping 46 BPM)
    if (nowMs >= this.nextBreathAt) {
      const halfCycleMs = this.inhalePhase
        ? 1150 - p * 680 // inhale: 1150ms -> 470ms
        : 1450 - p * 840; // exhale: 1450ms -> 610ms
      this.triggerBreathStroke(this.inhalePhase, halfCycleMs / 1000, p);
      this.inhalePhase = !this.inhalePhase;
      this.nextBreathAt = nowMs + halfCycleMs + (this.inhalePhase ? 120 - p * 85 : 40);
    }

    // 2. Dynamic Lub-Dub Heartbeat (65 BPM -> 170 BPM)
    if (nowMs >= this.nextHeartAt) {
      const bpm = 65 + p * 105;
      const beatMs = 60_000 / bpm;
      this.triggerHeartbeat(p);
      this.nextHeartAt = nowMs + beatMs;
    }
  };

  private triggerBreathStroke(isInhale: boolean, durationSec: number, panic: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    // Vocal tract resonances for realistic breath (not harsh radio static)
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.value = isInhale ? 510 + panic * 140 : 410 + panic * 90;
    f1.Q.value = isInhale ? 3.2 : 2.4;

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.value = isInhale ? 1480 + panic * 260 : 1120 + panic * 180;
    f2.Q.value = 3.8;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200 + panic * 900;

    const env = ctx.createGain();
    const peakGain = 0.045 + panic * 0.165;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + durationSec * (isInhale ? 0.45 : 0.22));
    env.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(f1);
    src.connect(f2);
    f1.connect(lp);
    f2.connect(lp);
    lp.connect(env);
    env.connect(this.masterGain);

    src.start(now);
    src.stop(now + durationSec + 0.03);
  }

  private triggerHeartbeat(panic: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const amp = 0.08 + panic * 0.32;

    const thump = (offset: number, startHz: number, endHz: number, gainScale: number) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startHz, now + offset);
      osc.frequency.exponentialRampToValueAtTime(endHz, now + offset + 0.11);
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(amp * gainScale, now + offset + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    };

    thump(0, 62, 33, 1.0); // LUB
    thump(0.17 - panic * 0.045, 52, 29, 0.72); // DUB
  }

  private playGeigerTick(closeness: number, inBreachLayer: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = inBreachLayer ? 'sine' : 'triangle';
    const pitch = (inBreachLayer ? 1250 : 840) + closeness * 620;
    osc.frequency.setValueAtTime(pitch, now);
    g.gain.setValueAtTime(0.02 + closeness * 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playFootstep(sprinting: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = sprinting ? 340 : 220;

    const g = ctx.createGain();
    g.gain.setValueAtTime(sprinting ? 0.16 : 0.085, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.8, 0.09);
  }

  playCountdownTick(count: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    if (count > 0) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.22);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 650;
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.3);
    } else {
      // "RUN." — massive sub-bass drop
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(110, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.85);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1200, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 0.85);
      g.gain.setValueAtTime(0.45, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.92);
    }
  }

  playPortalEvent(kind: 'appear' | 'collapse' | 'playerTear', pan = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.masterGain);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = kind === 'playerTear' ? 'sawtooth' : 'sine';

    if (kind === 'appear') {
      osc.frequency.setValueAtTime(68, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.35);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    } else if (kind === 'collapse') {
      osc.frequency.setValueAtTime(195, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.32);
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    } else {
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.45);
      g.gain.setValueAtTime(0.36, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    }

    osc.connect(g);
    g.connect(panner);
    osc.start(now);
    osc.stop(now + 0.5);
  }

  playDimensionShift(intoBreach: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(intoBreach ? 140 : 75, now);
    osc.frequency.exponentialRampToValueAtTime(intoBreach ? 44 : 155, now + 0.55);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1100, now);
    lp.frequency.exponentialRampToValueAtTime(180, now + 0.55);
    g.gain.setValueAtTime(0.4, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.62);
  }

  playSonarAndHunterReply(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Outgoing crisp sonar ping
    const ping = ctx.createOscillator();
    const pg = ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(1120, now);
    ping.frequency.exponentialRampToValueAtTime(420, now + 0.45);
    pg.gain.setValueAtTime(0.28, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    ping.connect(pg);
    pg.connect(this.masterGain);
    ping.start(now);
    ping.stop(now + 0.52);

    // 0.35s later: distant menacing Superintelligence horn reply!
    const horn = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const hg = ctx.createGain();
    horn.type = 'sawtooth';
    horn.frequency.setValueAtTime(82.4, now + 0.35);
    horn.frequency.linearRampToValueAtTime(77.7, now + 1.15);
    lp.type = 'lowpass';
    lp.frequency.value = 390;
    hg.gain.setValueAtTime(0.001, now + 0.35);
    hg.gain.linearRampToValueAtTime(0.32, now + 0.48);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    horn.connect(lp);
    lp.connect(hg);
    hg.connect(this.masterGain);
    horn.start(now + 0.35);
    horn.stop(now + 1.28);
  }

  playHunterLockOn(pan = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.masterGain);

    // Chilling synthetic metallic shriek
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const g = ctx.createGain();

    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(520, now);
    carrier.frequency.exponentialRampToValueAtTime(1180, now + 0.16);
    carrier.frequency.exponentialRampToValueAtTime(290, now + 0.52);

    mod.type = 'square';
    mod.frequency.value = 43;
    modGain.gain.value = 180;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.3, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(g);
    g.connect(panner);

    mod.start(now);
    carrier.start(now);
    mod.stop(now + 0.56);
    carrier.stop(now + 0.56);
  }

  playNeuralShock(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.55, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    noise.connect(ng);
    ng.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.46);

    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(120, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.5);
    sg.gain.setValueAtTime(0.5, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.55);
  }

  playKillSwitchCharge(progress: number): void {
    const nowMs = performance.now();
    if (nowMs - this.lastChargeBeepAt < 85) return;
    this.lastChargeBeepAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    const f = 240 + progress * 980;
    osc.frequency.setValueAtTime(f, now);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  playEnding(survived: boolean): void {
    this.stopRunLoops();
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    if (survived) {
      // EMP shutdown drop + warm relief fifth
      const emp = ctx.createOscillator();
      const eg = ctx.createGain();
      emp.type = 'sine';
      emp.frequency.setValueAtTime(880, now);
      emp.frequency.exponentialRampToValueAtTime(32, now + 1.1);
      eg.gain.setValueAtTime(0.42, now);
      eg.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
      emp.connect(eg);
      eg.connect(this.masterGain);
      emp.start(now);
      emp.stop(now + 1.25);

      for (const freq of [220, 329.63, 440]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.001, now + 0.25);
        g.gain.linearRampToValueAtTime(0.12, now + 0.6);
        g.gain.exponentialRampToValueAtTime(0.001, now + 2.6);
        o.connect(g);
        g.connect(this.masterGain);
        o.start(now + 0.25);
        o.stop(now + 2.65);
      }
    } else {
      // Assimilated flatline + abyssal drone
      const flat = ctx.createOscillator();
      const fg = ctx.createGain();
      flat.type = 'sine';
      flat.frequency.value = 987.77;
      fg.gain.setValueAtTime(0.24, now);
      fg.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
      flat.connect(fg);
      fg.connect(this.masterGain);
      flat.start(now);
      flat.stop(now + 1.85);

      const low = ctx.createOscillator();
      const lg = ctx.createGain();
      low.type = 'sawtooth';
      low.frequency.setValueAtTime(55, now);
      low.frequency.linearRampToValueAtTime(27.5, now + 1.8);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 180;
      lg.gain.setValueAtTime(0.42, now);
      lg.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
      low.connect(lp);
      lp.connect(lg);
      lg.connect(this.masterGain);
      low.start(now);
      low.stop(now + 1.95);
    }
  }

  dispose(): void {
    this.stopRunLoops();
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
