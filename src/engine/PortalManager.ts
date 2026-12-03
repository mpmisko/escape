import * as THREE from 'three';
import type {
  MaskCubeNode,
  MaskNodeOutput,
  MaskOutput,
  MaskSphereNode,
} from '@useblurry/sdk';
import {
  MAX_SHADER_PORTALS,
  PORTAL_RIM_FRAG,
  PORTAL_RIM_VERT,
} from '../shaders/riftComposite.glsl';

export type PortalShapeKind = 'sphere' | 'cube';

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
  expiresAt: number;
  collapsing: boolean;
  playerCreated: boolean;
  pulse: number;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  wireRing: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
}

const MASK_SYNC_INTERVAL_MS = 70;

export class PortalManager {
  readonly group = new THREE.Group();
  private portals: PortalInstance[] = [];
  private readonly sphereGeo = new THREE.SphereGeometry(1, 40, 28);
  private readonly cubeGeo = new THREE.BoxGeometry(1.64, 1.64, 1.64, 3, 3, 3);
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
    shape?: PortalShapeKind;
    hue: number;
    ttlSeconds?: number;
    playerCreated?: boolean;
  }): PortalInstance {
    if (this.portals.length >= MAX_SHADER_PORTALS) {
      // Prefer evicting oldest non-player portal first
      const victimIdx = this.portals.findIndex((p) => !p.playerCreated);
      const idx = victimIdx >= 0 ? victimIdx : 0;
      const [removed] = this.portals.splice(idx, 1);
      if (removed) this.disposeInstance(removed);
    }

    const shape = options.shape ?? 'sphere';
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

    const geo = shape === 'cube' ? this.cubeGeo : this.sphereGeo;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;

    const ringGeo = shape === 'cube' ? this.cubeRingGeo : this.sphereRingGeo;
    const wireMat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wireRing = new THREE.LineSegments(ringGeo, wireMat);
    wireRing.frustumCulled = false;
    mesh.add(wireRing);

    const startRadius = 0.14;
    mesh.position.copy(options.position);
    mesh.scale.setScalar(startRadius);

    const now = performance.now();
    const expiresAt =
      options.ttlSeconds !== undefined ? now + options.ttlSeconds * 1000 : Infinity;

    const instance: PortalInstance = {
      id,
      shape,
      position: options.position.clone(),
      targetRadius: options.radius,
      currentRadius: startRadius,
      hue: options.hue,
      rotation: new THREE.Quaternion(),
      spinAxis: new THREE.Vector3(0.22, 1.0, 0.16).normalize(),
      spinSpeed: shape === 'cube' ? 0.38 : 0.16,
      createdAt: now,
      expiresAt,
      collapsing: false,
      playerCreated: Boolean(options.playerCreated),
      pulse: 1.0,
      mesh,
      wireRing,
    };

    this.group.add(mesh);
    this.portals.push(instance);
    this.maskDirty = true;
    return instance;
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
    inBreachLayer: boolean,
    forceSync = false,
    onPortalCollapsed?: (pos: THREE.Vector3) => void
  ): { maskA: MaskOutput | null; maskB: MaskOutput | null } | null {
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
        p.currentRadius += diff * Math.min(1, deltaSeconds * (p.collapsing ? 8.5 : 7.0));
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

      // Flicker violently in final 2.8s before collapse!
      if (!p.collapsing && msLeft < 2800) {
        p.pulse = 0.5 + 0.5 * Math.sin(timeSeconds * 28.0);
        p.wireRing.material.opacity = 0.15 + p.pulse * 0.55;
      } else {
        p.pulse = Math.max(0, p.pulse - deltaSeconds * 1.4);
      }

      if (p.shape === 'cube') {
        const dq = new THREE.Quaternion().setFromAxisAngle(
          p.spinAxis,
          p.spinSpeed * deltaSeconds
        );
        p.rotation.multiply(dq).normalize();
        p.mesh.quaternion.copy(p.rotation);
        this.maskDirty = true;
      } else {
        p.wireRing.rotation.y = timeSeconds * 0.42;
        p.wireRing.rotation.x = Math.sin(timeSeconds * 0.6) * 0.28;
      }

      p.mesh.position.copy(p.position);
      p.mesh.scale.setScalar(Math.max(0.05, p.currentRadius));
      p.mesh.material.uniforms.uTime.value = timeSeconds;
      p.mesh.material.uniforms.uCameraPos.value.copy(cameraPos);
      p.mesh.material.uniforms.uActivePulse.value = p.pulse;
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
    return this.buildComplementaryMasks(inBreachLayer);
  }

  buildComplementaryMasks(inBreachLayer: boolean): {
    maskA: MaskOutput | null;
    maskB: MaskOutput | null;
  } {
    const active = this.portals.filter((p) => p.currentRadius >= 0.08);
    if (active.length === 0) {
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
      return inBreachLayer
        ? { maskA: emptyInclude, maskB: null }
        : { maskA: null, maskB: emptyInclude };
    }

    const nodes: MaskNodeOutput[] = active.map((p): MaskNodeOutput => {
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

    const modeA: 'include' | 'exclude' = inBreachLayer ? 'include' : 'exclude';
    const modeB: 'include' | 'exclude' = inBreachLayer ? 'exclude' : 'include';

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
      if (Math.hypot(dx, dy, dz) < p.currentRadius * 0.95) {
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
