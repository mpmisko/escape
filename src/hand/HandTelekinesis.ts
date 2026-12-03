import type { HandLandmarker } from '@mediapipe/tasks-vision';

export interface HandTelekinesisCallbacks {
  onMoveCursor: (normX: number, normY: number) => void;
  onPinchStart: (normX: number, normY: number) => void;
  onPinchScale: (radiusMeters: number) => void;
  onPinchEnd: () => void;
  onPalmShockwave: () => void;
  onStatusChange?: (status: string) => void;
}

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class HandTelekinesis {
  private landmarker: HandLandmarker | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private overlayCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private active = false;

  private isPinching = false;
  private pinchStartY = 0.5;
  private wasFistClosed = false;
  private lastShockwaveAt = 0;
  private lastCursorUpdateAt = 0;

  private readonly callbacks: HandTelekinesisCallbacks;

  constructor(callbacks: HandTelekinesisCallbacks) {
    this.callbacks = callbacks;
  }

  get isRunning(): boolean {
    return this.active;
  }

  async start(previewCanvas: HTMLCanvasElement): Promise<void> {
    if (this.active) return;
    this.overlayCanvas = previewCanvas;
    this.callbacks.onStatusChange?.('LOADING VISION WASM...');

    const vision = await import('@mediapipe/tasks-vision');
    const fileset = await vision.FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm'
    );

    this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });

    this.callbacks.onStatusChange?.('REQUESTING CAMERA...');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    });
    this.stream = stream;

    const video = document.createElement('video');
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    this.video = video;

    this.active = true;
    this.callbacks.onStatusChange?.('TELEKINESIS ONLINE // PINCH TO TEAR');
    this.loop();
  }

  private loop = (): void => {
    if (!this.active || !this.video || !this.landmarker || !this.overlayCanvas) return;

    const canvas = this.overlayCanvas;
    const ctx = canvas.getContext('2d');
    if (ctx && this.video.readyState >= 2) {
      const w = canvas.width;
      const h = canvas.height;

      // Draw mirrored dimmed camera feed
      ctx.save();
      ctx.clearRect(0, 0, w, h);
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.globalAlpha = 0.42;
      ctx.drawImage(this.video, 0, 0, w, h);
      ctx.restore();

      const nowMs = performance.now();
      const result = this.landmarker.detectForVideo(this.video, nowMs);
      const hands = result.landmarks ?? [];

      // Draw tactical skeleton overlay
      for (let hi = 0; hi < hands.length; hi++) {
        const lm = hands[hi];
        ctx.strokeStyle = this.isPinching ? '#ff3366' : '#00f5d4';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          const pa = lm[a];
          const pb = lm[b];
          ctx.moveTo((1 - pa.x) * w, pa.y * h);
          ctx.lineTo((1 - pb.x) * w, pb.y * h);
        }
        ctx.stroke();

        // Highlight thumb + index tips
        for (const idx of [4, 8]) {
          const pt = lm[idx];
          ctx.fillStyle = idx === 8 ? '#ffffff' : '#00f5d4';
          ctx.beginPath();
          ctx.arc((1 - pt.x) * w, pt.y * h, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (hands.length > 0) {
        const primary = hands[0];
        const thumb = primary[4];
        const index = primary[8];
        const wrist = primary[0];

        // Mirrored normalized screen coordinates
        const normX = Math.min(0.98, Math.max(0.02, 1 - index.x));
        const normY = Math.min(0.98, Math.max(0.02, index.y));

        if (nowMs - this.lastCursorUpdateAt > 50) {
          this.lastCursorUpdateAt = nowMs;
          this.callbacks.onMoveCursor(normX, normY);
        }

        const pinchDist = Math.hypot(thumb.x - index.x, thumb.y - index.y);
        if (!this.isPinching && pinchDist < 0.052) {
          this.isPinching = true;
          this.pinchStartY = normY;
          this.callbacks.onPinchStart(normX, normY);
          this.callbacks.onStatusChange?.('RIFT LOCKED // SPREAD HANDS TO SCALE');
        } else if (this.isPinching && pinchDist > 0.082) {
          this.isPinching = false;
          this.callbacks.onPinchEnd();
          this.callbacks.onStatusChange?.('TELEKINESIS ONLINE // PINCH TO TEAR');
        }

        if (this.isPinching) {
          if (hands.length >= 2) {
            // Two-hand spread distance controls portal radius directly!
            const otherIndex = hands[1][8];
            const span = Math.hypot(
              (1 - index.x) - (1 - otherIndex.x),
              index.y - otherIndex.y
            );
            ctx.strokeStyle = '#ffbe0b';
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo((1 - index.x) * w, index.y * h);
            ctx.lineTo((1 - otherIndex.x) * w, otherIndex.y * h);
            ctx.stroke();
            ctx.setLineDash([]);

            const radius = Math.min(5.8, Math.max(0.4, span * 7.2));
            this.callbacks.onPinchScale(radius);
          } else {
            // Single-hand vertical lift scales radius smoothly
            const lift = this.pinchStartY - normY;
            const radius = Math.min(4.8, Math.max(0.45, 1.05 + lift * 4.5));
            this.callbacks.onPinchScale(radius);
          }
        } else {
          // Fist-to-open-palm snap triggers 3D LiDAR shockwave!
          const tips = [8, 12, 16, 20];
          let avgOpen = 0;
          for (const ti of tips) {
            avgOpen += Math.hypot(primary[ti].x - wrist.x, primary[ti].y - wrist.y);
          }
          avgOpen /= tips.length;

          if (avgOpen < 0.17) {
            this.wasFistClosed = true;
          } else if (
            this.wasFistClosed &&
            avgOpen > 0.34 &&
            nowMs - this.lastShockwaveAt > 1400
          ) {
            this.wasFistClosed = false;
            this.lastShockwaveAt = nowMs;
            this.callbacks.onPalmShockwave();
            this.callbacks.onStatusChange?.('SONAR WAVE DEPLOYED');
          }
        }
      }
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  stop(): void {
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.isPinching) {
      this.isPinching = false;
      this.callbacks.onPinchEnd();
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.callbacks.onStatusChange?.('TELEKINESIS STANDBY');
  }
}
