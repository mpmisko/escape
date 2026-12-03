import * as THREE from 'three';
import {
  GaussianSplat,
  SplatRuntime,
  type SplatBounds,
  type SplatDepthPass,
} from '@useblurry/sdk';
import { EscapeAudio } from '../audio/EscapeAudio';
import { ESCAPE_SECTORS, type EscapeSector } from '../data/sectors';
import {
  HunterSwarm,
  KillSwitchNode,
  createSharedEntityContext,
  type MapIndex,
  type SharedEntityUniformContext,
} from '../entities/EscapeEntities';
import {
  MAX_SHADER_PORTALS,
  RIFT_COMPOSITE_FRAG,
  RIFT_COMPOSITE_VERT,
} from '../shaders/riftComposite.glsl';
import { EscapeController } from './EscapeController';
import {
  PortalManager,
  type MultiMapMaskSet,
  type ProjectedPortalMarker,
} from './PortalManager';

export type GamePhase = 'briefing' | 'countdown' | 'playing' | 'victory' | 'assimilated';
export type PerformanceProfile = 'turbo' | 'balanced' | 'ultra';

export interface EscapeHudSnapshot {
  phase: GamePhase;
  countdownNumber: number; // 5..1, 0 ("RUN")
  timeRemainingSec: number;
  survivedTimeSec: number;

  // Multi-map state
  startingSectorId: string;
  activeMapIndex: MapIndex;
  activeMapName: string;
  activeMapAccent: string;
  breachOnCurrentMap: boolean;
  breachMapDiscovered: boolean;
  breachMapIndex: MapIndex;
  breachMapName: string;
  visitedMaps: [boolean, boolean, boolean];
  portalMarkers: ProjectedPortalMarker[];
  nextPortalTargetName: string;
  arrivalBanner: { title: string; subtitle: string; isBreachHere: boolean } | null;

  // Player & objective telemetry
  stamina: number;
  riftCharge: number; // 0..1
  sonarReady: boolean;
  sonarRevealRemaining: number;
  sonarBearingDeg: number;
  sonarReadoutText: string;
  killSwitchDistance: number;
  canInteractKillSwitch: boolean;
  severProgress: number; // 0..1
  hunterNearestDist: number;
  hunterLocked: boolean;
  neuralIntegrity: number; // 2 = nominal, 1 = CRITICAL, 0 = assimilated
  portalsShifted: number;
  worldReady: boolean;
  fps: number;
  deathReason: 'hunter' | 'timeout' | null;
}

const TOTAL_SURVIVAL_SECONDS = 115.0;
const COUNTDOWN_TOTAL_SECONDS = 7.2; // Slow, dread-soaked 5..4..3..2..1..RUN (~1.35s per beat)
const RIFT_COOLDOWN_SECONDS = 9.0;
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

  // All 3 real-world London maps aligned to canonical street center (0, 2.0, 0)
  private mapSplats: Array<GaussianSplat | null> = [null, null, null];
  private mapLoaded: [boolean, boolean, boolean] = [false, false, false];
  private readonly arenaCenter = new THREE.Vector3(0, 2.0, 0);
  private readonly spawnPos = new THREE.Vector3(0, 2.0, 4.4);

  // Multi-map gameplay state
  private startingMapIndex: MapIndex = 0;
  private activeMapIndex: MapIndex = 0;
  private breachMapIndex: MapIndex = 1;
  private visitedMaps: [boolean, boolean, boolean] = [true, false, false];
  private breachMapDiscovered = false;

  private arrivalBanner: {
    title: string;
    subtitle: string;
    isBreachHere: boolean;
  } | null = null;
  private arrivalBannerTimer = 0;

  // Game state
  private phase: GamePhase = 'briefing';
  private countdownTimer = 0;
  private lastCountdownInt = -1;
  private timeRemaining = TOTAL_SURVIVAL_SECONDS;
  private survivedTime = 0;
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
  private wildTargetCycle = 0;

  // Post-FX state
  private readonly shockwaveOrigin = new THREE.Vector3();
  private shockwaveRadius = 0;
  private shockwaveLife = 0;
  private inversionFlash = 0;
  private damageFlash = 0;
  private panicLevel = 0;

  // Performance profile (Turbo default for smooth laptop play)
  private perfProfile: PerformanceProfile = 'turbo';
  private depthScale = 0.3;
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
    this.controller.resetForArena(this.spawnPos, this.arenaCenter);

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
    this.preloadAllMaps();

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
    if (e.code === 'KeyQ' || e.code === 'KeyF') {
      e.preventDefault();
      this.tryPlayerTearPortal();
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.trySonarPing();
    }
  };

  setManualInteractHeld(held: boolean): void {
    this.manualInteractHeld = held;
  }

  // ─── Multi-Map Registration & Street Alignment ──────────────────────────────
  private preloadAllMaps(): void {
    for (const sector of ESCAPE_SECTORS) {
      const idx = sector.index;

      const splat = new GaussianSplat(this.runtime, {
        source: {
          kind: 'blurry',
          placeId: sector.placeId,
          modelId: sector.modelId,
        },
        colorAdjustments: sector.grade,
        revealAnimation: idx === 0,
        onLoad: () => {
          if (this.disposed) return;
          this.mapLoaded[idx] = true;
        },
        onBounds: (bounds: SplatBounds | null, center: THREE.Vector3 | null) => {
          // Ignore synchronous constructor (null, null) reset
          if ((!bounds && !center) || this.disposed) return;
          const handle = this.mapSplats[idx];
          if (!handle || sector.calibratedCenter) return;

          const localC = center ?? bounds?.center;
          if (!localC) return;

          // Align this map's street center to canonical arenaCenter (0, 2.0, 0)
          handle.position.set(0, 0, 0);
          handle.rotation.set(-Math.PI / 2, 0, 0);
          handle.updateMatrixWorld(true);
          const rawWorldC = localC.clone().applyMatrix4(handle.matrixWorld);

          handle.position.set(
            this.arenaCenter.x - rawWorldC.x,
            this.arenaCenter.y - rawWorldC.y,
            this.arenaCenter.z - rawWorldC.z
          );
          handle.updateMatrixWorld(true);
          this.syncMasksNow();
        },
      });

      splat.rotation.set(-Math.PI / 2, 0, 0);
      if (sector.calibratedCenter) {
        const [cx, cy, cz] = sector.calibratedCenter;
        splat.position.set(
          this.arenaCenter.x - cx,
          this.arenaCenter.y - cy,
          this.arenaCenter.z - cz
        );
      }
      splat.visible = idx === this.activeMapIndex;
      splat.updateMatrixWorld(true);
      splat.setOptions({ modelToPlace: splat.matrixWorld.clone() });

      this.mapSplats[idx] = splat;
      this.scene.add(splat);
    }

    this.syncMasksNow();
  }

  /**
   * Lets the player choose which London map they start in on the Briefing screen.
   */
  loadSector(sector: EscapeSector): void {
    this.startingMapIndex = sector.index;
    if (this.phase === 'briefing') {
      this.activeMapIndex = sector.index;
      this.portals.clearAll();
      this.syncMasksNow();
    }
  }

  // ─── Start / Restart Multi-Map Survival Run ─────────────────────────────────
  initiateCountdown(): void {
    this.audio.startEerieMusic();
    this.portals.clearAll();

    this.activeMapIndex = this.startingMapIndex;
    this.entityCtx.playerDim.value = this.activeMapIndex;
    this.lastInsidePortalId = null;
    this.portalsShifted = 0;

    // Place the Breach Mechanism (Kill Switch) on ANY of the 3 maps!
    // (20% starting map, 40% Map B, 40% Map C so cross-map transport shines while any map is possible)
    const otherMaps = ([0, 1, 2] as MapIndex[]).filter((m) => m !== this.startingMapIndex);
    const roll = Math.random();
    if (roll < 0.2) {
      this.breachMapIndex = this.startingMapIndex;
    } else if (roll < 0.6) {
      this.breachMapIndex = otherMaps[0];
    } else {
      this.breachMapIndex = otherMaps[1];
    }

    this.visitedMaps = [false, false, false];
    this.visitedMaps[this.activeMapIndex] = true;
    this.breachMapDiscovered = this.activeMapIndex === this.breachMapIndex;
    this.arrivalBanner = null;
    this.arrivalBannerTimer = 0;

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
    this.controller.pitch = -0.36; // Start looking down at cobblestones, slowly lifting eyes
    this.controller.requestLock();

    const ksPos = this.killSwitch.placeOnMap(
      this.breachMapIndex,
      this.arenaCenter,
      this.spawnPos.y
    );
    this.hunters.spawnForRun(
      this.arenaCenter,
      this.spawnPos.y,
      this.breachMapIndex,
      ksPos
    );

    // Spawn TWO distinct portals down the street during the awakening countdown:
    // Left portal -> Map B, Right portal -> Map C so you literally see both other maps!
    this.portals.spawnPortal({
      position: new THREE.Vector3(
        this.arenaCenter.x - 2.2,
        this.spawnPos.y,
        this.arenaCenter.z + 0.4
      ),
      targetMapIndex: otherMaps[0],
      radius: 1.38,
      ttlSeconds: 22.0,
    });
    this.portals.spawnPortal({
      position: new THREE.Vector3(
        this.arenaCenter.x + 2.2,
        this.spawnPos.y,
        this.arenaCenter.z - 0.8
      ),
      targetMapIndex: otherMaps[1],
      radius: 1.38,
      ttlSeconds: 25.0,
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
    this.nextWildPortalAt = elapsed + 7.0;
    this.nextHunterPhaseBreachAt = elapsed + 24.0;
    this.audio.startRunLoops();

    this.showMapScanBanner(this.activeMapIndex, true);
  }

  private showMapScanBanner(mapIdx: MapIndex, isStartOfRun = false): void {
    const sec = ESCAPE_SECTORS[mapIdx];
    const hasBreach = mapIdx === this.breachMapIndex;
    this.arrivalBanner = {
      title: isStartOfRun ? `SECTOR: ${sec.name}` : `TRANSPORTED TO ${sec.name}`,
      subtitle: hasBreach
        ? 'BREACH MECHANISM DETECTED ON THIS MAP! FOLLOW SIGNAL / [SPACE] SONAR'
        : 'NO BREACH MECHANISM ON THIS MAP — WALK INTO A PORTAL TO SEARCH ANOTHER MAP',
      isBreachHere: hasBreach,
    };
    this.arrivalBannerTimer = 4.2;
  }

  /**
   * Picks the most helpful destination map when the player tears their own portal ([CLICK / Q]):
   * 1. If we already know which map holds the Breach Mechanism (and aren't on it), open straight there!
   * 2. Otherwise, open to a map the player hasn't searched yet!
   * 3. Fallback: cycle to next map.
   */
  private chooseSmartPortalTarget(): MapIndex {
    if (this.breachMapDiscovered && this.activeMapIndex !== this.breachMapIndex) {
      return this.breachMapIndex;
    }
    for (let i = 1; i <= 2; i++) {
      const candidate = ((this.activeMapIndex + i) % 3) as MapIndex;
      if (!this.visitedMaps[candidate]) return candidate;
    }
    return ((this.activeMapIndex + 1) % 3) as MapIndex;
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

    const targetMap = this.chooseSmartPortalTarget();
    this.portals.spawnPortal({
      position: pos,
      targetMapIndex: targetMap,
      radius: 1.48,
      ttlSeconds: 12.5,
      playerCreated: true,
    });
    this.syncMasksNow();
    this.audio.playPortalEvent('playerTear', 0);
    return true;
  }

  trySonarPing(): boolean {
    if (this.phase !== 'playing' || this.sonarCooldown > 0) return false;
    this.sonarCooldown = SONAR_COOLDOWN_SECONDS;
    this.sonarRevealTimer = 4.8;

    // Sonar triangulates across all maps — revealing which map hides the Breach Mechanism!
    this.breachMapDiscovered = true;

    this.shockwaveOrigin.copy(this.controller.position);
    this.shockwaveRadius = 0.2;
    this.shockwaveLife = 1.0;

    // Alert Sentinels on your current map to your ping coordinates
    this.hunters.alertAllOnMap(this.activeMapIndex, this.controller.position);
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
        maxResidentSplats: 540_000,
        maxRenderedSplats: 260_000,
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
        maxResidentSplats: 960_000,
        maxRenderedSplats: 520_000,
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
    const right = new THREE.Vector3(
      Math.cos(this.controller.yaw),
      0,
      -Math.sin(this.controller.yaw)
    );
    const dir = point.clone().sub(this.controller.position);
    dir.y = 0;
    if (dir.lengthSq() < 1e-4) return 0;
    dir.normalize();
    return THREE.MathUtils.clamp(dir.dot(right), -1, 1);
  }

  private spawnWildPortal(): void {
    const otherMaps = ([0, 1, 2] as MapIndex[]).filter((m) => m !== this.activeMapIndex);
    const targetMap = otherMaps[this.wildTargetCycle++ % otherMaps.length];

    let pos: THREE.Vector3;
    // When spawning a portal to the Breach Switch's map, occasionally place it near the Switch!
    if (targetMap === this.breachMapIndex && Math.random() < 0.35) {
      const jitterAngle = Math.random() * Math.PI * 2;
      pos = this.killSwitch.position
        .clone()
        .add(new THREE.Vector3(Math.cos(jitterAngle) * 1.4, 0, Math.sin(jitterAngle) * 1.4));
    } else {
      const angle = Math.random() * Math.PI * 2;
      const dist = 2.8 + Math.random() * 6.4;
      pos = new THREE.Vector3(
        this.arenaCenter.x + Math.cos(angle) * dist,
        this.spawnPos.y,
        this.arenaCenter.z + Math.sin(angle) * dist
      );
    }

    const shape = Math.random() < 0.22 ? 'cube' : 'sphere';
    this.portals.spawnPortal({
      position: pos,
      targetMapIndex: targetMap,
      radius: 1.3 + Math.random() * 0.4,
      shape,
      ttlSeconds: 10.0 + Math.random() * 5.0,
    });
    this.audio.playPortalEvent('appear', this.stereoPanForWorldPoint(pos));
  }

  private syncMasksNow(): void {
    const maskSet = this.portals.tick(
      this.timer.getElapsed(),
      0,
      this.camera.position,
      this.activeMapIndex,
      true
    );
    if (maskSet) this.applyMultiMapMasks(maskSet);
  }

  private applyMultiMapMasks(maskSet: MultiMapMaskSet): void {
    for (let m = 0; m < this.mapSplats.length; m++) {
      const splat = this.mapSplats[m];
      if (!splat) continue;

      const shouldShow = maskSet.visibleMaps[m];
      splat.visible = shouldShow;
      if (shouldShow) {
        splat.updateMatrixWorld(true);
        splat.setOptions({
          mask: maskSet.masks[m],
          modelToPlace: splat.matrixWorld.clone(),
        });
      }
    }
  }

  // ─── Main Survival Frame Loop ───────────────────────────────────────────────
  private renderFrame = (timestamp: number): void => {
    if (this.disposed) return;

    this.timer.update(timestamp);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const elapsed = this.timer.getElapsed();

    if (this.phase === 'briefing') {
      this.camera.position.set(
        this.spawnPos.x + Math.sin(elapsed * 0.12) * 0.45,
        this.spawnPos.y + 0.08,
        this.spawnPos.z + Math.cos(elapsed * 0.1) * 0.3
      );
      this.camera.lookAt(this.arenaCenter);
    } else if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const beatVal = Math.max(0, Math.ceil((this.countdownTimer - 0.7) / 1.3));
      if (beatVal !== this.lastCountdownInt) {
        this.lastCountdownInt = beatVal;
        this.audio.playCountdownTick(beatVal);
      }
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
    if (this.arrivalBannerTimer > 0) {
      this.arrivalBannerTimer = Math.max(0, this.arrivalBannerTimer - dt);
      if (this.arrivalBannerTimer <= 0) {
        this.arrivalBanner = null;
      }
    }

    // Update portals + 3-map CSG masks
    const maskSet = this.portals.tick(
      elapsed,
      dt,
      this.camera.position,
      this.activeMapIndex,
      false,
      (collapsedPos) => {
        if (this.phase === 'playing') {
          this.audio.playPortalEvent('collapse', this.stereoPanForWorldPoint(collapsedPos));
        }
      }
    );
    if (maskSet) {
      this.applyMultiMapMasks(maskSet);
    }

    this.entityCtx.cameraPos.value.copy(this.camera.position);
    this.entityCtx.time.value = elapsed;
    this.entityCtx.playerDim.value = this.activeMapIndex;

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
      Boolean(maskSet) ||
      this.shockwaveLife > 0.001 ||
      (camMoved && this.depthFrameSkip % (this.perfProfile === 'turbo' ? 2 : 1) === 0) ||
      this.depthFrameSkip % 14 === 0;

    if (shouldRenderDepth) {
      this.depthPass.render(this.camera);
    }

    // Populate portal uniforms for Entity shaders + Post-Composite shader
    const u = this.compositeMat.uniforms;
    const activePortalCount = this.portals.writeShaderUniforms(
      u.uPortals.value as THREE.Vector4[],
      u.uPortalColors.value as THREE.Vector4[],
      u.uPortalQuats.value as THREE.Vector4[],
      this.entityCtx.portalTargets.value
    );
    u.uPortalCount.value = activePortalCount;
    this.entityCtx.portalCount.value = activePortalCount;

    // 3. Render 3D world (3 London Splat Maps + Portals + Hunters + Breach Switch)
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

    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    this.survivedTime += dt;
    if (this.timeRemaining <= 0) {
      this.triggerGameOver('timeout');
      return;
    }

    this.riftCharge = Math.min(1, this.riftCharge + dt / RIFT_COOLDOWN_SECONDS);
    this.sonarCooldown = Math.max(0, this.sonarCooldown - dt);
    this.sonarRevealTimer = Math.max(0, this.sonarRevealTimer - dt);

    if (this.neuralIntegrity === 1) {
      this.integrityRegenTimer -= dt;
      if (this.integrityRegenTimer <= 0) {
        this.neuralIntegrity = 2;
      }
    }

    // Spawn wild cross-map portals
    if (elapsed >= this.nextWildPortalAt) {
      this.nextWildPortalAt = elapsed + 4.2 + Math.random() * 2.4;
      if (this.portals.count < 4) {
        this.spawnWildPortal();
      }
    }

    // Periodic Sentinel cross-map pursuit through an open portal!
    if (elapsed >= this.nextHunterPhaseBreachAt) {
      this.nextHunterPhaseBreachAt = elapsed + 22.0;
      const openPortal = this.portals.list.find((p) => !p.collapsing);
      const offMapHunter = openPortal
        ? this.hunters.units.find((h) => h.mapIndex === openPortal.targetMapIndex)
        : undefined;
      if (offMapHunter && openPortal) {
        offMapHunter.position.copy(openPortal.position);
        this.hunters.setUnitMap(offMapHunter, this.activeMapIndex);
        offMapHunter.state = 'alert';
        offMapHunter.alertTarget.copy(this.controller.position);
        offMapHunter.alertTimer = 4.5;
        this.audio.playPortalEvent('appear', this.stereoPanForWorldPoint(openPortal.position));
      }
    }

    // Check portal walk-through -> TRANSPORT PLAYER TO DESTINATION MAP!
    if (performance.now() - this.lastShiftAt > 1150) {
      const inside = this.portals.findContainingPortal(this.controller.position);
      if (inside && this.lastInsidePortalId !== inside.id) {
        const prevMap = this.activeMapIndex;
        const nextMap = inside.targetMapIndex;

        this.lastInsidePortalId = inside.id;
        this.lastShiftAt = performance.now();
        this.activeMapIndex = nextMap;
        this.visitedMaps[nextMap] = true;
        if (nextMap === this.breachMapIndex) {
          this.breachMapDiscovered = true;
        }

        this.portals.retargetAfterMapJump(inside, prevMap, nextMap);
        this.portalsShifted++;
        this.inversionFlash = 1.0;
        this.syncMasksNow();

        this.audio.playDimensionShift(nextMap === this.breachMapIndex);
        this.showMapScanBanner(nextMap, false);
      } else if (!inside) {
        this.lastInsidePortalId = null;
      }
    }

    // Breach Mechanism (Kill Switch) distance & Hold-E severing check
    const onBreachMap = this.activeMapIndex === this.breachMapIndex;
    const distToSwitch = Math.hypot(
      this.controller.position.x - this.killSwitch.position.x,
      this.controller.position.z - this.killSwitch.position.z
    );
    const canSever = onBreachMap && distToSwitch < 2.8;
    const holdingSever =
      canSever && (this.controller.isHoldingInteract() || this.manualInteractHeld);

    if (holdingSever) {
      this.severProgress = Math.min(1, this.severProgress + dt / 2.6);
      this.controller.addCameraShake(dt * 0.9);
      this.hunters.forceConvergeOnKillSwitch(this.breachMapIndex, this.killSwitch.position);
      this.audio.playKillSwitchCharge(this.severProgress);

      if (this.severProgress >= 1.0) {
        this.triggerVictory();
        return;
      }
    } else {
      this.severProgress = Math.max(0, this.severProgress - dt * 0.35);
    }

    this.killSwitch.update(dt, elapsed, this.severProgress);

    // Update Sentinels across all 3 maps
    const hunterStats = this.hunters.update({
      dt,
      elapsed,
      survivedTime: this.survivedTime,
      playerPos: this.controller.position,
      playerMap: this.activeMapIndex,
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
      killSwitchDist: onBreachMap ? distToSwitch : 99,
      inBreachLayer: onBreachMap,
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

  private relativeBearingTo(targetX: number, targetZ: number): number {
    const dx = targetX - this.controller.position.x;
    const dz = targetZ - this.controller.position.z;
    const targetYaw = Math.atan2(-dx, -dz);
    let relAngle = ((this.controller.yaw - targetYaw) * 180) / Math.PI;
    while (relAngle > 180) relAngle -= 360;
    while (relAngle < -180) relAngle += 360;
    return relAngle;
  }

  private emitHudSnapshot(): void {
    const activeSec = ESCAPE_SECTORS[this.activeMapIndex];
    const breachSec = ESCAPE_SECTORS[this.breachMapIndex];
    const onBreachMap = this.activeMapIndex === this.breachMapIndex;

    const dx = this.killSwitch.position.x - this.controller.position.x;
    const dz = this.killSwitch.position.z - this.controller.position.z;
    const killDist = Math.hypot(dx, dz);

    // Compute Sonar compass bearing + crystal-clear readout
    let sonarBearingDeg = 0;
    let sonarReadoutText = '';
    if (onBreachMap) {
      sonarBearingDeg = this.relativeBearingTo(
        this.killSwitch.position.x,
        this.killSwitch.position.z
      );
      sonarReadoutText = `BREACH SWITCH ${killDist.toFixed(1)}m AHEAD`;
    } else {
      const portalToBreach = this.portals.list.find(
        (p) => !p.collapsing && p.targetMapIndex === this.breachMapIndex
      );
      if (portalToBreach) {
        sonarBearingDeg = this.relativeBearingTo(
          portalToBreach.position.x,
          portalToBreach.position.z
        );
        sonarReadoutText = `SWITCH IS IN ${breachSec.name} — ENTER ${breachSec.name} PORTAL!`;
      } else {
        sonarBearingDeg = 0;
        sonarReadoutText = `SWITCH IS IN ${breachSec.name} — PRESS [Q] TO OPEN PORTAL!`;
      }
    }

    let hunterNearest = Infinity;
    let hunterLocked = false;
    for (const u of this.hunters.units) {
      if (u.mapIndex !== this.activeMapIndex) continue;
      const d = Math.hypot(
        u.position.x - this.controller.position.x,
        u.position.z - this.controller.position.z
      );
      if (d < hunterNearest) hunterNearest = d;
      if (u.state === 'chase') hunterLocked = true;
    }

    const portalMarkers =
      this.phase === 'playing' || this.phase === 'countdown'
        ? this.portals.getProjectedMarkers(this.camera)
        : [];

    const nextTarget = this.chooseSmartPortalTarget();

    this.onHudUpdate({
      phase: this.phase,
      countdownNumber: Math.max(0, Math.ceil((this.countdownTimer - 0.7) / 1.3)),
      timeRemainingSec: this.timeRemaining,
      survivedTimeSec: this.survivedTime,

      startingSectorId: ESCAPE_SECTORS[this.startingMapIndex].id,
      activeMapIndex: this.activeMapIndex,
      activeMapName: activeSec.name,
      activeMapAccent: activeSec.accentHex,
      breachOnCurrentMap: onBreachMap,
      breachMapDiscovered: this.breachMapDiscovered,
      breachMapIndex: this.breachMapIndex,
      breachMapName: breachSec.name,
      visitedMaps: [...this.visitedMaps] as [boolean, boolean, boolean],
      portalMarkers,
      nextPortalTargetName: ESCAPE_SECTORS[nextTarget].name,
      arrivalBanner: this.arrivalBanner,

      stamina: this.controller.stamina,
      riftCharge: this.riftCharge,
      sonarReady: this.sonarCooldown <= 0.01,
      sonarRevealRemaining: this.sonarRevealTimer,
      sonarBearingDeg,
      sonarReadoutText,
      killSwitchDistance: killDist,
      canInteractKillSwitch: onBreachMap && killDist < 2.8,
      severProgress: this.severProgress,
      hunterNearestDist: hunterNearest,
      hunterLocked,
      neuralIntegrity: this.neuralIntegrity,
      portalsShifted: this.portalsShifted,
      worldReady: this.mapLoaded[this.activeMapIndex],
      fps: this.fps,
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
    for (const splat of this.mapSplats) {
      splat?.dispose();
    }
    this.depthPass.dispose();
    this.colorTarget.dispose();
    this.compositeMat.dispose();
    this.runtime.dispose();
    this.renderer.dispose();
    canvas.remove();
  }
}
