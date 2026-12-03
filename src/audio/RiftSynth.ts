export class RiftSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private droneOscA: OscillatorNode | null = null;
  private droneOscB: OscillatorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private lastResizeTickAt = 0;

  get isMuted(): boolean {
    return this.muted;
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
      master.gain.value = 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Ambient binaural portal proximity drone
      const droneFilter = ctx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      droneFilter.frequency.value = 95;
      droneFilter.Q.value = 3.2;

      const droneGain = ctx.createGain();
      droneGain.gain.value = 0.0;

      const oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 55.0;

      const oscB = ctx.createOscillator();
      oscB.type = 'triangle';
      oscB.frequency.value = 55.45; // Subtle binaural beating

      oscA.connect(droneFilter);
      oscB.connect(droneFilter);
      droneFilter.connect(droneGain);
      droneGain.connect(master);

      oscA.start();
      oscB.start();

      this.droneFilter = droneFilter;
      this.droneGain = droneGain;
      this.droneOscA = oscA;
      this.droneOscB = oscB;

      // Pre-generate 1.5s white noise buffer for plasma tear crackles
      const sampleCount = Math.floor(ctx.sampleRate * 1.5);
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        channel[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.06);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) this.ensureContext();
    return this.muted;
  }

  playPortalSpawn(radius = 1.3): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Sub-bass gravitational drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    const startFreq = Math.max(85, 165 - radius * 18);
    sub.frequency.setValueAtTime(startFreq, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.42);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.45, now + 0.02);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.5);

    // Filtered plasma tear crackle
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 4.5;
      bp.frequency.setValueAtTime(1900, now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.28);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.24, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.32);
    }
  }

  playPortalResize(radius: number): void {
    const perfNow = performance.now();
    if (perfNow - this.lastResizeTickAt < 75) return;
    this.lastResizeTickAt = perfNow;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const freq = 180 + Math.min(6, radius) * 65;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + 0.06);

    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playShockwave(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Resonant LiDAR sonar ping + echo
    const ping = ctx.createOscillator();
    const pingGain = ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(980, now);
    ping.frequency.exponentialRampToValueAtTime(310, now + 0.65);

    pingGain.gain.setValueAtTime(0.001, now);
    pingGain.gain.linearRampToValueAtTime(0.32, now + 0.012);
    pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

    ping.connect(pingGain);
    pingGain.connect(this.masterGain);
    ping.start(now);
    ping.stop(now + 0.95);

    // Low kinetic pulse
    const low = ctx.createOscillator();
    const lowGain = ctx.createGain();
    low.type = 'triangle';
    low.frequency.setValueAtTime(92, now);
    low.frequency.exponentialRampToValueAtTime(28, now + 0.55);
    lowGain.gain.setValueAtTime(0.34, now);
    lowGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    low.connect(lowGain);
    lowGain.connect(this.masterGain);
    low.start(now);
    low.stop(now + 0.62);
  }

  playRealityInvert(inverted: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    const f0 = inverted ? 130 : 72;
    const f1 = inverted ? 42 : 146;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + 0.65);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(160, now + 0.65);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.38, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.75);

    if (this.droneOscA && this.droneOscB) {
      const base = inverted ? 41.2 : 55.0;
      this.droneOscA.frequency.setTargetAtTime(base, now, 0.15);
      this.droneOscB.frequency.setTargetAtTime(base + 0.45, now, 0.15);
    }
  }

  updateProximity(nearestDistance: number, portalCount: number): void {
    if (!this.ctx || !this.droneGain || !this.droneFilter || this.muted) return;
    const now = this.ctx.currentTime;
    if (portalCount === 0 || !Number.isFinite(nearestDistance)) {
      this.droneGain.gain.setTargetAtTime(0.0, now, 0.2);
      return;
    }

    const proximity = Math.max(0, 1 - Math.min(nearestDistance, 7.5) / 7.5);
    const targetGain = 0.025 + proximity * proximity * 0.16;
    const targetCutoff = 75 + proximity * 340;
    this.droneGain.gain.setTargetAtTime(targetGain, now, 0.12);
    this.droneFilter.frequency.setTargetAtTime(targetCutoff, now, 0.12);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
