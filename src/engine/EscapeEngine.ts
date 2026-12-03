import * as THREE from 'three';
import {
  GaussianSplat,
  SplatRuntime,
  type MaskOutput,
  type SplatDepthPass,
} from '@useblurry/sdk';
import { EscapeAudio } from '../audio/EscapeAudio';
import { ESCAPE_SECTORS, type EscapeSector, type MapIndex } from '../data/sectors';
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
import { PortalManager, type ProjectedPortalMarker } from './PortalManager';

export type GamePhase = 'briefing' | 'countdown' | 'playing' | 'victory' | 'assimilated';
export type PerformanceProfile = 'turbo' | 'balanced' | 'ultra';

export interface RunMapNodeInfo {
  index: MapIndex;
  id: string;
  name: string;
  accentHex: string;
  visited: boolean;
}

export interface EscapeHudSnapshot {
  phase: GamePhase;
  countdownNumber: number;
  timeRemainingSec: number;
  survivedTimeSec: number;

  // 15-Map Multiverse state
  startingSectorId: string;
  runMaps: RunMapNodeInfo[];
  activeMapIndex: MapIndex;
  activeMapName: string;
  activeMapLocation: string;
  activeMapAccent: string;
  breachOnCurrentMap: boolean;
  breachMapDiscovered: boolean;
  breachMapIndex: MapIndex;
  breachMapName: string;
  portalMarkers: ProjectedPortalMarker[];
  nextPortalTargetName: string;
  arrivalBanner: { title: string; subtitle: string; isBreachHere: boolean } | null;

  // Player & objective telemetry
  stamina: number;
  riftCharge: number;
  sonarReady: boolean;
  sonarRevealRemaining: number;
  sonarBearingDeg: number;
  sonarReadoutText: string;
  killSwitchDistance: number;
  canInteractKillSwitch: boolean;
  severProgress: number;
  hunterNearestDist: number;
  hunterLocked: boolean;
  neuralIntegrity: number;
  portalsShifted: number;
  worldReady: boolean;
  fps: number;
  deathReason: 'hunter' | 'timeout' | null;
}

const TOTAL_SURVIVAL_SECONDS = 135.0; // 2m 15s across 5 linked maps
const COUNTDOWN_TOTAL_SECONDS = 7.2;
const RIFT_COOLDOWN_SECONDS = 8.0;
const SONAR_COOLDOWN_SECONDS = 7.0;
const MAPS_PER_RUN = 5;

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

  // 3-Slot Splat Pool: renders active map + up to 2 portal destination maps at a time
  // across ALL 15 Blurry maps without dividing GPU memory by 15!
  private slots: [GaussianSplat | null, GaussianSplat | null, GaussianSplat | null] = [
    null,
    null,
    null,
  ];
  private slotMaps: [MapIndex, MapIndex, MapIndex] = [0, 1, 2];
  private slotReady: [boolean, boolean, boolean] = [false, false, false];
  private readonly matScratch = new THREE.Matrix4();

  private readonly arenaCenter = new THREE.Vector3(0, 2.0, 0);
  private readonly spawnPos = new THREE.Vector3(0, 2.0, 4.4);

  // Run Network (5 maps drawn from all 15 Blurry maps each run)
  private startingMapIndex: MapIndex = 0;
  private runNetwork: MapIndex[] = [0, 1, 2, 3, 5];
  private activeMapIndex: MapIndex = 0;
  private breachMapIndex: MapIndex = 1;
  private visitedSet = new Set<MapIndex>([0]);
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
  private wildPortalCounter = 0;

  // Post-FX state
  private readonly shockwaveOrigin = new THREE.Vector3();
  private shockwaveRadius = 0;
  private shockwaveLife = 0;
  private inversionFlash = 0;
  private damageFlash = 0;
  private panicLevel = 0;

  // Performance profile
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
    this.rollRunNetwork(0);
    this.initThreeSlotPool();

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

  // ─── 3-Slot Pool Across All 15 Official Blurry Maps ─────────────────────────
  private rollRunNetwork(startIdx: MapIndex): void {
    const pool = ESCAPE_SECTORS.map((s) => s.index).filter((i) => i !== startIdx);
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    this.runNetwork = [startIdx, ...pool.slice(0, MAPS_PER_RUN - 1)];
  }

  private applySectorTransform(splat: GaussianSplat, sector: EscapeSector): void {
    this.matScratch.fromArray(sector.worldMatrix);
    this.matScratch.decompose(splat.position, splat.quaternion, splat.scale);
    splat.updateMatrixWorld(true);
  }

  private initThreeSlotPool(): void {
    this.slotMaps = [this.runNetwork[0], this.runNetwork[1], this.runNetwork[2]];

    for (let s = 0; s < 3; s++) {
      const mapIdx = this.slotMaps[s];
      const sector = ESCAPE_SECTORS[mapIdx];
      const slotIndex = s;

      const splat = new GaussianSplat(this.runtime, {
        source: {
          kind: 'blurry',
          placeId: sector.placeId,
          modelId: sector.modelId,
        },
        colorAdjustments: sector.grade,
        revealAnimation: s === 0,
        onLoad: () => {
          if (!this.disposed) {
            this.slotReady[slotIndex] = true;
          }
        },
      });

      this.applySectorTransform(splat, sector);
      splat.visible = true;
      splat.setOptions({ modelToPlace: splat.matrixWorld.clone() });

      this.slots[s] = splat;
      this.scene.add(splat);
    }

    this.syncMasksNow();
  }

  private assignSlotToMap(slotIdx: number, mapIdx: MapIndex): void {
    if (this.slotMaps[slotIdx] === mapIdx) return;
    const splat = this.slots[slotIdx];
    if (!splat) return;

    const sector = ESCAPE_SECTORS[mapIdx];
    this.slotMaps[slotIdx] = mapIdx;
    this.slotReady[slotIdx] = false;

    this.applySectorTransform(splat, sector);
    splat.visible = true;
    splat.setOptions({
      source: {
        kind: 'blurry',
        placeId: sector.placeId,
        modelId: sector.modelId,
      },
      colorAdjustments: sector.grade,
      revealAnimation: false,
      modelToPlace: splat.matrixWorld.clone(),
    });
    this.portals.markDirty();
  }

  /**
   * Ensures `targetMap` is loaded in one of the 2 non-active slots so portals
   * targeting `targetMap` render its real 3D world inside the portal aperture!
   */
  private ensureMapInPreviewSlot(targetMap: MapIndex): void {
    if (this.slotMaps.includes(targetMap)) return;

    // Prefer a non-active slot that has NO open portals right now
    for (let s = 0; s < 3; s++) {
      const m = this.slotMaps[s];
      if (m === this.activeMapIndex) continue;
      if (!this.portals.hasOpenPortalTo(m)) {
        this.assignSlotToMap(s, targetMap);
        return;
      }
    }

    // Both preview slots currently have open portals: evict portals on the first non-active slot
    for (let s = 0; s < 3; s++) {
      const m = this.slotMaps[s];
      if (m === this.activeMapIndex) continue;
      this.portals.evictPortalsTargeting(m);
      this.assignSlotToMap(s, targetMap);
      return;
    }
  }

  /**
   * Pre-warms an idle preview slot with the next unvisited map (or the Breach Switch map)
   * so it streams in the background BEFORE the next portal even spawns!
   */
  private prewarmIdleSlot(): void {
    const desiredNext = this.chooseSmartPortalTarget();
    if (this.slotMaps.includes(desiredNext)) return;

    for (let s = 0; s < 3; s++) {
      const m = this.slotMaps[s];
      if (m === this.activeMapIndex) continue;
      if (!this.portals.hasOpenPortalTo(m)) {
        this.assignSlotToMap(s, desiredNext);
        return;
      }
    }
  }

  loadSector(sector: EscapeSector): void {
    this.startingMapIndex = sector.index;
    if (this.phase === 'briefing') {
      this.activeMapIndex = sector.index;
      this.rollRunNetwork(sector.index);
      this.portals.clearAll();
      this.assignSlotToMap(0, this.runNetwork[0]);
      this.assignSlotToMap(1, this.runNetwork[1]);
      this.assignSlotToMap(2, this.runNetwork[2]);
      this.syncMasksNow();
    }
  }

  selectRandomStartSector(): EscapeSector {
    const pick = ESCAPE_SECTORS[Math.floor(Math.random() * ESCAPE_SECTORS.length)];
    this.loadSector(pick);
    return pick;
  }

  // ─── Start / Restart Multi-Map Survival Run ─────────────────────────────────
  initiateCountdown(): void {
    this.audio.startEerieMusic();
    this.portals.clearAll();

    // Roll a fresh 5-map Fracture Network from all 15 Blurry maps!
    this.rollRunNetwork(this.startingMapIndex);
    this.activeMapIndex = this.startingMapIndex;
    this.entityCtx.playerDim.value = this.activeMapIndex;
    this.lastInsidePortalId = null;
    this.portalsShifted = 0;

    // Place the Breach Switch on ANY of the 5 linked maps in this run
    // (15% starting map, 85% across the 4 other maps so cross-map exploration shines)
    if (Math.random() < 0.15) {
      this.breachMapIndex = this.runNetwork[0];
    } else {
      const idx = 1 + Math.floor(Math.random() * (this.runNetwork.length - 1));
      this.breachMapIndex = this.runNetwork[idx];
    }

    // Load starting map + first two portal destination maps into our 3 slots
    this.assignSlotToMap(0, this.runNetwork[0]);
    this.assignSlotToMap(1, this.runNetwork[1]);
    this.assignSlotToMap(2, this.runNetwork[2]);

    this.visitedSet = new Set<MapIndex>([this.activeMapIndex]);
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
    this.controller.pitch = -0.34;
    this.controller.requestLock();

    const ksPos = this.killSwitch.placeOnMap(
      this.breachMapIndex,
      this.arenaCenter,
      this.spawnPos.y
    );
    this.hunters.spawnForRun(
      this.arenaCenter,
      this.spawnPos.y,
      this.runNetwork,
      this.breachMapIndex,
      ksPos
    );

    // Spawn two sleek event-horizon portals down the street to Map 2 & Map 3
    this.portals.spawnPortal({
      position: new THREE.Vector3(
        this.arenaCenter.x - 2.3,
        this.spawnPos.y,
        this.arenaCenter.z + 0.3
      ),
      targetMapIndex: this.runNetwork[1],
      radius: 1.36,
      ttlSeconds: 24.0,
    });
    this.portals.spawnPortal({
      position: new THREE.Vector3(
        this.arenaCenter.x + 2.3,
        this.spawnPos.y,
        this.arenaCenter.z - 0.9
      ),
      targetMapIndex: this.runNetwork[2],
      radius: 1.36,
      ttlSeconds: 27.0,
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
    this.nextWildPortalAt = elapsed + 7.5;
    this.nextHunterPhaseBreachAt = elapsed + 25.0;
    this.audio.startRunLoops();

    this.showMapScanBanner(this.activeMapIndex, true);
  }

  private showMapScanBanner(mapIdx: MapIndex, isStartOfRun = false): void {
    const sec = ESCAPE_SECTORS[mapIdx];
    const hasBreach = mapIdx === this.breachMapIndex;
    this.arrivalBanner = {
      title: isStartOfRun ? `SECTOR: ${sec.name}` : `TRANSPORTED TO ${sec.name}`,
      subtitle: hasBreach
        ? 'BREACH SWITCH DETECTED ON THIS MAP! FOLLOW SIGNAL OR PRESS [SPACE] SONAR'
        : 'NO BREACH SWITCH HERE — WALK INTO A PORTAL TO SEARCH ANOTHER MAP',
      isBreachHere: hasBreach,
    };
    this.arrivalBannerTimer = 4.0;
  }

  private chooseSmartPortalTarget(): MapIndex {
    if (this.breachMapDiscovered && this.activeMapIndex !== this.breachMapIndex) {
      return this.breachMapIndex;
    }
    const unvisited = this.runNetwork.find(
      (m) => m !== this.activeMapIndex && !this.visitedSet.has(m)
    );
    if (unvisited !== undefined) return unvisited;

    const others = this.runNetwork.filter((m) => m !== this.activeMapIndex);
    return others[this.wildPortalCounter % others.length] ?? 0;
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
      .addScaledVector(forward, 2.5);
    pos.y = this.spawnPos.y;

    const targetMap = this.chooseSmartPortalTarget();
    this.ensureMapInPreviewSlot(targetMap);

    this.portals.spawnPortal({
      position: pos,
      targetMapIndex: targetMap,
      radius: 1.42,
      ttlSeconds: 14.0,
      playerCreated: true,
    });
    this.syncMasksNow();
    this.audio.playPortalEvent('playerTear', 0);
    return true;
  }

  trySonarPing(): boolean {
    if (this.phase !== 'playing' || this.sonarCooldown > 0) return false;
    this.sonarCooldown = SONAR_COOLDOWN_SECONDS;
    this.sonarRevealTimer = 5.0;

    // Sonar triangulates across the run network and reveals which map holds the Breach Switch!
    this.breachMapDiscovered = true;
    this.prewarmIdleSlot();

    this.shockwaveOrigin.copy(this.controller.position);
    this.shockwaveRadius = 0.2;
    this.shockwaveLife = 1.0;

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
    // Prefer maps already warm in our 2 preview slots, or bring in an unvisited map if a slot is free!
    this.prewarmIdleSlot();
    const previewCandidates = this.slotMaps.filter((m) => m !== this.activeMapIndex);
    const unvisitedPreview = previewCandidates.find((m) => !this.visitedSet.has(m));
    const targetMap =
      unvisitedPreview ??
      previewCandidates[this.wildPortalCounter++ % previewCandidates.length] ??
      this.chooseSmartPortalTarget();

    this.ensureMapInPreviewSlot(targetMap);

    let pos: THREE.Vector3;
    if (targetMap === this.breachMapIndex && Math.random() < 0.3) {
      const jitterAngle = Math.random() * Math.PI * 2;
      pos = this.killSwitch.position
        .clone()
        .add(new THREE.Vector3(Math.cos(jitterAngle) * 1.4, 0, Math.sin(jitterAngle) * 1.4));
    } else {
      const angle = Math.random() * Math.PI * 2;
      const dist = 2.8 + Math.random() * 6.2;
      pos = new THREE.Vector3(
        this.arenaCenter.x + Math.cos(angle) * dist,
        this.spawnPos.y,
        this.arenaCenter.z + Math.sin(angle) * dist
      );
    }

    this.portals.spawnPortal({
      position: pos,
      targetMapIndex: targetMap,
      radius: 1.32 + Math.random() * 0.3,
      ttlSeconds: 12.0 + Math.random() * 5.0,
    });
    this.syncMasksNow();
    this.audio.playPortalEvent('appear', this.stereoPanForWorldPoint(pos));
  }

  private syncMasksNow(): void {
    const masks = this.portals.tick(
      this.timer.getElapsed(),
      0,
      this.camera.position,
      this.activeMapIndex,
      this.slotMaps,
      true
    );
    if (masks) this.applySlotMasks(masks);
  }

  private applySlotMasks(masks: Array<MaskOutput | null>): void {
    for (let s = 0; s < 3; s++) {
      const splat = this.slots[s];
      if (!splat) continue;
      splat.visible = true;
      splat.updateMatrixWorld(true);
      splat.setOptions({
        mask: masks[s],
        modelToPlace: splat.matrixWorld.clone(),
      });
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
      this.controller.pitch = THREE.MathUtils.lerp(-0.34, -0.02, eased);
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

    const slotMasks = this.portals.tick(
      elapsed,
      dt,
      this.camera.position,
      this.activeMapIndex,
      this.slotMaps,
      false,
      (collapsedPos) => {
        if (this.phase === 'playing') {
          this.audio.playPortalEvent('collapse', this.stereoPanForWorldPoint(collapsedPos));
          this.prewarmIdleSlot();
        }
      }
    );
    if (slotMasks) {
      this.applySlotMasks(slotMasks);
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

    // 2. Fractional-scale splat depth pass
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
      Boolean(slotMasks) ||
      this.shockwaveLife > 0.001 ||
      (camMoved && this.depthFrameSkip % (this.perfProfile === 'turbo' ? 2 : 1) === 0) ||
      this.depthFrameSkip % 14 === 0;

    if (shouldRenderDepth) {
      this.depthPass.render(this.camera);
    }

    // Populate portal uniforms
    const u = this.compositeMat.uniforms;
    const activePortalCount = this.portals.writeShaderUniforms(
      u.uPortals.value as THREE.Vector4[],
      u.uPortalColors.value as THREE.Vector4[],
      u.uPortalQuats.value as THREE.Vector4[],
      this.entityCtx.portalTargets.value
    );
    u.uPortalCount.value = activePortalCount;
    this.entityCtx.portalCount.value = activePortalCount;

    // 3. Render 3D world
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

    if (elapsed >= this.nextWildPortalAt) {
      this.nextWildPortalAt = elapsed + 4.5 + Math.random() * 2.5;
      if (this.portals.count < 3) {
        this.spawnWildPortal();
      }
    }

    if (elapsed >= this.nextHunterPhaseBreachAt) {
      this.nextHunterPhaseBreachAt = elapsed + 23.0;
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

    // Check portal walk-through -> INSTANT 0ms SLOT SWAP TO DESTINATION MAP!
    if (performance.now() - this.lastShiftAt > 1150) {
      const inside = this.portals.findContainingPortal(this.controller.position);
      if (inside && this.lastInsidePortalId !== inside.id) {
        const prevMap = this.activeMapIndex;
        const nextMap = inside.targetMapIndex;

        this.lastInsidePortalId = inside.id;
        this.lastShiftAt = performance.now();
        this.activeMapIndex = nextMap;
        this.visitedSet.add(nextMap);
        if (nextMap === this.breachMapIndex) {
          this.breachMapDiscovered = true;
        }

        const thirdSlotMap =
          this.slotMaps.find((m) => m !== prevMap && m !== nextMap) ?? prevMap;
        this.portals.retargetAfterMapJump(inside, prevMap, nextMap, thirdSlotMap);
        this.prewarmIdleSlot();

        this.portalsShifted++;
        this.inversionFlash = 1.0;
        this.syncMasksNow();

        this.audio.playDimensionShift(nextMap === this.breachMapIndex);
        this.showMapScanBanner(nextMap, false);
      } else if (!inside) {
        this.lastInsidePortalId = null;
      }
    }

    // Breach Switch distance & Hold-E severing check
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
    const activeSec = ESCAPE_SECTORS[this.activeMapIndex] ?? ESCAPE_SECTORS[0];
    const breachSec = ESCAPE_SECTORS[this.breachMapIndex] ?? ESCAPE_SECTORS[1];
    const onBreachMap = this.activeMapIndex === this.breachMapIndex;

    const dx = this.killSwitch.position.x - this.controller.position.x;
    const dz = this.killSwitch.position.z - this.controller.position.z;
    const killDist = Math.hypot(dx, dz);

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
    const activeSlotIdx = this.slotMaps.indexOf(this.activeMapIndex);
    const worldReady = activeSlotIdx >= 0 ? this.slotReady[activeSlotIdx] : true;

    const runMaps: RunMapNodeInfo[] = this.runNetwork.map((idx) => {
      const s = ESCAPE_SECTORS[idx];
      return {
        index: idx,
        id: s.id,
        name: s.name,
        accentHex: s.accentHex,
        visited: this.visitedSet.has(idx),
      };
    });

    this.onHudUpdate({
      phase: this.phase,
      countdownNumber: Math.max(0, Math.ceil((this.countdownTimer - 0.7) / 1.3)),
      timeRemainingSec: this.timeRemaining,
      survivedTimeSec: this.survivedTime,

      startingSectorId: ESCAPE_SECTORS[this.startingMapIndex].id,
      runMaps,
      activeMapIndex: this.activeMapIndex,
      activeMapName: activeSec.name,
      activeMapLocation: activeSec.location,
      activeMapAccent: activeSec.accentHex,
      breachOnCurrentMap: onBreachMap,
      breachMapDiscovered: this.breachMapDiscovered,
      breachMapIndex: this.breachMapIndex,
      breachMapName: breachSec.name,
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
      worldReady,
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
    for (const splat of this.slots) {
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
