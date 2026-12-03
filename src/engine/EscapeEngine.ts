import * as THREE from 'three';
import {
  GaussianSplat,
  SplatRuntime,
  type SplatBounds,
  type SplatDepthPass,
} from '@useblurry/sdk';
import { EscapeAudio } from '../audio/EscapeAudio';
import {
  BREACH_LAYER_GRADE,
  ESCAPE_SECTORS,
  SURFACE_GRID_GRADE,
  type EscapeSector,
} from '../data/sectors';
import {
  HunterSwarm,
  KillSwitchNode,
  createSharedEntityContext,
  type SharedEntityUniformContext,
} from '../entities/EscapeEntities';
import {
  MAX_SHADER_PORTALS,
  RIFT_COMPOSITE_FRAG,
  RIFT_COMPOSITE_VERT,
} from '../shaders/riftComposite.glsl';
import { EscapeController } from './EscapeController';
import { PortalManager } from './PortalManager';

export type GamePhase = 'briefing' | 'countdown' | 'playing' | 'victory' | 'assimilated';
export type PerformanceProfile = 'turbo' | 'balanced' | 'ultra';

export interface EscapeHudSnapshot {
  phase: GamePhase;
  countdownNumber: number; // 3, 2, 1, 0 ("RUN")
  timeRemainingSec: number;
  survivedTimeSec: number;
  inBreachLayer: boolean;
  stamina: number;
  riftCharge: number; // 0..1 (1 = ready to tear emergency portal)
  sonarReady: boolean;
  sonarRevealRemaining: number;
  killSwitchDistance: number;
  killSwitchBearingDeg: number; // Relative angle in [-180, 180] from camera forward
  canInteractKillSwitch: boolean;
  severProgress: number; // 0..1
  hunterNearestDist: number;
  hunterLocked: boolean;
  neuralIntegrity: number; // 2 = nominal, 1 = CRITICAL (next hit fatal), 0 = assimilated
  portalsShifted: number;
  worldReady: boolean;
  fps: number;
  sectorId: string;
  deathReason: 'hunter' | 'timeout' | null;
}

const TOTAL_SURVIVAL_SECONDS = 105.0;
const COUNTDOWN_TOTAL_SECONDS = 7.2; // Slow, dread-soaked 5..4..3..2..1..RUN (~1.35s per beat)
const RIFT_COOLDOWN_SECONDS = 10.5;
const SONAR_COOLDOWN_SECONDS = 7.0;

export class EscapeEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controller: EscapeController;
  readonly runtime: SplatRuntime;
  readonly portals = new PortalManager();
  readonly audio: EscapeAudio;

  private readonly entityCtx: SharedEntityUniformContext;
  private readonly hunters: HunterSwarm;
  private readonly killSwitch: KillSwitchNode;

  private depthPass: SplatDepthPass;
  private colorTarget: THREE.WebGLRenderTarget;
  private readonly postScene = new THREE.Scene();
  private readonly postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly compositeMat: THREE.ShaderMaterial;

  private worldSurface: GaussianSplat | null = null;
  private worldBreach: GaussianSplat | null = null;
  private worldEpoch = 0;
  private worldReady = false;

  private currentSector: EscapeSector = ESCAPE_SECTORS[0];
  private spawnPos = new THREE.Vector3(2.0, 2.0, 4.6);
  private arenaCenter = new THREE.Vector3(2.0, 2.0, 0.2);

  // Game state
  private phase: GamePhase = 'briefing';
  private countdownTimer = 0;
  private lastCountdownInt = -1;
  private timeRemaining = TOTAL_SURVIVAL_SECONDS;
  private survivedTime = 0;
  private inBreachLayer = false;
  private lastInsidePortalId: string | null = null;
  private lastShiftAt = 0;
  private portalsShifted = 0;

  private riftCharge = 1.0;
  private sonarCooldown = 0;
  private sonarRevealTimer = 0;
  private severProgress = 0;
  private manualInteractHeld = false;

  private neuralIntegrity = 2;
  private integrityRegenTimer = 0;
  private deathReason: 'hunter' | 'timeout' | null = null;

  private nextWildPortalAt = 0;
  private nextHunterPhaseBreachAt = 0;

  // Post-FX state
  private readonly shockwaveOrigin = new THREE.Vector3();
  private shockwaveRadius = 0;
  private shockwaveLife = 0;
  private inversionFlash = 0;
  private damageFlash = 0;
  private panicLevel = 0;

  // Performance profile (Turbo default for smooth laptop play)
  private perfProfile: PerformanceProfile = 'turbo';
  private depthScale = 0.32;
  private depthFrameSkip = 0;
  private lastCamElems = new Float32Array(16);

  private fps = 60;
  private frameCounter = 0;
  private fpsSampleAt = performance.now();
  private lastHudEmit = 0;

  private readonly timer = new THREE.Timer();
  private readonly drawSize = new THREE.Vector2();
  private readonly onHudUpdate: (snap: EscapeHudSnapshot) => void;
  private disposed = false;

  constructor(
    container: HTMLElement,
    audio: EscapeAudio,
    onHudUpdate: (snap: EscapeHudSnapshot) => void
  ) {
    this.audio = audio;
    this.onHudUpdate = onHudUpdate;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#04060a');
    this.camera = new THREE.PerspectiveCamera(68, width / height, 0.08, 900);
    this.controller = new EscapeController(this.camera, this.renderer.domElement, (sprint) =>
      this.audio.playFootstep(sprint)
    );

    this.runtime = new SplatRuntime(this.renderer, {
      autoUpdate: false,
      stochasticRendering: 'onMotion',
      downResOnMotion: true,
    });
    this.scene.add(this.runtime);
    this.scene.add(this.portals.group);

    this.entityCtx = createSharedEntityContext();
    this.hunters = new HunterSwarm(this.entityCtx);
    this.killSwitch = new KillSwitchNode(this.entityCtx);
    this.scene.add(this.hunters.group, this.killSwitch.group);

    this.renderer.getDrawingBufferSize(this.drawSize);
    const cw = Math.max(2, Math.floor(this.drawSize.x));
    const ch = Math.max(2, Math.floor(this.drawSize.y));
    const dw = Math.max(2, Math.floor(cw * this.depthScale));
    const dh = Math.max(2, Math.floor(ch * this.depthScale));

    this.depthPass = this.runtime.createDepthPass({ width: dw, height: dh });
    this.colorTarget = new THREE.WebGLRenderTarget(cw, ch, {
      depthBuffer: true,
      stencilBuffer: false,
      type: THREE.UnsignedByteType,
    });
    this.portals.setDepthBinding(this.depthPass.texture, cw, ch);
    this.entityCtx.splatDepth.value = this.depthPass.texture;
    this.entityCtx.resolution.value.set(cw, ch);

    const uPortals = this.entityCtx.portals.value;
    const uPortalColors = Array.from({ length: MAX_SHADER_PORTALS }, () => new THREE.Vector4());
    const uPortalQuats = Array.from(
      { length: MAX_SHADER_PORTALS },
      () => new THREE.Vector4(0, 0, 0, 1)
    );

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: RIFT_COMPOSITE_VERT,
      fragmentShader: RIFT_COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uColorTex: { value: this.colorTarget.texture },
        uSplatDepth: { value: this.depthPass.texture },
        uResolution: { value: new THREE.Vector2(dw, dh) },
        uTime: { value: 0 },
        uProjectionInverse: { value: new THREE.Matrix4() },
        uCameraWorld: { value: new THREE.Matrix4() },
        uCameraPos: { value: new THREE.Vector3() },
        uPortalCount: { value: 0 },
        uPortals: { value: uPortals },
        uPortalColors: { value: uPortalColors },
        uPortalQuats: { value: uPortalQuats },
        uShockwave: { value: new THREE.Vector4(0, 0, 0, 0) },
        uShockwaveLife: { value: 0 },
        uInversionFlash: { value: 0 },
        uPanic: { value: 0 },
        uDamageFlash: { value: 0 },
      },
    });

    const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    postQuad.frustumCulled = false;
    this.postScene.add(postQuad);

    this.setPerformanceProfile('turbo');
    this.loadSector(ESCAPE_SECTORS[0]);

    this.bindInputActions();
    window.addEventListener('resize', this.handleResize);
    this.renderer.setAnimationLoop(this.renderFrame);
  }

  private bindInputActions(): void {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing') return;
    if (e.button === 2) {
      this.manualInteractHeld = true;
      return;
    }
    // If already pointer-locked, Left Click tears an emergency portal in front of you!
    if (e.button === 0 && this.controller.isPointerLocked) {
      this.tryPlayerTearPortal();
    }
  };

  private onWindowPointerUp = (e: PointerEvent): void => {
    if (e.button === 2) {
      this.manualInteractHeld = false;
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.phase !== 'playing') return;
    if (e.code === 'KeyQ') {
      this.tryPlayerTearPortal();
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.trySonarPing();
    }
  };

  setManualInteractHeld(held: boolean): void {
    this.manualInteractHeld = held;
  }

  // ─── Sector Pre-Loading ─────────────────────────────────────────────────────
  loadSector(sector: EscapeSector): void {
    this.currentSector = sector;
    this.worldReady = false;
    const epoch = ++this.worldEpoch;

    if (this.worldSurface) {
      this.scene.remove(this.worldSurface);
      this.worldSurface.dispose();
      this.worldSurface = null;
    }
    if (this.worldBreach) {
      this.scene.remove(this.worldBreach);
      this.worldBreach.dispose();
      this.worldBreach = null;
    }

    this.portals.clearAll();
    this.inBreachLayer = false;

    if (sector.spawnPos && sector.arenaCenter) {
      this.spawnPos.set(...sector.spawnPos);
      this.arenaCenter.set(...sector.arenaCenter);
      this.controller.resetForArena(this.spawnPos, this.arenaCenter);
    }

    const { maskA, maskB } = this.portals.buildComplementaryMasks(false);

    const surface = new GaussianSplat(this.runtime, {
      source: {
        kind: 'blurry',
        placeId: sector.placeId,
        modelId: sector.modelId,
      },
      mask: maskA,
      colorAdjustments: SURFACE_GRID_GRADE,
      revealAnimation: true,
      onLoad: () => {
        if (epoch === this.worldEpoch) this.worldReady = true;
      },
      onBounds: (bounds: SplatBounds | null, center: THREE.Vector3 | null) => {
        if ((!bounds && !center) || epoch !== this.worldEpoch || !this.worldSurface) return;
        const localC = center ?? bounds?.center;
        if (!localC) return;

        if (!sector.spawnPos || !sector.arenaCenter) {
          this.worldSurface.updateMatrixWorld(true);
          const worldC = localC.clone().applyMatrix4(this.worldSurface.matrixWorld);
          this.arenaCenter.copy(worldC);
          this.spawnPos.set(worldC.x, worldC.y, worldC.z + 4.2);
          this.controller.resetForArena(this.spawnPos, this.arenaCenter);
        }
      },
    });
    surface.rotation.x = -Math.PI / 2;
    surface.updateMatrixWorld(true);
    surface.setOptions({ modelToPlace: surface.matrixWorld.clone() });

    const breach = new GaussianSplat(this.runtime, {
      source: {
        kind: 'blurry',
        placeId: sector.placeId,
        modelId: sector.modelId,
      },
      mask: maskB,
      colorAdjustments: BREACH_LAYER_GRADE,
      revealAnimation: false,
    });
    breach.rotation.x = -Math.PI / 2;
    breach.updateMatrixWorld(true);
    breach.setOptions({ modelToPlace: breach.matrixWorld.clone() });

    this.worldSurface = surface;
    this.worldBreach = breach;
    this.scene.add(surface, breach);
  }

  // ─── Start / Restart Survival Run ───────────────────────────────────────────
  initiateCountdown(): void {
    this.audio.startEerieMusic();
    this.portals.clearAll();
    this.inBreachLayer = false;
    this.entityCtx.playerDim.value = 0;
    this.lastInsidePortalId = null;
    this.portalsShifted = 0;

    this.timeRemaining = TOTAL_SURVIVAL_SECONDS;
    this.survivedTime = 0;
    this.riftCharge = 1.0;
    this.sonarCooldown = 0;
    this.sonarRevealTimer = 0;
    this.severProgress = 0;
    this.neuralIntegrity = 2;
    this.deathReason = null;
    this.damageFlash = 0;
    this.panicLevel = 0.05;

    this.controller.enabled = false;
    this.controller.resetForArena(this.spawnPos, this.arenaCenter);
    this.controller.pitch = -0.36; // Start looking down at the cobblestones, slowly lifting eyes!
    this.controller.requestLock();

    const ksPos = this.killSwitch.placeRandomly(this.arenaCenter, this.spawnPos.y);
    this.hunters.spawnForRun(this.arenaCenter, this.spawnPos.y, ksPos);

    // Spawn one distant eerie flickering rift down the street during the slow wake-up countdown
    this.portals.spawnPortal({
      position: new THREE.Vector3(
        this.arenaCenter.x,
        this.spawnPos.y,
        this.arenaCenter.z - 0.5
      ),
      radius: 1.4,
      hue: 0.97,
      ttlSeconds: 18.0,
    });
    this.syncMasksNow();

    this.phase = 'countdown';
    this.countdownTimer = COUNTDOWN_TOTAL_SECONDS;
    this.lastCountdownInt = 99;
  }

  private beginActivePlay(): void {
    this.phase = 'playing';
    this.controller.enabled = true;
    const elapsed = this.timer.getElapsed();
    this.nextWildPortalAt = elapsed + 6.5;
    this.nextHunterPhaseBreachAt = elapsed + 24.0;
    this.audio.startRunLoops();
  }

  tryPlayerTearPortal(): boolean {
    if (this.phase !== 'playing' || this.riftCharge < 0.999) return false;
    this.riftCharge = 0;

    const forward = new THREE.Vector3(
      -Math.sin(this.controller.yaw),
      0,
      -Math.cos(this.controller.yaw)
    ).normalize();

    const pos = this.controller.position
      .clone()
      .addScaledVector(forward, 2.35);
    pos.y = this.spawnPos.y;

    this.portals.spawnPortal({
      position: pos,
      radius: 1.5,
      hue: 0.51, // Bright cyan player-torn portal
      ttlSeconds: 10.5,
      playerCreated: true,
    });
    this.syncMasksNow();
    this.audio.playPortalEvent('playerTear', 0);
    return true;
  }

  trySonarPing(): boolean {
    if (this.phase !== 'playing' || this.sonarCooldown > 0) return false;
    this.sonarCooldown = SONAR_COOLDOWN_SECONDS;
    this.sonarRevealTimer = 4.2;

    this.shockwaveOrigin.copy(this.controller.position);
    this.shockwaveRadius = 0.2;
    this.shockwaveLife = 1.0;

    // Alert all Intelligences in your current dimension to your exact ping coordinates!
    const dim: 0 | 1 = this.inBreachLayer ? 1 : 0;
    this.hunters.alertAllInDimension(dim, this.controller.position);
    this.audio.playSonarAndHunterReply();
    return true;
  }

  setPerformanceProfile(profile: PerformanceProfile): void {
    this.perfProfile = profile;
    const parent = this.renderer.domElement.parentElement;
    const width = parent?.clientWidth || window.innerWidth;
    const height = parent?.clientHeight || window.innerHeight;

    if (profile === 'turbo') {
      this.depthScale = 0.3;
      this.renderer.setPixelRatio(1);
      this.runtime.setOptions({
        stochasticRendering: 'onMotion',
        downResOnMotion: true,
      });
      this.runtime.setQuality({
        preset: 'low',
        maxResidentSplats: 420_000,
        maxRenderedSplats: 240_000,
      });
    } else if (profile === 'balanced') {
      this.depthScale = 0.48;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));
      this.runtime.setOptions({
        stochasticRendering: 'onMotion',
        downResOnMotion: true,
      });
      this.runtime.setQuality({
        preset: 'medium',
        maxResidentSplats: 850_000,
        maxRenderedSplats: 500_000,
      });
    } else {
      this.depthScale = 0.72;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.runtime.setOptions({
        stochasticRendering: 'onMotion',
        downResOnMotion: false,
      });
      this.runtime.setQuality({ preset: 'high' });
    }

    this.renderer.setSize(width, height);
  }

  private stereoPanForWorldPoint(point: THREE.Vector3 | null): number {
    if (!point) return 0;
    const toPoint = point.clone().sub(this.camera.position);
    toPoint.y = 0;
    if (toPoint.lengthSq() < 1e-4) return 0;
    toPoint.normalize();
    const right = new THREE.Vector3(
      Math.cos(this.controller.yaw),
      0,
      -Math.sin(this.controller.yaw)
    );
    return THREE.MathUtils.clamp(right.dot(toPoint), -1, 1);
  }

  private spawnWildPortal(): void {
    // 35% chance to flicker open right near the Kill Switch so observant players spot its beacon!
    let pos: THREE.Vector3;
    if (Math.random() < 0.35) {
      const jitterAngle = Math.random() * Math.PI * 2;
      pos = this.killSwitch.position
        .clone()
        .add(new THREE.Vector3(Math.cos(jitterAngle) * 1.4, 0, Math.sin(jitterAngle) * 1.4));
    } else {
      const angle = Math.random() * Math.PI * 2;
      const dist = 3.0 + Math.random() * 6.8;
      pos = new THREE.Vector3(
        this.arenaCenter.x + Math.cos(angle) * dist,
        this.spawnPos.y,
        this.arenaCenter.z + Math.sin(angle) * dist
      );
    }

    const shape = Math.random() < 0.25 ? 'cube' : 'sphere';
    const hue = this.inBreachLayer ? 0.54 : 0.97;
    this.portals.spawnPortal({
      position: pos,
      radius: 1.25 + Math.random() * 0.45,
      shape,
      hue,
      ttlSeconds: 8.5 + Math.random() * 5.0,
    });
    this.audio.playPortalEvent('appear', this.stereoPanForWorldPoint(pos));
  }

  private syncMasksNow(): void {
    const masks = this.portals.tick(
      this.timer.getElapsed(),
      0,
      this.camera.position,
      this.inBreachLayer,
      true
    );
    if (masks) this.applyMasks(masks.maskA, masks.maskB);
  }

  private applyMasks(
    maskA: ReturnType<PortalManager['buildComplementaryMasks']>['maskA'],
    maskB: ReturnType<PortalManager['buildComplementaryMasks']>['maskB']
  ): void {
    if (this.worldSurface) {
      this.worldSurface.updateMatrixWorld(true);
      this.worldSurface.setOptions({
        mask: maskA,
        modelToPlace: this.worldSurface.matrixWorld.clone(),
      });
    }
    if (this.worldBreach) {
      this.worldBreach.updateMatrixWorld(true);
      this.worldBreach.setOptions({
        mask: maskB,
        modelToPlace: this.worldBreach.matrixWorld.clone(),
      });
    }
  }

  // ─── Main Survival Frame Loop ───────────────────────────────────────────────
  private renderFrame = (timestamp: number): void => {
    if (this.disposed) return;

    this.timer.update(timestamp);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const elapsed = this.timer.getElapsed();

    // Ultra-slow haunting camera drift on briefing screen
    if (this.phase === 'briefing') {
      this.camera.position.set(
        this.spawnPos.x + Math.sin(elapsed * 0.12) * 0.45,
        this.spawnPos.y + 0.08,
        this.spawnPos.z + Math.cos(elapsed * 0.1) * 0.3
      );
      this.camera.lookAt(this.arenaCenter);
    } else if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      // Map 7.2s -> 5, 4, 3, 2, 1, 0 ("RUN.") at ~1.3s per beat
      const beatVal = Math.max(0, Math.ceil((this.countdownTimer - 0.7) / 1.3));
      if (beatVal !== this.lastCountdownInt) {
        this.lastCountdownInt = beatVal;
        this.audio.playCountdownTick(beatVal);
      }
      // Slowly lift eyes from cobblestones (-0.36) up to street horizon (-0.02)
      const wakeProgress = THREE.MathUtils.clamp(
        1 - this.countdownTimer / COUNTDOWN_TOTAL_SECONDS,
        0,
        1
      );
      const eased = 1 - Math.pow(1 - wakeProgress, 2.2);
      this.controller.pitch = THREE.MathUtils.lerp(-0.36, -0.02, eased);
      this.controller.update(dt);

      if (this.countdownTimer <= 0) {
        this.beginActivePlay();
      }
    } else if (this.phase === 'playing') {
      this.updateActiveGameplay(dt, elapsed);
    }

    this.camera.updateMatrixWorld();

    // Advance shockwave & flashes
    if (this.shockwaveLife > 0.001) {
      this.shockwaveRadius += dt * 12.5;
      this.shockwaveLife = Math.max(0, this.shockwaveLife - dt * 0.48);
    }
    if (this.inversionFlash > 0.001) {
      this.inversionFlash = Math.max(0, this.inversionFlash - dt * 2.4);
    }
    if (this.damageFlash > 0.001) {
      this.damageFlash = Math.max(0, this.damageFlash - dt * 1.8);
    }

    // Update portals + CSG masks
    const masks = this.portals.tick(
      elapsed,
      dt,
      this.camera.position,
      this.inBreachLayer,
      false,
      (collapsedPos) => {
        if (this.phase === 'playing') {
          this.audio.playPortalEvent('collapse', this.stereoPanForWorldPoint(collapsedPos));
        }
      }
    );
    if (masks) {
      this.applyMasks(masks.maskA, masks.maskB);
    }

    // Update shared entity shader context
    this.entityCtx.cameraPos.value.copy(this.camera.position);
    this.entityCtx.time.value = elapsed;
    this.entityCtx.playerDim.value = this.inBreachLayer ? 1 : 0;

    // Resize render targets if needed
    this.renderer.getDrawingBufferSize(this.drawSize);
    const cw = Math.max(2, Math.floor(this.drawSize.x));
    const ch = Math.max(2, Math.floor(this.drawSize.y));
    const dw = Math.max(2, Math.floor(cw * this.depthScale));
    const dh = Math.max(2, Math.floor(ch * this.depthScale));

    if (this.colorTarget.width !== cw || this.colorTarget.height !== ch) {
      this.colorTarget.setSize(cw, ch);
      this.portals.setDepthBinding(this.depthPass.texture, cw, ch);
      this.entityCtx.resolution.value.set(cw, ch);
    }
    if (this.depthPass.width !== dw || this.depthPass.height !== dh) {
      this.depthPass.resize(dw, dh);
      this.compositeMat.uniforms.uResolution.value.set(dw, dh);
    }

    // 1. Update Blurry SplatRuntime
    this.renderer.setRenderTarget(null);
    this.runtime.update(this.camera, dt);

    // 2. Render fractional-scale splat depth pass
    let camMoved = false;
    const elems = this.camera.matrixWorld.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(elems[i] - this.lastCamElems[i]) > 1e-4) {
        camMoved = true;
        break;
      }
    }
    this.lastCamElems.set(elems);
    this.depthFrameSkip++;

    const shouldRenderDepth =
      this.perfProfile === 'ultra' ||
      Boolean(masks) ||
      this.shockwaveLife > 0.001 ||
      (camMoved && this.depthFrameSkip % (this.perfProfile === 'turbo' ? 2 : 1) === 0) ||
      this.depthFrameSkip % 14 === 0;

    if (shouldRenderDepth) {
      this.depthPass.render(this.camera);
    }

    // Populate portal array uniform shared by both Entity shaders and Post-Composite shader
    const u = this.compositeMat.uniforms;
    const activePortalCount = this.portals.writeShaderUniforms(
      u.uPortals.value as THREE.Vector4[],
      u.uPortalColors.value as THREE.Vector4[],
      u.uPortalQuats.value as THREE.Vector4[]
    );
    u.uPortalCount.value = activePortalCount;
    this.entityCtx.portalCount.value = activePortalCount;

    // 3. Render 3D world (Splats + Portals + Hunters + Kill Switch)
    this.renderer.setRenderTarget(this.colorTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // 4. Post-process composite
    u.uTime.value = elapsed;
    u.uProjectionInverse.value.copy(this.camera.projectionMatrixInverse);
    u.uCameraWorld.value.copy(this.camera.matrixWorld);
    u.uCameraPos.value.copy(this.camera.position);
    (u.uShockwave.value as THREE.Vector4).set(
      this.shockwaveOrigin.x,
      this.shockwaveOrigin.y,
      this.shockwaveOrigin.z,
      this.shockwaveRadius
    );
    u.uShockwaveLife.value = this.shockwaveLife;
    u.uInversionFlash.value = this.inversionFlash;
    u.uPanic.value = this.phase === 'playing' ? this.panicLevel : 0.08;
    u.uDamageFlash.value = this.damageFlash;

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);

    // FPS & HUD snapshot emit
    this.frameCounter++;
    if (timestamp - this.fpsSampleAt >= 500) {
      this.fps = Math.round((this.frameCounter * 1000) / (timestamp - this.fpsSampleAt));
      this.frameCounter = 0;
      this.fpsSampleAt = timestamp;
    }

    if (timestamp - this.lastHudEmit >= 65) {
      this.lastHudEmit = timestamp;
      this.emitHudSnapshot();
    }
  };

  private updateActiveGameplay(dt: number, elapsed: number): void {
    this.controller.update(dt);

    // Survival countdown
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    this.survivedTime += dt;
    if (this.timeRemaining <= 0) {
      this.triggerGameOver('timeout');
      return;
    }

    // Recharge Rift Capacitor & Sonar Cooldown
    this.riftCharge = Math.min(1, this.riftCharge + dt / RIFT_COOLDOWN_SECONDS);
    this.sonarCooldown = Math.max(0, this.sonarCooldown - dt);
    this.sonarRevealTimer = Math.max(0, this.sonarRevealTimer - dt);

    // Slowly recover from CRITICAL neural shock after 8.5s untouched
    if (this.neuralIntegrity === 1) {
      this.integrityRegenTimer -= dt;
      if (this.integrityRegenTimer <= 0) {
        this.neuralIntegrity = 2;
      }
    }

    // Spawn wild appearing/disappearing portals
    if (elapsed >= this.nextWildPortalAt) {
      this.nextWildPortalAt = elapsed + 3.8 + Math.random() * 2.2;
      if (this.portals.count < 4) {
        this.spawnWildPortal();
      }
    }

    // Periodic cross-dimensional Hunter phase-breach so neither dimension is permanently safe!
    if (elapsed >= this.nextHunterPhaseBreachAt) {
      this.nextHunterPhaseBreachAt = elapsed + 17.5;
      const playerDim: 0 | 1 = this.inBreachLayer ? 1 : 0;
      const offDimHunter = this.hunters.units.find((h) => h.dimension !== playerDim);
      const openPortal = this.portals.list.find((p) => !p.collapsing);
      if (offDimHunter && openPortal) {
        offDimHunter.position.copy(openPortal.position);
        this.hunters.setUnitDimension(offDimHunter, playerDim);
        offDimHunter.state = 'alert';
        offDimHunter.alertTarget.copy(this.controller.position);
        offDimHunter.alertTimer = 5.0;
        this.audio.playPortalEvent('appear', this.stereoPanForWorldPoint(openPortal.position));
      }
    }

    // Check portal walk-through dimension shift!
    if (performance.now() - this.lastShiftAt > 1100) {
      const inside = this.portals.findContainingPortal(this.controller.position);
      if (inside && this.lastInsidePortalId !== inside.id) {
        this.lastInsidePortalId = inside.id;
        this.lastShiftAt = performance.now();
        this.inBreachLayer = !this.inBreachLayer;
        this.portalsShifted++;
        this.inversionFlash = 1.0;
        this.syncMasksNow();
        this.audio.playDimensionShift(this.inBreachLayer);
      } else if (!inside) {
        this.lastInsidePortalId = null;
      }
    }

    // Kill Switch distance & Hold-E severing check (must be in Breach Layer!)
    const distToSwitch = Math.hypot(
      this.controller.position.x - this.killSwitch.position.x,
      this.controller.position.z - this.killSwitch.position.z
    );
    const canSever = this.inBreachLayer && distToSwitch < 2.7;
    const holdingSever =
      canSever && (this.controller.isHoldingInteract() || this.manualInteractHeld);

    if (holdingSever) {
      this.severProgress = Math.min(1, this.severProgress + dt / 2.6);
      this.controller.addCameraShake(dt * 0.9);
      this.hunters.forceConvergeOnKillSwitch(this.killSwitch.position);
      this.audio.playKillSwitchCharge(this.severProgress);

      if (this.severProgress >= 1.0) {
        this.triggerVictory();
        return;
      }
    } else {
      this.severProgress = Math.max(0, this.severProgress - dt * 0.35);
    }

    this.killSwitch.update(dt, elapsed, this.severProgress);

    // Update Superintelligence Hunters
    const playerDim: 0 | 1 = this.inBreachLayer ? 1 : 0;
    const hunterStats = this.hunters.update({
      dt,
      elapsed,
      survivedTime: this.survivedTime,
      playerPos: this.controller.position,
      playerDim,
      arenaCenter: this.arenaCenter,
      floorY: this.spawnPos.y,
      severingKillSwitch: holdingSever,
      onNewLockOn: (unit) => {
        this.audio.playHunterLockOn(this.stereoPanForWorldPoint(unit.position));
        this.controller.addCameraShake(0.35);
      },
      onCatchPlayer: (unit) => {
        const pushDir = this.controller.position.clone().sub(unit.position);
        pushDir.y = 0;
        if (pushDir.lengthSq() > 1e-4) pushDir.normalize();
        this.controller.applyKnockback(pushDir, 2.1);
        this.controller.addCameraShake(0.95);
        this.damageFlash = 1.0;
        this.audio.playNeuralShock();

        this.neuralIntegrity -= 1;
        this.integrityRegenTimer = 8.5;
        if (this.neuralIntegrity <= 0) {
          this.triggerGameOver('hunter');
        }
      },
    });

    // Compute physiological panic level (breathing + heartbeat + peripheral static)
    const distFear = Math.max(0, 1 - Math.min(hunterStats.nearestDist, 11) / 11);
    const lockFear = hunterStats.anyLocked ? 0.32 : 0;
    const clockFear = this.timeRemaining < 22 ? (1 - this.timeRemaining / 22) * 0.35 : 0;
    const damageFear = this.neuralIntegrity === 1 ? 0.35 : 0;
    const sprintFatigue = (1 - this.controller.stamina) * 0.25;

    const targetPanic = Math.min(
      1,
      0.12 + distFear * 0.65 + lockFear + clockFear + damageFear + sprintFatigue
    );
    this.panicLevel += (targetPanic - this.panicLevel) * Math.min(1, dt * 3.5);

    const nearestPortal = this.portals.nearestPortalInfo(this.controller.position);
    const hunterWorldPoint = hunterStats.nearestDir
      ? this.controller.position.clone().sub(hunterStats.nearestDir)
      : null;

    this.audio.updateSpatialState({
      panic: this.panicLevel,
      portalDist: nearestPortal.distance,
      portalPan: this.stereoPanForWorldPoint(nearestPortal.position),
      hunterDist: hunterStats.nearestDist,
      hunterPan: this.stereoPanForWorldPoint(hunterWorldPoint),
      hunterLocked: hunterStats.anyLocked,
      killSwitchDist: distToSwitch,
      inBreachLayer: this.inBreachLayer,
    });
  }

  private triggerVictory(): void {
    this.phase = 'victory';
    this.controller.enabled = false;
    this.controller.releaseLock();
    this.manualInteractHeld = false;

    this.shockwaveOrigin.copy(this.killSwitch.position);
    this.shockwaveRadius = 0.2;
    this.shockwaveLife = 1.0;
    this.inversionFlash = 1.0;
    this.hunters.clear();

    this.audio.playEnding(true);
    this.emitHudSnapshot();
  }

  private triggerGameOver(reason: 'hunter' | 'timeout'): void {
    this.phase = 'assimilated';
    this.deathReason = reason;
    this.controller.enabled = false;
    this.controller.releaseLock();
    this.manualInteractHeld = false;
    this.damageFlash = 1.0;

    this.audio.playEnding(false);
    this.emitHudSnapshot();
  }

  private emitHudSnapshot(): void {
    const dx = this.killSwitch.position.x - this.controller.position.x;
    const dz = this.killSwitch.position.z - this.controller.position.z;
    const killDist = Math.hypot(dx, dz);

    // Relative angle from player's facing vector (-sin(yaw), -cos(yaw)) to Kill Switch
    const targetYaw = Math.atan2(-dx, -dz);
    let relAngle = ((this.controller.yaw - targetYaw) * 180) / Math.PI;
    while (relAngle > 180) relAngle -= 360;
    while (relAngle < -180) relAngle += 360;

    let hunterNearest = Infinity;
    let hunterLocked = false;
    const playerDim: 0 | 1 = this.inBreachLayer ? 1 : 0;
    for (const u of this.hunters.units) {
      if (u.dimension !== playerDim) continue;
      const d = Math.hypot(
        u.position.x - this.controller.position.x,
        u.position.z - this.controller.position.z
      );
      if (d < hunterNearest) hunterNearest = d;
      if (u.state === 'chase') hunterLocked = true;
    }

    this.onHudUpdate({
      phase: this.phase,
      countdownNumber: Math.max(0, Math.ceil((this.countdownTimer - 0.7) / 1.3)),
      timeRemainingSec: this.timeRemaining,
      survivedTimeSec: this.survivedTime,
      inBreachLayer: this.inBreachLayer,
      stamina: this.controller.stamina,
      riftCharge: this.riftCharge,
      sonarReady: this.sonarCooldown <= 0.01,
      sonarRevealRemaining: this.sonarRevealTimer,
      killSwitchDistance: killDist,
      killSwitchBearingDeg: relAngle,
      canInteractKillSwitch: this.inBreachLayer && killDist < 2.7,
      severProgress: this.severProgress,
      hunterNearestDist: hunterNearest,
      hunterLocked,
      neuralIntegrity: this.neuralIntegrity,
      portalsShifted: this.portalsShifted,
      worldReady: this.worldReady,
      fps: this.fps,
      sectorId: this.currentSector.id,
      deathReason: this.deathReason,
    });
  }

  private handleResize = (): void => {
    this.setPerformanceProfile(this.perfProfile);
    const parent = this.renderer.domElement.parentElement;
    const width = parent?.clientWidth || window.innerWidth;
    const height = parent?.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.handleResize);

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);

    this.controller.dispose();
    this.portals.dispose();
    this.hunters.dispose();
    this.killSwitch.dispose();
    this.worldSurface?.dispose();
    this.worldBreach?.dispose();
    this.depthPass.dispose();
    this.colorTarget.dispose();
    this.compositeMat.dispose();
    this.runtime.dispose();
    this.renderer.dispose();
    canvas.remove();
  }
}
