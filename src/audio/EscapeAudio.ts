export class EscapeAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Eerie Generative Soundtrack Bus
  private musicBus: GainNode | null = null;
  private musicStarted = false;
  private musicTimer: number | null = null;
  private chordStep = 0;
  private nextPadAt = 0;
  private nextMotifAt = 0;
  private nextPulseAt = 0;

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
  private panicLevel = 0.08;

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
      master.gain.value = 0.62;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Build lush 3.8-second stereo dark-cathedral ConvolverNode impulse response
      const irLen = Math.floor(ctx.sampleRate * 3.8);
      const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const chData = irBuf.getChannelData(ch);
        let lpState = 0;
        for (let i = 0; i < irLen; i++) {
          const t = i / irLen;
          const decay = Math.pow(1 - t, 2.8);
          const raw = (Math.random() * 2 - 1) * decay;
          // Damp high frequencies progressively for a dark, cavernous hall
          lpState += (raw - lpState) * (0.28 - t * 0.2);
          chData[i] = lpState * 0.55;
        }
      }
      const convolver = ctx.createConvolver();
      convolver.buffer = irBuf;

      // Music bus (dry + deep wet reverb)
      const musicBus = ctx.createGain();
      musicBus.gain.value = 0.52;
      const musicDry = ctx.createGain();
      musicDry.gain.value = 0.42;
      const musicWet = ctx.createGain();
      musicWet.gain.value = 0.78;

      musicBus.connect(musicDry);
      musicDry.connect(master);
      musicBus.connect(convolver);
      convolver.connect(musicWet);
      musicWet.connect(master);
      this.musicBus = musicBus;

      // Pink-tinted noise buffer (2s) for organic vocal-tract breathing & footsteps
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
      hOsc1.frequency.value = 65.4;
      const hOsc2 = ctx.createOscillator();
      hOsc2.type = 'sawtooth';
      hOsc2.frequency.value = 92.5;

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

  /**
   * Starts the continuous haunting 2035 sci-fi horror score (plays across intro, countdown, and chase).
   */
  startEerieMusic(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.musicBus || this.musicStarted) return;
    this.musicStarted = true;

    const now = ctx.currentTime;

    // Continuous sub-abyssal bowed cello drone (C1 = 32.7Hz + C2 = 65.41Hz with slow pitch drift)
    const subLp = ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 145;
    subLp.Q.value = 1.8;

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.24, now + 4.5);

    const drone1 = ctx.createOscillator();
    drone1.type = 'sawtooth';
    drone1.frequency.value = 32.703; // C1

    const drone2 = ctx.createOscillator();
    drone2.type = 'sawtooth';
    drone2.frequency.value = 65.58; // Slightly detuned C2

    // Ultra-slow tape warble LFO on pitch for unsettling organic drift
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.11;
    lfoGain.gain.value = 0.55;
    lfo.connect(lfoGain);
    lfoGain.connect(drone2.frequency);

    drone1.connect(subLp);
    drone2.connect(subLp);
    subLp.connect(subGain);
    subGain.connect(this.musicBus);

    drone1.start(now);
    drone2.start(now);
    lfo.start(now);

    const perfNow = performance.now();
    this.nextPadAt = perfNow + 300;
    this.nextMotifAt = perfNow + 2600;
    this.nextPulseAt = perfNow + 1000;

    if (this.musicTimer === null) {
      this.musicTimer = window.setInterval(this.tickMusicSequencer, 180);
    }
  }

  private tickMusicSequencer = (): void => {
    if (this.muted || !this.ctx || !this.musicBus || this.ctx.state !== 'running') return;
    const nowMs = performance.now();

    // Dark Phrygian / Harmonic-Minor chord progression (C Phrygian: C, Db, Eb, G, Ab, B)
    const CHORDS: number[][] = [
      [130.81, 196.00, 207.65], // C3, G3, Ab3 (minor-second cluster — instant chills!)
      [138.59, 196.00, 261.63], // Db3, G3, C4 (tritone + major 7th tension)
      [110.00, 164.81, 207.65], // A2, E3, Ab3 (uncanny major-minor shadow)
      [130.81, 155.56, 246.94], // C3, Eb3, B3 (bleak minor-major7 noir)
    ];

    // 1. Slow swelling glass/choir pad every ~6.8 seconds
    if (nowMs >= this.nextPadAt) {
      const chord = CHORDS[this.chordStep % CHORDS.length];
      this.chordStep++;
      this.spawnEeriePadChord(chord, 7.6);
      this.nextPadAt = nowMs + 6600;
    }

    // 2. Haunting pitch-bent "bowed glass / alien theremin" high motif every 4.8–7.5 seconds
    if (nowMs >= this.nextMotifAt) {
      this.spawnGhostlyMotif();
      this.nextMotifAt = nowMs + 4800 + Math.random() * 2800;
    }

    // 3. Subtle dark analog synth tension pulse during active chase when panic rises
    if (this.running && this.panicLevel > 0.28 && nowMs >= this.nextPulseAt) {
      this.spawnDarkBassPulse(this.panicLevel);
      const stepMs = 460 - this.panicLevel * 180;
      this.nextPulseAt = nowMs + stepMs;
    }
  };

  private spawnEeriePadChord(freqs: number[], duration: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(320, now);
    lp.frequency.linearRampToValueAtTime(780, now + duration * 0.45);
    lp.frequency.linearRampToValueAtTime(260, now + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.11, now + duration * 0.42);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.5;

    lp.connect(env);
    env.connect(pan);
    pan.connect(this.musicBus);

    for (const f of freqs) {
      const oscA = ctx.createOscillator();
      oscA.type = 'triangle';
      oscA.frequency.value = f * 0.998;

      const oscB = ctx.createOscillator();
      oscB.type = 'sawtooth';
      oscB.frequency.value = f * 1.003;

      const bScale = ctx.createGain();
      bScale.gain.value = 0.35;

      oscA.connect(lp);
      oscB.connect(bScale);
      bScale.connect(lp);

      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + duration + 0.05);
      oscB.stop(now + duration + 0.05);
    }
  }

  /**
   * High, lonely, microtonally gliding glass-harmonica / bowed-metal note echoing in stereo reverb.
   */
  private spawnGhostlyMotif(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const now = ctx.currentTime;

    // Phrygian upper register notes: C5, Db5, G4, Ab4, B4, Eb5
    const PAIRS: Array<[number, number]> = [
      [523.25, 493.88], // C5 -> B4
      [415.30, 392.00], // Ab4 -> G4
      [554.37, 523.25], // Db5 -> C5
      [622.25, 554.37], // Eb5 -> Db5
      [392.00, 415.30], // G4 -> Ab4
    ];
    const [fStart, fEnd] = PAIRS[Math.floor(Math.random() * PAIRS.length)];
    const dur = 3.6 + Math.random() * 1.4;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(fEnd, now + dur * 0.78);

    // Subtle eerie vibrato
    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.frequency.value = 5.2;
    vibGain.gain.value = 3.4;
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.085, now + 0.9);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 1.3;

    osc.connect(env);
    env.connect(pan);
    pan.connect(this.musicBus);

    osc.start(now);
    vib.start(now);
    osc.stop(now + dur + 0.05);
    vib.stop(now + dur + 0.05);
  }

  private spawnDarkBassPulse(panic: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.value = Math.random() < 0.2 ? 69.3 : 65.41; // C2 with occasional Db2
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(180 + panic * 420, now);
    lp.frequency.exponentialRampToValueAtTime(90, now + 0.24);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.06 + panic * 0.1, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.musicBus);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  /** Eerie sting when "Remember: you are not alone." appears in the intro */
  playStorySting(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.musicBus) return;
    const now = ctx.currentTime;

    for (const [f0, f1] of [
      [261.63, 246.94],
      [370.0, 415.3],
    ]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0, now);
      o.frequency.linearRampToValueAtTime(f1, now + 2.4);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 620;

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);

      o.connect(lp);
      lp.connect(g);
      g.connect(this.musicBus);
      o.start(now);
      o.stop(now + 2.85);
    }
  }

  startRunLoops(): void {
    this.startEerieMusic();
    this.running = true;
    if (this.ctx && this.musicBus) {
      this.musicBus.gain.setTargetAtTime(0.4, this.ctx.currentTime, 0.8);
    }
    const now = performance.now();
    this.nextBreathAt = now + 900;
    this.nextHeartAt = now + 600;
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
      if (this.musicBus) {
        this.musicBus.gain.setTargetAtTime(0.5, t, 0.8);
      }
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted && !this.musicStarted) {
      this.startEerieMusic();
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.62, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) this.ensureContext();
    return this.muted;
  }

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

    const perfNow = performance.now();
    if (params.killSwitchDist < 14) {
      const closeness = Math.max(0, 1 - params.killSwitchDist / 14);
      const intervalMs = 950 - closeness * 810;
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

    if (nowMs >= this.nextBreathAt) {
      const halfCycleMs = this.inhalePhase
        ? 1350 - p * 840
        : 1700 - p * 1050;
      this.triggerBreathStroke(this.inhalePhase, halfCycleMs / 1000, p);
      this.inhalePhase = !this.inhalePhase;
      this.nextBreathAt = nowMs + halfCycleMs + (this.inhalePhase ? 160 - p * 110 : 50);
    }

    if (nowMs >= this.nextHeartAt) {
      const bpm = 58 + p * 112;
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
    lp.frequency.value = 2100 + panic * 900;

    const env = ctx.createGain();
    const peakGain = 0.032 + panic * 0.165;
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
    const amp = 0.055 + panic * 0.32;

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

    thump(0, 60, 32, 1.0);
    thump(0.18 - panic * 0.045, 50, 28, 0.72);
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
    g.gain.setValueAtTime(0.018 + closeness * 0.075, now);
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
    lp.frequency.value = sprinting ? 340 : 210;

    const g = ctx.createGain();
    g.gain.setValueAtTime(sprinting ? 0.15 : 0.075, now);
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
    const dest = this.musicBus ?? this.masterGain;

    if (count > 0) {
      // Slow, ominous submarine-like dread pulse into the cathedral reverb
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const baseHz = 130.81 + (5 - Math.min(5, count)) * 12;
      osc.frequency.setValueAtTime(baseHz, now);
      osc.frequency.exponentialRampToValueAtTime(65.41, now + 0.75);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.9);
    } else {
      // "RUN." — deep tectonic Braaam
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(98, now);
      osc.frequency.exponentialRampToValueAtTime(32.7, now + 1.2);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(950, now);
      lp.frequency.exponentialRampToValueAtTime(130, now + 1.2);
      g.gain.setValueAtTime(0.42, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
      osc.connect(lp);
      lp.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 1.35);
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
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    } else if (kind === 'collapse') {
      osc.frequency.setValueAtTime(195, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.32);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    } else {
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.45);
      g.gain.setValueAtTime(0.34, now);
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
    g.gain.setValueAtTime(0.38, now);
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

    const ping = ctx.createOscillator();
    const pg = ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(1120, now);
    ping.frequency.exponentialRampToValueAtTime(420, now + 0.45);
    pg.gain.setValueAtTime(0.26, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    ping.connect(pg);
    pg.connect(this.musicBus ?? this.masterGain);
    ping.start(now);
    ping.stop(now + 0.52);

    const horn = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const hg = ctx.createGain();
    horn.type = 'sawtooth';
    horn.frequency.setValueAtTime(82.4, now + 0.38);
    horn.frequency.linearRampToValueAtTime(77.7, now + 1.25);
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    hg.gain.setValueAtTime(0.001, now + 0.38);
    hg.gain.linearRampToValueAtTime(0.3, now + 0.52);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 1.35);

    horn.connect(lp);
    lp.connect(hg);
    hg.connect(this.musicBus ?? this.masterGain);
    horn.start(now + 0.38);
    horn.stop(now + 1.38);
  }

  playHunterLockOn(pan = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.masterGain);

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
    g.gain.linearRampToValueAtTime(0.28, now + 0.03);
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
    ng.gain.setValueAtTime(0.5, now);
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
    sg.gain.setValueAtTime(0.48, now);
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
    g.gain.setValueAtTime(0.15, now);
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
        g.connect(this.musicBus ?? this.masterGain);
        o.start(now + 0.25);
        o.stop(now + 2.65);
      }
    } else {
      const flat = ctx.createOscillator();
      const fg = ctx.createGain();
      flat.type = 'sine';
      flat.frequency.value = 987.77;
      fg.gain.setValueAtTime(0.22, now);
      fg.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
      flat.connect(fg);
      fg.connect(this.masterGain);
      flat.start(now);
      flat.stop(now + 1.85);
    }
  }

  dispose(): void {
    this.stopRunLoops();
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
