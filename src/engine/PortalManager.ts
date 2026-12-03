import * as THREE from 'three';
import type {
  MaskNodeOutput,
  MaskOutput,
  MaskSphereNode,
} from '@useblurry/sdk';
import { ESCAPE_SECTORS, type MapIndex } from '../data/sectors';
import {
  MAX_SHADER_PORTALS,
  PORTAL_GROUND_FRAG,
  PORTAL_GROUND_VERT,
  PORTAL_RIM_FRAG,
  PORTAL_RIM_VERT,
} from '../shaders/riftComposite.glsl';

export interface PortalInstance {
  id: string;
  targetMapIndex: MapIndex;
  position: THREE.Vector3;
  targetRadius: number;
  currentRadius: number;
  hue: number;
  createdAt: number;
  expiresAt: number;
  collapsing: boolean;
  playerCreated: boolean;
  pulse: number;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  groundRing: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
}

export interface ProjectedPortalMarker {
  id: string;
  targetMapIndex: MapIndex;
  targetMapName: string;
  accentHex: string;
  screenX: number; // 0..1 normalized viewport X
  screenY: number; // 0..1 normalized viewport Y
  distance: number;
  collapsing: boolean;
  playerCreated: boolean;
}

const MASK_SYNC_INTERVAL_MS = 65;

export class PortalManager {
  readonly group = new THREE.Group();
  private portals: PortalInstance[] = [];

  // High-subdivision ultra-smooth sphere (zero polygonal facets or wireframe cages!)
  private readonly sphereGeo = new THREE.SphereGeometry(1, 64, 48);
  private readonly groundQuadGeo = new THREE.PlaneGeometry(1, 1);

  private splatDepthTex: THREE.Texture | null = null;
  private readonly resolution = new THREE.Vector2(1, 1);
  private readonly projScratch = new THREE.Vector3();
  private readonly camForwardScratch = new THREE.Vector3();
  private readonly toPortalScratch = new THREE.Vector3();
  private lastMaskSyncAt = 0;
  private maskDirty = true;
  private idCounter = 1;

  constructor() {
    this.group.name = 'RiftPortals';
    this.groundQuadGeo.rotateX(-Math.PI / 2);
  }

  get list(): readonly PortalInstance[] {
    return this.portals;
  }

  get count(): number {
    return this.portals.length;
  }

  markDirty(): void {
    this.maskDirty = true;
  }

  setDepthBinding(depthTex: THREE.Texture | null, width: number, height: number): void {
    this.splatDepthTex = depthTex;
    this.resolution.set(width, height);
    for (const p of this.portals) {
      p.mesh.material.uniforms.uSplatDepth.value = depthTex;
      p.mesh.material.uniforms.uResolution.value.copy(this.resolution);
    }
  }

  spawnPortal(options: {
    position: THREE.Vector3;
    targetMapIndex: MapIndex;
    radius: number;
    ttlSeconds?: number;
    playerCreated?: boolean;
  }): PortalInstance {
    if (this.portals.length >= MAX_SHADER_PORTALS) {
      const victimIdx = this.portals.findIndex((p) => !p.playerCreated);
      const idx = victimIdx >= 0 ? victimIdx : 0;
      const [removed] = this.portals.splice(idx, 1);
      if (removed) this.disposeInstance(removed);
    }

    const id = `rift-${this.idCounter++}`;
    const sector = ESCAPE_SECTORS[options.targetMapIndex] ?? ESCAPE_SECTORS[0];
    const hue = sector.portalHue;
    const color = new THREE.Color().setHSL(((hue % 1) + 1) % 1, 0.92, 0.58);

    const mat = new THREE.ShaderMaterial({
      vertexShader: PORTAL_RIM_VERT,
      fragmentShader: PORTAL_RIM_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSplatDepth: { value: this.splatDepthTex },
        uResolution: { value: this.resolution.clone() },
        uTime: { value: 0 },
        uColor: { value: color },
        uCameraPos: { value: new THREE.Vector3() },
        uActivePulse: { value: 1.0 },
      },
    });

    const mesh = new THREE.Mesh(this.sphereGeo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;

    // Ground-anchored energy ring flat on the cobblestones beneath the portal
    const groundMat = new THREE.ShaderMaterial({
      vertexShader: PORTAL_GROUND_VERT,
      fragmentShader: PORTAL_GROUND_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: color.clone() },
        uTime: { value: 0 },
      },
    });
    const groundRing = new THREE.Mesh(this.groundQuadGeo, groundMat);
    groundRing.frustumCulled = false;
    groundRing.renderOrder = 9;

    const startRadius = 0.12;
    mesh.position.copy(options.position);
    mesh.scale.setScalar(startRadius);

    groundRing.position.set(
      options.position.x,
      options.position.y - 1.32,
      options.position.z
    );
    groundRing.scale.setScalar(startRadius * 2.4);

    const now = performance.now();
    const expiresAt =
      options.ttlSeconds !== undefined ? now + options.ttlSeconds * 1000 : Infinity;

    const instance: PortalInstance = {
      id,
      targetMapIndex: options.targetMapIndex,
      position: options.position.clone(),
      targetRadius: options.radius,
      currentRadius: startRadius,
      hue,
      createdAt: now,
      expiresAt,
      collapsing: false,
      playerCreated: Boolean(options.playerCreated),
      pulse: 1.0,
      mesh,
      groundRing,
    };

    this.group.add(mesh, groundRing);
    this.portals.push(instance);
    this.maskDirty = true;
    return instance;
  }

  setPortalTargetMap(portal: PortalInstance, newTarget: MapIndex): void {
    portal.targetMapIndex = newTarget;
    const sec = ESCAPE_SECTORS[newTarget] ?? ESCAPE_SECTORS[0];
    portal.hue = sec.portalHue;
    const color = new THREE.Color().setHSL(((portal.hue % 1) + 1) % 1, 0.92, 0.58);
    portal.mesh.material.uniforms.uColor.value.copy(color);
    portal.groundRing.material.uniforms.uColor.value.copy(color);
    this.maskDirty = true;
  }

  retargetAfterMapJump(
    crossedPortal: PortalInstance,
    prevMap: MapIndex,
    newMap: MapIndex,
    fallbackSlotMap: MapIndex
  ): void {
    this.setPortalTargetMap(crossedPortal, prevMap);
    const otherTarget = fallbackSlotMap !== newMap ? fallbackSlotMap : prevMap;

    for (const p of this.portals) {
      if (p.id === crossedPortal.id) continue;
      if (p.targetMapIndex === newMap) {
        this.setPortalTargetMap(p, otherTarget);
      }
    }
    this.maskDirty = true;
  }

  hasOpenPortalTo(mapIndex: MapIndex): boolean {
    return this.portals.some((p) => !p.collapsing && p.targetMapIndex === mapIndex);
  }

  evictPortalsTargeting(mapIndex: MapIndex): void {
    for (let i = this.portals.length - 1; i >= 0; i--) {
      if (this.portals[i].targetMapIndex === mapIndex) {
        const [removed] = this.portals.splice(i, 1);
        if (removed) this.disposeInstance(removed);
        this.maskDirty = true;
      }
    }
  }

  clearAll(): void {
    for (const p of this.portals) {
      this.disposeInstance(p);
    }
    this.portals = [];
    this.maskDirty = true;
  }

  tick(
    timeSeconds: number,
    deltaSeconds: number,
    cameraPos: THREE.Vector3,
    activeMapIndex: MapIndex,
    slotMapIndices: readonly [MapIndex, MapIndex, MapIndex],
    forceSync = false,
    onPortalCollapsed?: (pos: THREE.Vector3) => void
  ): Array<MaskOutput | null> | null {
    const now = performance.now();
    let anyAnimating = false;

    for (let i = this.portals.length - 1; i >= 0; i--) {
      const p = this.portals[i];
      const msLeft = p.expiresAt - now;

      if (!p.collapsing && msLeft <= 0) {
        p.collapsing = true;
        p.targetRadius = 0;
        onPortalCollapsed?.(p.position.clone());
      }

      const diff = p.targetRadius - p.currentRadius;
      if (Math.abs(diff) > 0.005) {
        p.currentRadius += diff * Math.min(1, deltaSeconds * (p.collapsing ? 8.0 : 5.5));
        anyAnimating = true;
        this.maskDirty = true;
      } else if (p.currentRadius !== p.targetRadius) {
        p.currentRadius = p.targetRadius;
        this.maskDirty = true;
      }

      if (p.collapsing && p.currentRadius < 0.08) {
        this.portals.splice(i, 1);
        this.disposeInstance(p);
        this.maskDirty = true;
        continue;
      }

      // Gentle destabilization pulse in final 2.8s before closing
      if (!p.collapsing && msLeft < 2800) {
        p.pulse = 0.5 + 0.5 * Math.sin(timeSeconds * 22.0);
      } else {
        p.pulse = Math.max(0, p.pulse - deltaSeconds * 1.4);
      }

      // Subtle organic breathing on radius scale
      const breath = 1.0 + Math.sin(timeSeconds * 2.1 + i * 1.7) * 0.014;
      const rVis = Math.max(0.05, p.currentRadius * breath);

      p.mesh.position.copy(p.position);
      p.mesh.scale.setScalar(rVis);
      p.mesh.material.uniforms.uTime.value = timeSeconds;
      p.mesh.material.uniforms.uCameraPos.value.copy(cameraPos);
      p.mesh.material.uniforms.uActivePulse.value = p.pulse;

      p.groundRing.position.set(p.position.x, p.position.y - 1.32, p.position.z);
      p.groundRing.scale.setScalar(rVis * 2.35);
      p.groundRing.material.uniforms.uTime.value = timeSeconds;
    }

    const due =
      forceSync ||
      (this.maskDirty &&
        (!anyAnimating
          ? now - this.lastMaskSyncAt >= 28
          : now - this.lastMaskSyncAt >= MASK_SYNC_INTERVAL_MS));

    if (!due) return null;

    this.lastMaskSyncAt = now;
    this.maskDirty = false;
    return this.buildSlotMasks(activeMapIndex, slotMapIndices);
  }

  private portalToSphereNode(p: PortalInstance): MaskSphereNode {
    return {
      id: p.id,
      type: 'sphere',
      position: { x: p.position.x, y: p.position.y, z: p.position.z },
      radius: p.currentRadius,
    };
  }

  /**
   * Builds 3D CSG masks for our 3 streaming Splat slots:
   * - Active map slot: `exclude` all open portals (or `null` when 0 portals)
   * - Preview map slots: `include` matching portals (or tiny underground pre-warm sphere so
   *   its worker streams street data into GPU memory with zero drawn splats!)
   */
  buildSlotMasks(
    activeMapIndex: MapIndex,
    slotMapIndices: readonly [MapIndex, MapIndex, MapIndex]
  ): Array<MaskOutput | null> {
    const active = this.portals.filter((p) => p.currentRadius >= 0.08);
    const out: Array<MaskOutput | null> = [null, null, null];

    const allNodes: MaskNodeOutput[] = active.map((p) => this.portalToSphereNode(p));
    const excludeRoot: MaskNodeOutput | null =
      allNodes.length === 0
        ? null
        : allNodes.length === 1
        ? allNodes[0]
        : { id: 'rift-exclude-all', type: 'union', children: allNodes };

    for (let s = 0; s < 3; s++) {
      const slotMap = slotMapIndices[s];
      if (slotMap === activeMapIndex) {
        out[s] = excludeRoot
          ? { version: 1, mode: 'exclude', root: excludeRoot }
          : null;
      } else {
        const matching = active.filter((p) => p.targetMapIndex === slotMap);
        if (matching.length === 0) {
          // Underground pre-warm seed: keeps LoD worker streaming around camera with 0 visible splats!
          out[s] = {
            version: 1,
            mode: 'include',
            root: {
              id: `prewarm-slot-${s}`,
              type: 'sphere',
              position: { x: 0, y: -999, z: 0 },
              radius: 0.01,
            },
          };
        } else {
          const nodes = matching.map((p) => this.portalToSphereNode(p));
          const root: MaskNodeOutput =
            nodes.length === 1
              ? nodes[0]
              : { id: `rift-include-${s}`, type: 'union', children: nodes };
          out[s] = { version: 1, mode: 'include', root };
        }
      }
    }

    return out;
  }

  writeShaderUniforms(
    uPortals: THREE.Vector4[],
    uPortalColors: THREE.Vector4[],
    uPortalQuats: THREE.Vector4[],
    uPortalTargetMaps?: number[]
  ): number {
    const count = Math.min(this.portals.length, MAX_SHADER_PORTALS);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < MAX_SHADER_PORTALS; i++) {
      if (i < count) {
        const p = this.portals[i];
        uPortals[i].set(p.position.x, p.position.y, p.position.z, p.currentRadius);
        tmpColor.setHSL(((p.hue % 1) + 1) % 1, 0.92, 0.58);
        uPortalColors[i].set(tmpColor.r, tmpColor.g, tmpColor.b, 0.0);
        uPortalQuats[i].set(0, 0, 0, 1);
        if (uPortalTargetMaps) uPortalTargetMaps[i] = p.targetMapIndex;
      } else {
        uPortals[i].set(0, 0, 0, 0);
        uPortalColors[i].set(0, 0, 0, 0);
        uPortalQuats[i].set(0, 0, 0, 1);
        if (uPortalTargetMaps) uPortalTargetMaps[i] = -1;
      }
    }
    return count;
  }

  getProjectedMarkers(camera: THREE.Camera): ProjectedPortalMarker[] {
    const out: ProjectedPortalMarker[] = [];
    camera.getWorldDirection(this.camForwardScratch);

    for (const p of this.portals) {
      if (p.currentRadius < 0.4) continue;
      const dist = camera.position.distanceTo(p.position);
      if (dist > 17.5 || dist < 0.7) continue;

      this.toPortalScratch.copy(p.position).sub(camera.position).normalize();
      if (this.camForwardScratch.dot(this.toPortalScratch) < 0.22) continue;

      this.projScratch.set(
        p.position.x,
        p.position.y + p.currentRadius * 1.06,
        p.position.z
      );
      this.projScratch.project(camera);

      if (this.projScratch.z < -1 || this.projScratch.z > 1) continue;
      const screenX = (this.projScratch.x + 1) * 0.5;
      const screenY = (1 - this.projScratch.y) * 0.5;
      if (screenX < 0.05 || screenX > 0.95 || screenY < 0.08 || screenY > 0.92) continue;

      const sec = ESCAPE_SECTORS[p.targetMapIndex] ?? ESCAPE_SECTORS[0];
      out.push({
        id: p.id,
        targetMapIndex: p.targetMapIndex,
        targetMapName: sec.name,
        accentHex: sec.accentHex,
        screenX,
        screenY,
        distance: Math.max(0, dist - p.currentRadius),
        collapsing: p.collapsing || p.expiresAt - performance.now() < 2800,
        playerCreated: p.playerCreated,
      });
    }
    return out;
  }

  nearestPortalInfo(pos: THREE.Vector3): { distance: number; position: THREE.Vector3 | null } {
    let best = Infinity;
    let bestPos: THREE.Vector3 | null = null;
    for (const p of this.portals) {
      if (p.collapsing) continue;
      const d = Math.max(0, pos.distanceTo(p.position) - p.currentRadius);
      if (d < best) {
        best = d;
        bestPos = p.position;
      }
    }
    return { distance: best, position: bestPos };
  }

  findContainingPortal(pos: THREE.Vector3): PortalInstance | null {
    for (const p of this.portals) {
      if (p.collapsing || p.currentRadius < 0.55) continue;
      const dx = pos.x - p.position.x;
      const dz = pos.z - p.position.z;
      const dy = pos.y - p.position.y;
      if (Math.hypot(dx, dy, dz) < p.currentRadius * 1.02) {
        return p;
      }
    }
    return null;
  }

  private disposeInstance(instance: PortalInstance): void {
    this.group.remove(instance.mesh, instance.groundRing);
    instance.mesh.material.dispose();
    instance.groundRing.material.dispose();
  }

  dispose(): void {
    this.clearAll();
    this.sphereGeo.dispose();
    this.groundQuadGeo.dispose();
  }
}
