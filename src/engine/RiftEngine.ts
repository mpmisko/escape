import * as THREE from 'three';
import {
  GaussianSplat,
  SplatRuntime,
  inspectSplatPly,
  type SplatBounds,
  type SplatDepthPass,
  type SplatQualityPreset,
  type SplatSource,
} from '@useblurry/sdk';
import {
  COLOR_GRADES,
  MULTIVERSE_PRESETS,
  getModelById,
  type ColorGradeId,
  type MultiversePreset,
  type PortalShapeKind,
  type ShareableRiftState,
} from '../data/presets';
import {
  MAX_SHADER_PORTALS,
  RIFT_COMPOSITE_FRAG,
  RIFT_COMPOSITE_VERT,
} from '../shaders/riftComposite.glsl';
import { CameraRig } from './CameraRig';
import { PortalManager, type PortalInstance } from './PortalManager';

export type VisionMode = 0 | 1 | 2;
export type PerformanceProfile = 'turbo' | 'balanced' | 'ultra';

export interface RiftTelemetry {
  fps: number;
  residentSplats: number;
  renderedSplats: number;
  effectivePreset: string;
  worldAStatus: string;
  worldBStatus: string;
  worldAName: string;
  worldBName: string;
  portalCount: number;
  rangefinderMeters: number | null;
  realityInverted: boolean;
  autopilot: boolean;
  visionMode: VisionMode;
  activeShape: PortalShapeKind;
  cameraCoords: [number, number, number];
}

export interface RiftAudioCallbacks {
  onPortalSpawn?: (radius: number) => void;
  onPortalResize?: (radius: number) => void;
  onShockwave?: () => void;
  onRealityInvert?: (inverted: boolean) => void;
  onProximityUpdate?: (nearestDistance: number, portalCount: number) => void;
}

export class RiftEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly cameraRig: CameraRig;
  readonly runtime: SplatRuntime;
  readonly portals = new PortalManager();

  private depthPass: SplatDepthPass;
  private colorTarget: THREE.WebGLRenderTarget;
  private readonly postScene = new THREE.Scene();
  private readonly postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly compositeMat: THREE.ShaderMaterial;

  private worldA: GaussianSplat | null = null;
  private worldB: GaussianSplat | null = null;
  private worldAEpoch = 0;
  private worldBEpoch = 0;
  private worldAId = 'seven-dials';
  private worldBId = 'lesnes-abbey';
  private worldACustomName: string | null = null;
  private worldBCustomName: string | null = null;
  private customBlobUrls: string[] = [];

  private gradeA: ColorGradeId = 'natural';
  private gradeB: ColorGradeId = 'relicAmber';
  private alignCenters = true;
  private realityInverted = false;
  private walkThroughEnabled = true;
  private lastInsidePortalId: string | null = null;
  private lastInversionAt = 0;

  private activeShape: PortalShapeKind = 'sphere';
  private portalHue = 0.51;
  private visionMode: VisionMode = 0;

  private worldAFocus = new THREE.Vector3(2.0, 1.9, 0.8);
  private worldBLocalCenter: THREE.Vector3 | null = null;
  private pendingInitialPortals: MultiversePreset['initialPortals'] = undefined;
  private hasCustomCameraFromHash = false;

  // Shockwave state
  private readonly shockwaveOrigin = new THREE.Vector3();
  private shockwaveRadius = 0;
  private shockwaveLife = 0;
  private inversionFlash = 0;
  private nextAutopilotWaveAt = 0;

  // 3D Hover Reticle & Pointer Sculpting
  private readonly reticleGroup = new THREE.Group();
  private rangefinderMeters: number | null = null;
  private hoverPickController: AbortController | null = null;
  private lastHoverPickAt = 0;
  private lastRangeProbeAt = 0;

  private pointerDownPos = new THREE.Vector2();
  private isSculptingPortal = false;
  private activeSculptPortal: PortalInstance | null = null;
  private sculptAnchorWorld = new THREE.Vector3();

  // Hand Telekinesis state
  private activeHandPortal: PortalInstance | null = null;

  // Telemetry state
  private perfProfile: PerformanceProfile = 'turbo';
  private depthScale = 0.32;
  private depthFrameSkip = 0;
  private lastCamMatrixElements = new Float32Array(16);
  private worldAStatus = 'initializing';
  private worldBStatus = 'initializing';
  private fps = 60;
  private frameCounter = 0;
  private fpsLastSample = performance.now();
  private lastTelemetryEmit = 0;

  private readonly timer = new THREE.Timer();
  private readonly drawSize = new THREE.Vector2();
  private readonly onTelemetry: (telemetry: RiftTelemetry) => void;
  private readonly audio: RiftAudioCallbacks;
  private disposed = false;

  constructor(
    container: HTMLElement,
    onTelemetry: (telemetry: RiftTelemetry) => void,
    audio: RiftAudioCallbacks = {}
  ) {
    this.onTelemetry = onTelemetry;
    this.audio = audio;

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

    this.scene.background = new THREE.Color('#05070b');

    this.camera = new THREE.PerspectiveCamera(68, width / height, 0.08, 1200);
    this.cameraRig = new CameraRig(this.camera, this.renderer.domElement);

    this.runtime = new SplatRuntime(this.renderer, {
      autoUpdate: false,
      stochasticRendering: 'onMotion',
      downResOnMotion: true,
    });
    this.scene.add(this.runtime);
    this.scene.add(this.portals.group);

    this.buildReticle();
    this.scene.add(this.reticleGroup);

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

    const uPortals = Array.from({ length: MAX_SHADER_PORTALS }, () => new THREE.Vector4());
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
        uVisionMode: { value: 0 },
      },
    });

    const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    postQuad.frustumCulled = false;
    this.postScene.add(postQuad);

    // Default to Laptop Turbo profile so integrated/older laptop GPUs stay smooth
    this.setPerformanceProfile('turbo');

    this.bindInteractionEvents();
    window.addEventListener('resize', this.handleResize);

    this.renderer.setAnimationLoop(this.renderFrame);
  }

  private buildReticle(): void {
    const ringGeo = new THREE.RingGeometry(0.07, 0.095, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#00f5d4',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);

    const dotGeo = new THREE.SphereGeometry(0.022, 12, 12);
    const dotMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    const dot = new THREE.Mesh(dotGeo, dotMat);

    this.reticleGroup.add(ring, dot);
    this.reticleGroup.visible = false;
  }

  private bindInteractionEvents(): void {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('wheel', this.onAltWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onHotkeys);
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onPointerDown = async (e: PointerEvent): Promise<void> => {
    this.pointerDownPos.set(e.clientX, e.clientY);

    // Shift + Left Drag or Right Drag: live sculpt a new portal from surface hit
    if (e.shiftKey || e.button === 2) {
      e.preventDefault();
      const hit = await this.pickAtClient(e.clientX, e.clientY);
      const spawnPos = this.computePortalSpawnPoint(hit?.worldPosition ?? null, true);
      this.isSculptingPortal = true;
      this.sculptAnchorWorld.copy(spawnPos);
      const hue = (this.portalHue + this.portals.count * 0.09) % 1;
      this.activeSculptPortal = this.portals.spawnPortal({
        position: spawnPos,
        radius: 0.45,
        shape: this.activeShape,
        hue,
        animateIn: false,
      });
      this.syncMasksNow();
      this.audio.onPortalSpawn?.(0.45);
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isSculptingPortal && this.activeSculptPortal) {
      const dragPx = Math.hypot(
        e.clientX - this.pointerDownPos.x,
        e.clientY - this.pointerDownPos.y
      );
      const nextRadius = THREE.MathUtils.clamp(0.4 + dragPx * 0.011, 0.35, 6.5);
      this.portals.updatePortalRadius(this.activeSculptPortal.id, nextRadius);
      this.audio.onPortalResize?.(nextRadius);
      return;
    }

    // Throttled 3D surface reticle hover (only in Ultra mode to save laptop GPUs!)
    if (this.perfProfile === 'ultra') {
      const now = performance.now();
      if (now - this.lastHoverPickAt > 90) {
        this.lastHoverPickAt = now;
        void this.updateHoverReticle(e.clientX, e.clientY);
      }
    }
  };

  private onPointerUp = async (e: PointerEvent): Promise<void> => {
    if (this.isSculptingPortal) {
      this.isSculptingPortal = false;
      this.activeSculptPortal = null;
      this.syncMasksNow();
      return;
    }

    // Short primary click (< 6px travel): tear open a Rift at clicked 3D surface!
    if (e.button === 0 && !e.shiftKey) {
      const moved = Math.hypot(
        e.clientX - this.pointerDownPos.x,
        e.clientY - this.pointerDownPos.y
      );
      if (moved < 6) {
        const hit = await this.pickAtClient(e.clientX, e.clientY);
        const spawnPos = this.computePortalSpawnPoint(hit?.worldPosition ?? null, false);
        const hue = (this.portalHue + this.portals.count * 0.09) % 1;
        this.portals.spawnPortal({
          position: spawnPos,
          radius: 1.35,
          shape: this.activeShape,
          hue,
          animateIn: true,
        });
        this.syncMasksNow();
        this.audio.onPortalSpawn?.(1.35);
      }
    }
  };

  private onAltWheel = (e: WheelEvent): void => {
    if (!e.altKey) return;
    e.preventDefault();
    const list = this.portals.list;
    const latest = list[list.length - 1];
    if (!latest) return;
    const nextRadius = THREE.MathUtils.clamp(
      latest.targetRadius - e.deltaY * 0.003,
      0.3,
      7.0
    );
    this.portals.updatePortalRadius(latest.id, nextRadius);
    this.audio.onPortalResize?.(nextRadius);
  };

  private onHotkeys = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    switch (e.code) {
      case 'Space':
        e.preventDefault();
        this.triggerShockwave();
        break;
      case 'KeyR':
        this.setPortalShape(this.activeShape === 'sphere' ? 'cube' : 'sphere');
        break;
      case 'KeyF':
        this.toggleRealityInversion();
        break;
      case 'KeyG':
        this.toggleAutopilot();
        break;
      case 'KeyT':
        this.cycleVisionMode();
        break;
      case 'KeyZ':
        this.undoLastPortal();
        break;
      case 'KeyX':
        this.clearPortals();
        break;
    }
  };

  private computePortalSpawnPoint(
    pickedWorld: THREE.Vector3 | null,
    midAir: boolean
  ): THREE.Vector3 {
    const camPos = this.camera.position;
    if (pickedWorld) {
      const toCam = camPos.clone().sub(pickedWorld);
      const dist = toCam.length();
      if (dist > 0.2) {
        toCam.normalize();
        // Pull portal center slightly out from wall/cobbles so the 3D sphere hovers cleanly
        const pullOut = midAir ? Math.min(1.15, dist * 0.35) : Math.min(0.65, dist * 0.22);
        return pickedWorld.clone().addScaledVector(toCam, pullOut);
      }
      return pickedWorld.clone();
    }
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    return camPos.clone().addScaledVector(forward, 3.2);
  }

  private async pickAtClient(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    return this.runtime.pick({ camera: this.camera, x, y });
  }

  private async updateHoverReticle(clientX: number, clientY: number): Promise<void> {
    this.hoverPickController?.abort();
    const controller = new AbortController();
    this.hoverPickController = controller;

    const hit = await this.pickAtClientWithSignal(clientX, clientY, controller.signal);
    if (this.hoverPickController !== controller) return;
    this.hoverPickController = null;

    if (hit) {
      this.reticleGroup.visible = true;
      this.reticleGroup.position.copy(hit.worldPosition);
      this.reticleGroup.lookAt(this.camera.position);
      const scale = THREE.MathUtils.clamp(hit.distance * 0.14, 0.35, 3.5);
      this.reticleGroup.scale.setScalar(scale);
      this.rangefinderMeters = hit.distance;
    } else {
      this.reticleGroup.visible = false;
    }
  }

  private async pickAtClientWithSignal(
    clientX: number,
    clientY: number,
    signal: AbortSignal
  ) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    return this.runtime.pick({ camera: this.camera, x, y, signal });
  }

  // ─── Hand Telekinesis API ───────────────────────────────────────────────────
  async updateHandCursor(normX: number, normY: number): Promise<THREE.Vector3 | null> {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const clientX = rect.left + normX * rect.width;
    const clientY = rect.top + normY * rect.height;
    const hit = await this.pickAtClient(clientX, clientY);
    if (hit) {
      this.reticleGroup.visible = true;
      this.reticleGroup.position.copy(hit.worldPosition);
      this.reticleGroup.lookAt(this.camera.position);
      this.reticleGroup.scale.setScalar(
        THREE.MathUtils.clamp(hit.distance * 0.18, 0.45, 3.5)
      );
      this.rangefinderMeters = hit.distance;
      return hit.worldPosition;
    }
    return null;
  }

  async beginHandPortal(normX: number, normY: number): Promise<void> {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const hit = await this.pickAtClient(
      rect.left + normX * rect.width,
      rect.top + normY * rect.height
    );
    const spawnPos = this.computePortalSpawnPoint(hit?.worldPosition ?? null, true);
    const hue = (this.portalHue + this.portals.count * 0.09) % 1;
    this.activeHandPortal = this.portals.spawnPortal({
      position: spawnPos,
      radius: 0.85,
      shape: this.activeShape,
      hue,
      animateIn: false,
    });
    this.syncMasksNow();
    this.audio.onPortalSpawn?.(0.85);
  }

  scaleHandPortal(radiusMeters: number): void {
    const target =
      this.activeHandPortal ?? this.portals.list[this.portals.list.length - 1] ?? null;
    if (!target) return;
    this.portals.updatePortalRadius(target.id, radiusMeters);
    this.audio.onPortalResize?.(radiusMeters);
  }

  endHandPortal(): void {
    this.activeHandPortal = null;
    this.syncMasksNow();
  }

  // ─── Preset & World Loading ─────────────────────────────────────────────────
  applyPreset(preset: MultiversePreset): void {
    this.hasCustomCameraFromHash = false;
    this.realityInverted = false;
    this.lastInsidePortalId = null;
    this.activeShape = preset.defaultShape;
    this.portalHue = preset.portalHue;
    this.alignCenters = preset.alignCenters;
    this.gradeA = preset.gradeA;
    this.gradeB = preset.gradeB;
    this.pendingInitialPortals = preset.initialPortals;

    this.portals.clearAll();
    this.setWorlds(preset.worldAId, preset.worldBId, true);
  }

  loadFromSharedState(shared: ShareableRiftState): void {
    this.hasCustomCameraFromHash = Boolean(shared.cam && shared.tgt);
    this.realityInverted = Boolean(shared.inv);
    this.alignCenters = Boolean(shared.ac);
    this.activeShape = shared.sh === 'cube' ? 'cube' : 'sphere';
    this.portalHue = typeof shared.hue === 'number' ? shared.hue : 0.51;
    this.gradeA = shared.ga in COLOR_GRADES ? shared.ga : 'natural';
    this.gradeB = shared.gb in COLOR_GRADES ? shared.gb : 'upsideDown';
    this.pendingInitialPortals = undefined;

    this.setWorlds(shared.a, shared.b, false);

    if (shared.cam && shared.tgt) {
      this.cameraRig.setPose(
        new THREE.Vector3(...shared.cam),
        new THREE.Vector3(...shared.tgt)
      );
    }

    this.portals.loadSerialized(
      (shared.p ?? []).map((item, idx) => ({
        id: `shared-${idx}`,
        shape: item.s === 'cube' ? 'cube' : 'sphere',
        position: item.pos,
        radius: item.r,
        hue: item.h,
      }))
    );
    this.syncMasksNow();
  }

  setWorlds(worldAId: string, worldBId: string, resetCameraToWorldA = false): void {
    const entryA = getModelById(worldAId);
    const entryB = getModelById(worldBId);

    this.worldAId = entryA.id;
    this.worldBId = entryB.id;
    this.worldACustomName = null;
    this.worldBCustomName = null;
    this.worldBLocalCenter = null;

    if (resetCameraToWorldA && entryA.defaultCamPos && entryA.defaultCamTarget) {
      const camPos = new THREE.Vector3(...entryA.defaultCamPos);
      const camTgt = new THREE.Vector3(...entryA.defaultCamTarget);
      this.worldAFocus.copy(camTgt);
      this.cameraRig.setPose(camPos, camTgt);
    }

    this.mountWorldA(
      {
        kind: 'blurry',
        placeId: entryA.placeId,
        modelId: entryA.modelId,
      },
      true,
      resetCameraToWorldA && !entryA.defaultCamPos
    );

    this.mountWorldB(
      {
        kind: 'blurry',
        placeId: entryB.placeId,
        modelId: entryB.modelId,
      },
      true
    );
  }

  async loadLocalPlyFile(file: File, slot: 'A' | 'B'): Promise<void> {
    const buffer = await file.arrayBuffer();
    const check = inspectSplatPly(buffer);
    if (!check.valid) {
      throw new Error(`Invalid .ply splat file: ${check.errors.join(', ')}`);
    }
    const blob = new Blob([buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    this.customBlobUrls.push(url);

    if (slot === 'A') {
      this.worldACustomName = file.name;
      this.mountWorldA({ kind: 'ply', url }, false, true);
    } else {
      this.worldBCustomName = file.name;
      this.alignCenters = true;
      this.mountWorldB({ kind: 'ply', url }, false);
    }
  }

  private mountWorldA(
    source: SplatSource,
    isBlurryZUp: boolean,
    autoFrameOnBounds: boolean
  ): void {
    if (this.worldA) {
      this.scene.remove(this.worldA);
      this.worldA.dispose();
      this.worldA = null;
    }

    this.worldAStatus = 'connecting';
    const epoch = ++this.worldAEpoch;
    const { maskA } = this.portals.buildComplementaryMasks(this.realityInverted);

    const model = new GaussianSplat(this.runtime, {
      source,
      mask: maskA,
      colorAdjustments: COLOR_GRADES[this.gradeA].adjustments,
      revealAnimation: true,
      onLoadStart: () => {
        if (epoch === this.worldAEpoch) this.worldAStatus = 'loading';
      },
      onProgress: ({ phase, fraction }) => {
        if (epoch !== this.worldAEpoch) return;
        this.worldAStatus =
          fraction !== undefined ? `${phase} ${Math.round(fraction * 100)}%` : phase;
      },
      onLoad: () => {
        if (epoch === this.worldAEpoch) this.worldAStatus = 'streaming';
      },
      onError: (err) => {
        if (epoch === this.worldAEpoch) this.worldAStatus = `error: ${err.message}`;
      },
      onBounds: (bounds: SplatBounds | null, center: THREE.Vector3 | null) => {
        if ((!bounds && !center) || epoch !== this.worldAEpoch) return;
        const activeModel = this.worldA;
        const localCenter = center ?? bounds?.center;
        if (!activeModel || !localCenter) return;

        activeModel.updateMatrixWorld(true);
        const worldCenter = localCenter.clone().applyMatrix4(activeModel.matrixWorld);

        const entryA = getModelById(this.worldAId);
        if (autoFrameOnBounds && !this.hasCustomCameraFromHash) {
          this.worldAFocus.copy(worldCenter);
          this.cameraRig.setPose(
            worldCenter.clone().add(new THREE.Vector3(0, 0.35, 3.8)),
            worldCenter
          );
        } else if (entryA.defaultCamTarget && !this.worldACustomName) {
          this.worldAFocus.set(...entryA.defaultCamTarget);
        } else {
          this.worldAFocus.copy(worldCenter);
        }

        this.cameraRig.setAutopilotAnchor(this.worldAFocus);
        this.realignWorldB();
        this.spawnPendingInitialPortals();
      },
    });

    if (isBlurryZUp) {
      model.rotation.x = -Math.PI / 2;
    }
    model.updateMatrixWorld(true);
    model.setOptions({ modelToPlace: model.matrixWorld.clone() });

    this.worldA = model;
    this.scene.add(model);

    // If Seven Dials or another model with known focus is used, spawn initial portals right away
    const entryA = getModelById(this.worldAId);
    if (entryA.defaultCamTarget && !autoFrameOnBounds) {
      this.worldAFocus.set(...entryA.defaultCamTarget);
      this.cameraRig.setAutopilotAnchor(this.worldAFocus);
      this.spawnPendingInitialPortals();
    }
  }

  private mountWorldB(source: SplatSource, isBlurryZUp: boolean): void {
    if (this.worldB) {
      this.scene.remove(this.worldB);
      this.worldB.dispose();
      this.worldB = null;
    }

    this.worldBStatus = 'connecting';
    const epoch = ++this.worldBEpoch;
    const { maskB } = this.portals.buildComplementaryMasks(this.realityInverted);

    const model = new GaussianSplat(this.runtime, {
      source,
      mask: maskB,
      colorAdjustments: COLOR_GRADES[this.gradeB].adjustments,
      revealAnimation: false,
      onLoadStart: () => {
        if (epoch === this.worldBEpoch) this.worldBStatus = 'loading';
      },
      onProgress: ({ phase, fraction }) => {
        if (epoch !== this.worldBEpoch) return;
        this.worldBStatus =
          fraction !== undefined ? `${phase} ${Math.round(fraction * 100)}%` : phase;
      },
      onLoad: () => {
        if (epoch === this.worldBEpoch) this.worldBStatus = 'streaming';
      },
      onError: (err) => {
        if (epoch === this.worldBEpoch) this.worldBStatus = `error: ${err.message}`;
      },
      onBounds: (bounds: SplatBounds | null, center: THREE.Vector3 | null) => {
        if ((!bounds && !center) || epoch !== this.worldBEpoch) return;
        const localCenter = center ?? bounds?.center;
        if (localCenter) {
          this.worldBLocalCenter = localCenter.clone();
          this.realignWorldB();
        }
      },
    });

    if (isBlurryZUp) {
      model.rotation.x = -Math.PI / 2;
    }
    model.updateMatrixWorld(true);
    model.setOptions({ modelToPlace: model.matrixWorld.clone() });

    this.worldB = model;
    this.scene.add(model);
  }

  private realignWorldB(): void {
    if (!this.worldB) return;
    if (this.alignCenters && this.worldBLocalCenter) {
      const rotatedCenter = this.worldBLocalCenter
        .clone()
        .applyEuler(this.worldB.rotation);
      this.worldB.position.copy(this.worldAFocus).sub(rotatedCenter);
    } else {
      this.worldB.position.set(0, 0, 0);
    }
    this.worldB.updateMatrixWorld(true);
    const { maskB } = this.portals.buildComplementaryMasks(this.realityInverted);
    this.worldB.setOptions({
      mask: maskB,
      modelToPlace: this.worldB.matrixWorld.clone(),
    });
  }

  private spawnPendingInitialPortals(): void {
    if (!this.pendingInitialPortals) return;
    const defs = this.pendingInitialPortals;
    this.pendingInitialPortals = undefined;

    for (const def of defs) {
      const pos = this.worldAFocus
        .clone()
        .add(new THREE.Vector3(...def.offsetFromFocus));
      this.portals.spawnPortal({
        position: pos,
        radius: def.radius,
        shape: def.shape ?? this.activeShape,
        hue: def.hue ?? this.portalHue,
        animateIn: true,
      });
    }
    this.syncMasksNow();
  }

  // ─── Public Controls for HUD ────────────────────────────────────────────────
  setGrades(gradeA: ColorGradeId, gradeB: ColorGradeId): void {
    this.gradeA = gradeA;
    this.gradeB = gradeB;
    this.worldA?.setOptions({ colorAdjustments: COLOR_GRADES[gradeA].adjustments });
    this.worldB?.setOptions({ colorAdjustments: COLOR_GRADES[gradeB].adjustments });
  }

  setQualityPreset(preset: SplatQualityPreset | 'auto'): void {
    this.runtime.setQuality({ preset });
  }

  setPerformanceProfile(profile: PerformanceProfile): void {
    this.perfProfile = profile;
    const parent = this.renderer.domElement.parentElement;
    const width = parent?.clientWidth || window.innerWidth;
    const height = parent?.clientHeight || window.innerHeight;

    if (profile === 'turbo') {
      this.depthScale = 0.3;
      this.reticleGroup.visible = false;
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
      this.reticleGroup.visible = false;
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
      this.depthScale = 0.75;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.runtime.setOptions({
        stochasticRendering: 'onMotion',
        downResOnMotion: false,
      });
      this.runtime.setQuality({ preset: 'high' });
    }

    this.renderer.setSize(width, height);
  }

  setPortalShape(shape: PortalShapeKind): void {
    this.activeShape = shape;
  }

  setPortalHue(hue: number): void {
    this.portalHue = hue;
  }

  spawnPortalInFront(radius = 1.4): void {
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const origin = this.camera.position.clone().addScaledVector(forward, 2.75);
    const hue = (this.portalHue + this.portals.count * 0.09) % 1;
    this.portals.spawnPortal({
      position: origin,
      radius,
      shape: this.activeShape,
      hue,
      animateIn: true,
    });
    this.syncMasksNow();
    this.audio.onPortalSpawn?.(radius);
  }

  triggerShockwave(originOverride?: THREE.Vector3): void {
    if (originOverride) {
      this.shockwaveOrigin.copy(originOverride);
    } else if (this.reticleGroup.visible) {
      this.shockwaveOrigin.copy(this.reticleGroup.position);
    } else {
      this.shockwaveOrigin.copy(this.camera.position);
    }
    this.shockwaveRadius = 0.15;
    this.shockwaveLife = 1.0;
    this.audio.onShockwave?.();
  }

  toggleRealityInversion(): void {
    this.realityInverted = !this.realityInverted;
    this.inversionFlash = 1.0;
    this.lastInversionAt = performance.now();
    this.syncMasksNow();
    this.audio.onRealityInvert?.(this.realityInverted);
  }

  toggleAutopilot(): boolean {
    this.cameraRig.autopilot = !this.cameraRig.autopilot;
    if (this.cameraRig.autopilot && this.portals.count === 0) {
      this.spawnPortalInFront(1.45);
    }
    return this.cameraRig.autopilot;
  }

  cycleVisionMode(): VisionMode {
    this.visionMode = ((this.visionMode + 1) % 3) as VisionMode;
    this.compositeMat.uniforms.uVisionMode.value = this.visionMode;
    return this.visionMode;
  }

  undoLastPortal(): void {
    if (this.portals.removeLastPortal()) {
      this.syncMasksNow();
    }
  }

  clearPortals(): void {
    this.portals.clearAll();
    this.syncMasksNow();
  }

  exportShareableState(): ShareableRiftState {
    const p = this.camera.position;
    const t = this.cameraRig.target;
    return {
      a: this.worldAId,
      b: this.worldBId,
      ga: this.gradeA,
      gb: this.gradeB,
      inv: this.realityInverted,
      ac: this.alignCenters,
      sh: this.activeShape,
      hue: Number(this.portalHue.toFixed(2)),
      cam: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
      tgt: [Number(t.x.toFixed(2)), Number(t.y.toFixed(2)), Number(t.z.toFixed(2))],
      p: this.portals.serialize().map((item) => ({
        s: item.shape,
        pos: item.position,
        r: item.radius,
        h: item.hue,
      })),
    };
  }

  getCurrentSelection() {
    return {
      worldAId: this.worldAId,
      worldBId: this.worldBId,
      gradeA: this.gradeA,
      gradeB: this.gradeB,
      portalHue: this.portalHue,
    };
  }

  private syncMasksNow(): void {
    const masks = this.portals.tick(
      this.timer.getElapsed(),
      0,
      this.camera.position,
      this.realityInverted,
      true
    );
    if (masks) this.applyMasksToModels(masks.maskA, masks.maskB);
  }

  private applyMasksToModels(
    maskA: ReturnType<PortalManager['buildComplementaryMasks']>['maskA'],
    maskB: ReturnType<PortalManager['buildComplementaryMasks']>['maskB']
  ): void {
    if (this.worldA) {
      this.worldA.updateMatrixWorld(true);
      this.worldA.setOptions({
        mask: maskA,
        modelToPlace: this.worldA.matrixWorld.clone(),
      });
    }
    if (this.worldB) {
      this.worldB.updateMatrixWorld(true);
      this.worldB.setOptions({
        mask: maskB,
        modelToPlace: this.worldB.matrixWorld.clone(),
      });
    }
  }

  // ─── Frame Loop ─────────────────────────────────────────────────────────────
  private renderFrame = (timestamp: number): void => {
    if (this.disposed) return;

    this.timer.update(timestamp);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const elapsed = this.timer.getElapsed();

    this.cameraRig.update(dt);
    this.camera.updateMatrixWorld();

    // Check physical walk-through reality inversion when flying into a portal
    if (this.walkThroughEnabled && performance.now() - this.lastInversionAt > 1250) {
      const inside = this.portals.findContainingPortal(this.camera.position);
      if (inside && this.lastInsidePortalId !== inside.id) {
        this.lastInsidePortalId = inside.id;
        this.toggleRealityInversion();
      } else if (!inside) {
        this.lastInsidePortalId = null;
      }
    }

    // Periodic autopilot sonar waves
    if (this.cameraRig.autopilot && elapsed > this.nextAutopilotWaveAt) {
      this.nextAutopilotWaveAt = elapsed + 5.5;
      const firstPortal = this.portals.list[0];
      this.triggerShockwave(firstPortal?.position ?? this.worldAFocus);
    }

    // Advance shockwave & inversion flash
    if (this.shockwaveLife > 0.001) {
      this.shockwaveRadius += dt * 11.5;
      this.shockwaveLife = Math.max(0, this.shockwaveLife - dt * 0.42);
    }
    if (this.inversionFlash > 0.001) {
      this.inversionFlash = Math.max(0, this.inversionFlash - dt * 2.6);
    }

    // Advance portal meshes + throttled CSG masks
    const updatedMasks = this.portals.tick(
      elapsed,
      dt,
      this.camera.position,
      this.realityInverted,
      false
    );
    if (updatedMasks) {
      this.applyMasksToModels(updatedMasks.maskA, updatedMasks.maskB);
    }

    // Update spatial proximity drone audio
    const nearestDist = this.portals.nearestDistanceTo(this.camera.position);
    this.audio.onProximityUpdate?.(nearestDist, this.portals.count);

    // Forward center laser rangefinder probe (~1.5 Hz, skipped in Turbo to avoid GPU readback stalls)
    if (
      this.perfProfile !== 'turbo' &&
      timestamp - this.lastRangeProbeAt > 650 &&
      !this.reticleGroup.visible
    ) {
      this.lastRangeProbeAt = timestamp;
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      void this.runtime
        .probeDepth({
          origin: this.camera.position.clone(),
          direction: dir,
          maxDistance: 120,
        })
        .then((hit) => {
          if (hit && !this.reticleGroup.visible) {
            this.rangefinderMeters = hit.distance;
          }
        });
    }

    // Ensure render targets match drawing buffer size (depth pass runs at fractional scale!)
    this.renderer.getDrawingBufferSize(this.drawSize);
    const cw = Math.max(2, Math.floor(this.drawSize.x));
    const ch = Math.max(2, Math.floor(this.drawSize.y));
    const dw = Math.max(2, Math.floor(cw * this.depthScale));
    const dh = Math.max(2, Math.floor(ch * this.depthScale));
    if (this.colorTarget.width !== cw || this.colorTarget.height !== ch) {
      this.colorTarget.setSize(cw, ch);
      this.portals.setDepthBinding(this.depthPass.texture, cw, ch);
    }
    if (this.depthPass.width !== dw || this.depthPass.height !== dh) {
      this.depthPass.resize(dw, dh);
      this.compositeMat.uniforms.uResolution.value.set(dw, dh);
    }

    // 1. Update Blurry SplatRuntime with default framebuffer unbound
    this.renderer.setRenderTarget(null);
    this.runtime.update(this.camera, dt);

    // 2. Render fractional-res splat depth pass (throttled in Turbo when camera is still)
    let camMoved = false;
    const camElems = this.camera.matrixWorld.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(camElems[i] - this.lastCamMatrixElements[i]) > 1e-4) {
        camMoved = true;
        break;
      }
    }
    this.lastCamMatrixElements.set(camElems);

    this.depthFrameSkip++;
    const needDepth =
      this.perfProfile === 'ultra' ||
      Boolean(updatedMasks) ||
      this.shockwaveLife > 0.001 ||
      this.visionMode > 0 ||
      (camMoved && this.depthFrameSkip % (this.perfProfile === 'turbo' ? 2 : 1) === 0) ||
      this.depthFrameSkip % 18 === 0;

    if (needDepth) {
      this.depthPass.render(this.camera);
    }

    // 3. Render 3D scene (splats + splat-occluded portal rims + reticle) into float color target
    this.renderer.setRenderTarget(this.colorTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // 4. Composite dynamic 3D portal light on splats + seam chromatic aberration + LiDAR shockwave
    const u = this.compositeMat.uniforms;
    u.uTime.value = elapsed;
    u.uProjectionInverse.value.copy(this.camera.projectionMatrixInverse);
    u.uCameraWorld.value.copy(this.camera.matrixWorld);
    u.uCameraPos.value.copy(this.camera.position);
    u.uPortalCount.value = this.portals.writeShaderUniforms(
      u.uPortals.value as THREE.Vector4[],
      u.uPortalColors.value as THREE.Vector4[],
      u.uPortalQuats.value as THREE.Vector4[]
    );
    (u.uShockwave.value as THREE.Vector4).set(
      this.shockwaveOrigin.x,
      this.shockwaveOrigin.y,
      this.shockwaveOrigin.z,
      this.shockwaveRadius
    );
    u.uShockwaveLife.value = this.shockwaveLife;
    u.uInversionFlash.value = this.inversionFlash;

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);

    // FPS & HUD telemetry sampling
    this.frameCounter++;
    if (timestamp - this.fpsLastSample >= 500) {
      this.fps = Math.round(
        (this.frameCounter * 1000) / (timestamp - this.fpsLastSample)
      );
      this.frameCounter = 0;
      this.fpsLastSample = timestamp;
    }

    if (timestamp - this.lastTelemetryEmit >= 140) {
      this.lastTelemetryEmit = timestamp;
      const snap = this.runtime.getSnapshot();
      const entryA = getModelById(this.worldAId);
      const entryB = getModelById(this.worldBId);
      this.onTelemetry({
        fps: this.fps,
        residentSplats: snap.stats.residentSplats,
        renderedSplats: snap.stats.renderedSplats,
        effectivePreset: snap.quality.effectivePreset,
        worldAStatus: this.worldAStatus,
        worldBStatus: this.worldBStatus,
        worldAName: this.worldACustomName ?? entryA.name,
        worldBName: this.worldBCustomName ?? entryB.name,
        portalCount: this.portals.count,
        rangefinderMeters: this.rangefinderMeters,
        realityInverted: this.realityInverted,
        autopilot: this.cameraRig.autopilot,
        visionMode: this.visionMode,
        activeShape: this.activeShape,
        cameraCoords: [
          Number(this.camera.position.x.toFixed(2)),
          Number(this.camera.position.y.toFixed(2)),
          Number(this.camera.position.z.toFixed(2)),
        ],
      });
    }
  };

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
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('wheel', this.onAltWheel);
    canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onHotkeys);

    this.hoverPickController?.abort();
    this.cameraRig.dispose();
    this.portals.dispose();
    this.worldA?.dispose();
    this.worldB?.dispose();
    this.depthPass.dispose();
    this.colorTarget.dispose();
    this.compositeMat.dispose();
    this.runtime.dispose();
    this.renderer.dispose();
    canvas.remove();

    for (const url of this.customBlobUrls) {
      URL.revokeObjectURL(url);
    }
  }
}

export { MULTIVERSE_PRESETS };
