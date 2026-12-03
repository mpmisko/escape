import * as THREE from 'three';
import type {
  MaskCubeNode,
  MaskNodeOutput,
  MaskOutput,
  MaskSphereNode,
} from '@useblurry/sdk';
import type { PortalShapeKind, SerializedPortal } from '../data/presets';
import {
  MAX_SHADER_PORTALS,
  PORTAL_RIM_FRAG,
  PORTAL_RIM_VERT,
} from '../shaders/riftComposite.glsl';

export interface PortalInstance {
  id: string;
  shape: PortalShapeKind;
  position: THREE.Vector3;
  targetRadius: number;
  currentRadius: number;
  hue: number;
  rotation: THREE.Quaternion;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  createdAt: number;
  pulse: number;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  wireRing: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
}

const MASK_SYNC_INTERVAL_MS = 65; // ~15.4 Hz worker-friendly CSG mask updates during active animation

export class PortalManager {
  readonly group = new THREE.Group();
  private portals: PortalInstance[] = [];
  private readonly sphereGeo = new THREE.SphereGeometry(1, 48, 32);
  private readonly cubeGeo = new THREE.BoxGeometry(1.64, 1.64, 1.64, 4, 4, 4);
  private readonly sphereRingGeo = new THREE.EdgesGeometry(
    new THREE.IcosahedronGeometry(1.02, 2),
    18
  );
  private readonly cubeRingGeo = new THREE.EdgesGeometry(
    new THREE.BoxGeometry(1.67, 1.67, 1.67)
  );

  private splatDepthTex: THREE.Texture | null = null;
  private readonly resolution = new THREE.Vector2(1, 1);
  private lastMaskSyncAt = 0;
  private maskDirty = true;
  private idCounter = 1;

  constructor() {
    this.group.name = 'RiftPortals';
  }

  get list(): readonly PortalInstance[] {
    return this.portals;
  }

  get count(): number {
    return this.portals.length;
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
    radius: number;
    shape: PortalShapeKind;
    hue: number;
    animateIn?: boolean;
  }): PortalInstance {
    // Cap at MAX_SHADER_PORTALS (evict oldest if full)
    if (this.portals.length >= MAX_SHADER_PORTALS) {
      const oldest = this.portals.shift();
      if (oldest) this.disposeInstance(oldest);
    }

    const id = `rift-${this.idCounter++}`;
    const color = new THREE.Color().setHSL(((options.hue % 1) + 1) % 1, 0.95, 0.58);
    const mat = new THREE.ShaderMaterial({
      vertexShader: PORTAL_RIM_VERT,
      fragmentShader: PORTAL_RIM_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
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

    const geo = options.shape === 'cube' ? this.cubeGeo : this.sphereGeo;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;

    const ringGeo = options.shape === 'cube' ? this.cubeRingGeo : this.sphereRingGeo;
    const wireMat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wireRing = new THREE.LineSegments(ringGeo, wireMat);
    wireRing.frustumCulled = false;
    mesh.add(wireRing);

    const startRadius = options.animateIn === false ? options.radius : Math.max(0.18, options.radius * 0.2);
    mesh.position.copy(options.position);
    mesh.scale.setScalar(startRadius);

    const spinAxis = new THREE.Vector3(0.22, 1.0, 0.16).normalize();
    const instance: PortalInstance = {
      id,
      shape: options.shape,
      position: options.position.clone(),
      targetRadius: options.radius,
      currentRadius: startRadius,
      hue: options.hue,
      rotation: new THREE.Quaternion(),
      spinAxis,
      spinSpeed: options.shape === 'cube' ? 0.32 : 0.14,
      createdAt: performance.now(),
      pulse: 1.0,
      mesh,
      wireRing,
    };

    this.group.add(mesh);
    this.portals.push(instance);
    this.maskDirty = true;
    return instance;
  }

  updatePortalRadius(id: string, radius: number): void {
    const portal = this.portals.find((p) => p.id === id);
    if (!portal) return;
    const clamped = THREE.MathUtils.clamp(radius, 0.25, 8.0);
    portal.targetRadius = clamped;
    portal.currentRadius = clamped;
    portal.pulse = Math.max(portal.pulse, 0.65);
    portal.mesh.scale.setScalar(clamped);
    this.maskDirty = true;
  }

  updatePortalPosition(id: string, position: THREE.Vector3): void {
    const portal = this.portals.find((p) => p.id === id);
    if (!portal) return;
    portal.position.copy(position);
    portal.mesh.position.copy(position);
    this.maskDirty = true;
  }

  removeLastPortal(): boolean {
    const removed = this.portals.pop();
    if (!removed) return false;
    this.disposeInstance(removed);
    this.maskDirty = true;
    return true;
  }

  clearAll(): void {
    for (const p of this.portals) {
      this.disposeInstance(p);
    }
    this.portals = [];
    this.maskDirty = true;
  }

  loadSerialized(items: SerializedPortal[]): void {
    this.clearAll();
    for (const item of items.slice(0, MAX_SHADER_PORTALS)) {
      this.spawnPortal({
        position: new THREE.Vector3(...item.position),
        radius: item.radius,
        shape: item.shape,
        hue: item.hue,
        animateIn: false,
      });
    }
  }

  serialize(): SerializedPortal[] {
    return this.portals.map((p) => ({
      id: p.id,
      shape: p.shape,
      position: [
        Number(p.position.x.toFixed(3)),
        Number(p.position.y.toFixed(3)),
        Number(p.position.z.toFixed(3)),
      ],
      radius: Number(p.targetRadius.toFixed(3)),
      hue: Number(p.hue.toFixed(3)),
    }));
  }

  /**
   * Advances portal animations and returns updated complementary CSG masks
   * when due (throttled to ~15 Hz while animating, immediate on discrete settles).
   */
  tick(
    timeSeconds: number,
    deltaSeconds: number,
    cameraPos: THREE.Vector3,
    realityInverted: boolean,
    forceSync = false
  ): { maskA: MaskOutput | null; maskB: MaskOutput | null } | null {
    let anyAnimating = false;

    for (const p of this.portals) {
      const diff = p.targetRadius - p.currentRadius;
      if (Math.abs(diff) > 0.004) {
        p.currentRadius += diff * Math.min(1, deltaSeconds * 10.5);
        anyAnimating = true;
        this.maskDirty = true;
      } else if (p.currentRadius !== p.targetRadius) {
        p.currentRadius = p.targetRadius;
        this.maskDirty = true;
      }

      p.pulse = Math.max(0, p.pulse - deltaSeconds * 1.4);

      if (p.shape === 'cube') {
        const deltaQ = new THREE.Quaternion().setFromAxisAngle(
          p.spinAxis,
          p.spinSpeed * deltaSeconds
        );
        p.rotation.multiply(deltaQ).normalize();
        p.mesh.quaternion.copy(p.rotation);
        this.maskDirty = true;
      } else {
        p.wireRing.rotation.y = timeSeconds * 0.35;
        p.wireRing.rotation.x = Math.sin(timeSeconds * 0.5) * 0.25;
      }

      p.mesh.position.copy(p.position);
      p.mesh.scale.setScalar(Math.max(0.05, p.currentRadius));
      p.mesh.material.uniforms.uTime.value = timeSeconds;
      p.mesh.material.uniforms.uCameraPos.value.copy(cameraPos);
      p.mesh.material.uniforms.uActivePulse.value = p.pulse;
    }

    const now = performance.now();
    const due =
      forceSync ||
      (this.maskDirty && (!anyAnimating && this.portals.every((p) => p.shape !== 'cube')
        ? now - this.lastMaskSyncAt >= 28
        : now - this.lastMaskSyncAt >= MASK_SYNC_INTERVAL_MS));

    if (!due) return null;

    this.lastMaskSyncAt = now;
    this.maskDirty = false;
    return this.buildComplementaryMasks(realityInverted);
  }

  buildComplementaryMasks(realityInverted: boolean): {
    maskA: MaskOutput | null;
    maskB: MaskOutput | null;
  } {
    if (this.portals.length === 0) {
      // No portals: primary world shows 100%, secondary world shows 0% via tiny zero-radius include mask
      const emptyInclude: MaskOutput = {
        version: 1,
        mode: 'include',
        root: {
          id: 'dormant-seed',
          type: 'sphere',
          position: { x: 0, y: -99999, z: 0 },
          radius: 0.0001,
        },
      };
      return realityInverted
        ? { maskA: emptyInclude, maskB: null }
        : { maskA: null, maskB: emptyInclude };
    }

    const nodes: MaskNodeOutput[] = this.portals.map((p): MaskNodeOutput => {
      if (p.shape === 'cube') {
        const edge = p.currentRadius * 1.64;
        const cubeNode: MaskCubeNode = {
          id: p.id,
          type: 'cube',
          position: { x: p.position.x, y: p.position.y, z: p.position.z },
          scale: { x: edge, y: edge, z: edge },
          quaternion: {
            x: p.rotation.x,
            y: p.rotation.y,
            z: p.rotation.z,
            w: p.rotation.w,
          },
        };
        return cubeNode;
      }
      const sphereNode: MaskSphereNode = {
        id: p.id,
        type: 'sphere',
        position: { x: p.position.x, y: p.position.y, z: p.position.z },
        radius: p.currentRadius,
      };
      return sphereNode;
    });

    const root: MaskNodeOutput =
      nodes.length === 1
        ? nodes[0]
        : {
            id: 'rift-union',
            type: 'union',
            children: nodes,
          };

    const modeA: 'include' | 'exclude' = realityInverted ? 'include' : 'exclude';
    const modeB: 'include' | 'exclude' = realityInverted ? 'exclude' : 'include';

    return {
      maskA: { version: 1, mode: modeA, root },
      maskB: { version: 1, mode: modeB, root },
    };
  }

  writeShaderUniforms(
    uPortals: THREE.Vector4[],
    uPortalColors: THREE.Vector4[],
    uPortalQuats: THREE.Vector4[]
  ): number {
    const count = Math.min(this.portals.length, MAX_SHADER_PORTALS);
    const tmpColor = new THREE.Color();
    const invQ = new THREE.Quaternion();

    for (let i = 0; i < MAX_SHADER_PORTALS; i++) {
      if (i < count) {
        const p = this.portals[i];
        uPortals[i].set(p.position.x, p.position.y, p.position.z, p.currentRadius);
        tmpColor.setHSL(((p.hue % 1) + 1) % 1, 0.95, 0.58);
        uPortalColors[i].set(
          tmpColor.r,
          tmpColor.g,
          tmpColor.b,
          p.shape === 'cube' ? 1.0 : 0.0
        );
        invQ.copy(p.rotation).invert();
        uPortalQuats[i].set(invQ.x, invQ.y, invQ.z, invQ.w);
      } else {
        uPortals[i].set(0, 0, 0, 0);
        uPortalColors[i].set(0, 0, 0, 0);
        uPortalQuats[i].set(0, 0, 0, 1);
      }
    }
    return count;
  }

  nearestDistanceTo(pos: THREE.Vector3): number {
    let best = Infinity;
    for (const p of this.portals) {
      const d = Math.max(0, pos.distanceTo(p.position) - p.currentRadius);
      if (d < best) best = d;
    }
    return best;
  }

  findContainingPortal(pos: THREE.Vector3): PortalInstance | null {
    for (const p of this.portals) {
      if (p.shape === 'cube') {
        const half = p.currentRadius * 0.82;
        const local = pos.clone().sub(p.position).applyQuaternion(p.rotation.clone().invert());
        if (
          Math.abs(local.x) < half &&
          Math.abs(local.y) < half &&
          Math.abs(local.z) < half
        ) {
          return p;
        }
      } else if (pos.distanceTo(p.position) < p.currentRadius * 0.92) {
        return p;
      }
    }
    return null;
  }

  private disposeInstance(instance: PortalInstance): void {
    this.group.remove(instance.mesh);
    instance.mesh.material.dispose();
    instance.wireRing.material.dispose();
  }

  dispose(): void {
    this.clearAll();
    this.sphereGeo.dispose();
    this.cubeGeo.dispose();
    this.sphereRingGeo.dispose();
    this.cubeRingGeo.dispose();
  }
}
