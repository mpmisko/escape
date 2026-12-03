import * as THREE from 'three';
import type { MapIndex } from '../data/sectors';
import { MAX_SHADER_PORTALS } from '../shaders/riftComposite.glsl';

export type { MapIndex };

const ENTITY_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vLinearDepth;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 mv = viewMatrix * wp;
  vLinearDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const ENTITY_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uSplatDepth;
uniform vec2 uResolution;
uniform int uEntityDim;
uniform int uPlayerDim;
uniform int uPortalCount;
uniform vec4 uPortals[6];
uniform int uPortalTargets[6];

uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform vec3 uCameraPos;
uniform float uOpacity;
uniform float uConeFade; // 1.0 for volumetric searchlight/beacon cones, 0.0 for solid parts
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vLinearDepth;
varying vec2 vUv;

void main() {
  // 1. Multi-map portal clipping:
  // - Entities on ANOTHER map (uEntityDim != uPlayerDim) are ONLY visible inside portals targeting that exact map!
  // - Entities on YOUR current map are carved out inside open portal spheres so they don't float inside another map's window.
  if (uEntityDim != uPlayerDim) {
    bool insideMatchingPortal = false;
    for (int i = 0; i < 6; i++) {
      if (i >= uPortalCount) break;
      if (uPortalTargets[i] == uEntityDim && distance(vWorldPos, uPortals[i].xyz) <= uPortals[i].w) {
        insideMatchingPortal = true;
        break;
      }
    }
    if (!insideMatchingPortal) discard;
  } else {
    for (int i = 0; i < 6; i++) {
      if (i >= uPortalCount) break;
      if (distance(vWorldPos, uPortals[i].xyz) < uPortals[i].w * 0.94) {
        discard;
      }
    }
  }

  // 2. Occlude behind nearer real-world Gaussian splats
  vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  vec4 sd = texture2D(uSplatDepth, screenUv);
  if (sd.a > 0.001 && sd.r > 0.0 && vLinearDepth > sd.r + 0.06) {
    discard;
  }

  vec3 viewDir = normalize(uCameraPos - vWorldPos);
  float fresnel = pow(1.0 - abs(dot(normalize(vNormalW), viewDir)), 2.4);

  if (uConeFade > 0.5) {
    float tipFade = smoothstep(0.0, 0.92, vUv.y);
    float edgeSoft = pow(abs(dot(normalize(vNormalW), viewDir)), 1.35);
    float scanBands = 0.8 + 0.2 * sin(vUv.y * 40.0 - uTime * 9.0);
    float alpha = uOpacity * tipFade * edgeSoft * scanBands;
    if (alpha < 0.008) discard;
    gl_FragColor = vec4(uEmissive, alpha);
    return;
  }

  vec3 col = uBaseColor * 0.35 + uEmissive * (0.65 + fresnel * 0.95);
  gl_FragColor = vec4(col, uOpacity);
}
`;

export interface SharedEntityUniformContext {
  splatDepth: { value: THREE.Texture | null };
  resolution: { value: THREE.Vector2 };
  playerDim: { value: number };
  portalCount: { value: number };
  portals: { value: THREE.Vector4[] };
  portalTargets: { value: number[] };
  cameraPos: { value: THREE.Vector3 };
  time: { value: number };
}

export function createSharedEntityContext(): SharedEntityUniformContext {
  return {
    splatDepth: { value: null },
    resolution: { value: new THREE.Vector2(1, 1) },
    playerDim: { value: 0 },
    portalCount: { value: 0 },
    portals: {
      value: Array.from({ length: MAX_SHADER_PORTALS }, () => new THREE.Vector4()),
    },
    portalTargets: {
      value: new Array(MAX_SHADER_PORTALS).fill(-1),
    },
    cameraPos: { value: new THREE.Vector3() },
    time: { value: 0 },
  };
}

function makeEntityMaterial(
  ctx: SharedEntityUniformContext,
  opts: {
    dim: MapIndex;
    baseColor: string;
    emissive: string;
    opacity?: number;
    coneFade?: boolean;
    additive?: boolean;
    wireframe?: boolean;
  }
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: ENTITY_VERT,
    fragmentShader: ENTITY_FRAG,
    transparent: Boolean(opts.additive || (opts.opacity !== undefined && opts.opacity < 1)),
    depthWrite: !opts.additive,
    depthTest: true,
    side: opts.coneFade ? THREE.DoubleSide : THREE.FrontSide,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    wireframe: Boolean(opts.wireframe),
    uniforms: {
      uSplatDepth: ctx.splatDepth,
      uResolution: ctx.resolution,
      uPlayerDim: ctx.playerDim,
      uPortalCount: ctx.portalCount,
      uPortals: ctx.portals,
      uPortalTargets: ctx.portalTargets,
      uCameraPos: ctx.cameraPos,
      uTime: ctx.time,
      uEntityDim: { value: opts.dim },
      uBaseColor: { value: new THREE.Color(opts.baseColor) },
      uEmissive: { value: new THREE.Color(opts.emissive) },
      uOpacity: { value: opts.opacity ?? 1.0 },
      uConeFade: { value: opts.coneFade ? 1.0 : 0.0 },
    },
  });
}

export type HunterState = 'patrol' | 'alert' | 'chase';

export interface HunterUnit {
  id: string;
  mapIndex: MapIndex;
  state: HunterState;
  position: THREE.Vector3;
  yaw: number;
  waypoint: THREE.Vector3;
  alertTarget: THREE.Vector3;
  alertTimer: number;
  attackCooldown: number;
  phaseOffset: number;

  root: THREE.Group;
  ringOuter: THREE.Mesh;
  ringInner: THREE.Mesh;
  coreMesh: THREE.Mesh;
  eyeMat: THREE.ShaderMaterial;
  coneMat: THREE.ShaderMaterial;
  allMaterials: THREE.ShaderMaterial[];
}

export class HunterSwarm {
  readonly group = new THREE.Group();
  readonly units: HunterUnit[] = [];
  private readonly ctx: SharedEntityUniformContext;

  private readonly coreGeo = new THREE.OctahedronGeometry(0.36, 1);
  private readonly ringOuterGeo = new THREE.TorusGeometry(0.58, 0.032, 8, 28);
  private readonly ringInnerGeo = new THREE.TorusGeometry(0.45, 0.026, 8, 24);
  private readonly eyeGeo = new THREE.SphereGeometry(0.15, 16, 16);
  private readonly coneGeo: THREE.ConeGeometry;

  constructor(ctx: SharedEntityUniformContext) {
    this.ctx = ctx;
    this.group.name = 'SuperintelligenceSwarm';

    const cone = new THREE.ConeGeometry(1.65, 6.2, 24, 1, true);
    cone.translate(0, -3.1, 0);
    cone.rotateX(-Math.PI / 2);
    this.coneGeo = cone;
  }

  /**
   * Spawns Sentinels patrolling across the active 5-map run network!
   */
  spawnForRun(
    arenaCenter: THREE.Vector3,
    floorY: number,
    runMapIndices: readonly MapIndex[],
    breachMapIndex: MapIndex,
    killSwitchPos: THREE.Vector3
  ): void {
    this.clear();

    const offsets = [
      new THREE.Vector3(-8.6, 0, -8.4),
      new THREE.Vector3(8.8, 0, -7.8),
      new THREE.Vector3(-7.4, 0, -9.0),
      new THREE.Vector3(7.9, 0, -8.6),
      new THREE.Vector3(-8.2, 0, 7.6),
    ];

    runMapIndices.forEach((m, idx) => {
      const startPos =
        m === breachMapIndex
          ? killSwitchPos.clone().add(new THREE.Vector3(4.5, 0, -3.8))
          : arenaCenter.clone().add(offsets[idx % offsets.length]);
      startPos.y = floorY;

      this.createUnit(`ARCHITECT-0${idx + 1}`, m, startPos, arenaCenter);
    });
  }

  private createUnit(
    id: string,
    mapIndex: MapIndex,
    startPos: THREE.Vector3,
    arenaCenter: THREE.Vector3
  ): HunterUnit {
    const root = new THREE.Group();
    root.position.copy(startPos);

    const bodyMat = makeEntityMaterial(this.ctx, {
      dim: mapIndex,
      baseColor: '#090d14',
      emissive: '#1e293b',
    });
    const wireMat = makeEntityMaterial(this.ctx, {
      dim: mapIndex,
      baseColor: '#111827',
      emissive: '#ff1e56',
      wireframe: true,
    });
    const eyeMat = makeEntityMaterial(this.ctx, {
      dim: mapIndex,
      baseColor: '#ffffff',
      emissive: '#ff9e00',
    });
    const coneMat = makeEntityMaterial(this.ctx, {
      dim: mapIndex,
      baseColor: '#ff1e56',
      emissive: '#ff9e00',
      opacity: 0.22,
      coneFade: true,
      additive: true,
    });

    const coreMesh = new THREE.Mesh(this.coreGeo, bodyMat);
    const coreWire = new THREE.Mesh(this.coreGeo, wireMat);
    coreWire.scale.setScalar(1.04);
    coreMesh.add(coreWire);

    const ringOuter = new THREE.Mesh(this.ringOuterGeo, wireMat);
    const ringInner = new THREE.Mesh(this.ringInnerGeo, bodyMat);

    const eye = new THREE.Mesh(this.eyeGeo, eyeMat);
    eye.position.set(0, 0, 0.34);

    const cone = new THREE.Mesh(this.coneGeo, coneMat);
    cone.position.set(0, 0, 0.36);
    cone.frustumCulled = false;

    root.add(coreMesh, ringOuter, ringInner, eye, cone);
    this.group.add(root);

    const unit: HunterUnit = {
      id,
      mapIndex,
      state: 'patrol',
      position: startPos.clone(),
      yaw: Math.random() * Math.PI * 2,
      waypoint: this.pickWaypoint(arenaCenter, startPos.y),
      alertTarget: startPos.clone(),
      alertTimer: 0,
      attackCooldown: 0,
      phaseOffset: Math.random() * 10,
      root,
      ringOuter,
      ringInner,
      coreMesh,
      eyeMat,
      coneMat,
      allMaterials: [bodyMat, wireMat, eyeMat, coneMat],
    };

    this.units.push(unit);
    return unit;
  }

  setUnitMap(unit: HunterUnit, mapIndex: MapIndex): void {
    unit.mapIndex = mapIndex;
    for (const mat of unit.allMaterials) {
      mat.uniforms.uEntityDim.value = mapIndex;
    }
  }

  alertAllOnMap(mapIndex: MapIndex, targetPos: THREE.Vector3): void {
    for (const u of this.units) {
      if (u.mapIndex === mapIndex && u.state !== 'chase') {
        u.state = 'alert';
        u.alertTarget.copy(targetPos);
        u.alertTimer = 6.5;
      }
    }
  }

  forceConvergeOnKillSwitch(breachMapIndex: MapIndex, killSwitchPos: THREE.Vector3): void {
    for (const u of this.units) {
      if (u.mapIndex === breachMapIndex) {
        u.state = 'chase';
        u.alertTarget.copy(killSwitchPos);
      }
    }
  }

  private pickWaypoint(center: THREE.Vector3, y: number): THREE.Vector3 {
    const angle = Math.random() * Math.PI * 2;
    const r = 2.5 + Math.random() * 7.8;
    return new THREE.Vector3(
      center.x + Math.cos(angle) * r,
      y,
      center.z + Math.sin(angle) * r
    );
  }

  update(params: {
    dt: number;
    elapsed: number;
    survivedTime: number;
    playerPos: THREE.Vector3;
    playerMap: MapIndex;
    arenaCenter: THREE.Vector3;
    floorY: number;
    severingKillSwitch: boolean;
    onNewLockOn: (unit: HunterUnit) => void;
    onCatchPlayer: (unit: HunterUnit) => void;
  }): {
    nearestDist: number;
    nearestDir: THREE.Vector3 | null;
    anyLocked: boolean;
  } {
    const {
      dt,
      elapsed,
      survivedTime,
      playerPos,
      playerMap,
      arenaCenter,
      floorY,
      severingKillSwitch,
      onNewLockOn,
      onCatchPlayer,
    } = params;

    // Slow-burn dread ramp over the first 16 seconds of the run
    const graceRamp = THREE.MathUtils.clamp(survivedTime / 16.0, 0.35, 1.0);

    let nearestDist = Infinity;
    let nearestDir: THREE.Vector3 | null;
    nearestDir = null;
    let anyLocked = false;

    for (const u of this.units) {
      u.attackCooldown = Math.max(0, u.attackCooldown - dt);

      const sameMap = u.mapIndex === playerMap;
      const toPlayer = playerPos.clone().sub(u.position);
      toPlayer.y = 0;
      const dist2D = toPlayer.length();
      const dirToPlayer =
        dist2D > 1e-4 ? toPlayer.clone().divideScalar(dist2D) : new THREE.Vector3(0, 0, 1);

      const forward = new THREE.Vector3(Math.sin(u.yaw), 0, Math.cos(u.yaw));
      const cosAngle = forward.dot(dirToPlayer);

      const prevState = u.state;

      if (sameMap) {
        if (dist2D < nearestDist) {
          nearestDist = dist2D;
          nearestDir = dirToPlayer;
        }

        const sightRange = 5.5 + graceRamp * 4.3;
        const spottedInCone = dist2D < sightRange && cosAngle > 0.56;
        const heardClose = dist2D < 2.4 + graceRamp * 1.3;
        if (spottedInCone || heardClose || severingKillSwitch) {
          u.state = 'chase';
          u.alertTimer = 4.2;
          if (prevState !== 'chase') {
            onNewLockOn(u);
          }
        } else if (u.state === 'chase') {
          u.alertTimer -= dt;
          if (dist2D > 12.2 || u.alertTimer <= 0) {
            u.state = 'alert';
            u.alertTarget.copy(playerPos);
            u.alertTimer = 4.0;
          }
        } else if (u.state === 'alert') {
          u.alertTimer -= dt;
          if (u.alertTimer <= 0) {
            u.state = 'patrol';
            u.waypoint = this.pickWaypoint(arenaCenter, floorY);
          }
        }
      } else {
        // Player escaped onto another map! Drop lock-on cleanly.
        if (u.state === 'chase') {
          u.state = 'alert';
          u.alertTimer = 2.5;
        } else if (u.state === 'alert') {
          u.alertTimer -= dt;
          if (u.alertTimer <= 0) {
            u.state = 'patrol';
          }
        }
      }

      // Movement & Steering
      let desiredTarget = u.waypoint;
      let speed = 1.45 + graceRamp * 0.85;

      if (u.state === 'chase' && sameMap) {
        desiredTarget = playerPos;
        speed = severingKillSwitch ? 4.85 : 3.65 + graceRamp * 0.75;
        anyLocked = true;
      } else if (u.state === 'alert') {
        desiredTarget = u.alertTarget;
        speed = 2.8 + graceRamp * 0.85;
        if (u.position.distanceTo(u.alertTarget) < 1.1) {
          u.state = 'patrol';
          u.waypoint = this.pickWaypoint(arenaCenter, floorY);
        }
      } else {
        if (u.position.distanceTo(u.waypoint) < 1.2) {
          u.waypoint = this.pickWaypoint(arenaCenter, floorY);
        }
      }

      const moveVec = desiredTarget.clone().sub(u.position);
      moveVec.y = 0;
      const moveDist = moveVec.length();
      if (moveDist > 0.05) {
        moveVec.divideScalar(moveDist);
        const desiredYaw = Math.atan2(moveVec.x, moveVec.z);
        let diffYaw = desiredYaw - u.yaw;
        while (diffYaw > Math.PI) diffYaw -= Math.PI * 2;
        while (diffYaw < -Math.PI) diffYaw += Math.PI * 2;
        u.yaw += diffYaw * Math.min(1, dt * (u.state === 'chase' ? 6.5 : 3.0));

        u.position.addScaledVector(moveVec, speed * dt);
      }

      const hoverY =
        floorY + 0.16 + Math.sin(elapsed * 2.8 + u.phaseOffset) * 0.12;
      u.root.position.set(u.position.x, hoverY, u.position.z);
      u.root.rotation.y = u.yaw;

      const spinBoost = u.state === 'chase' ? 4.2 : u.state === 'alert' ? 2.2 : 1.0;
      u.ringOuter.rotation.x += dt * 1.4 * spinBoost;
      u.ringOuter.rotation.y += dt * 0.9 * spinBoost;
      u.ringInner.rotation.z -= dt * 1.9 * spinBoost;
      u.coreMesh.rotation.y -= dt * 0.8 * spinBoost;

      if (u.state === 'chase' && sameMap) {
        u.eyeMat.uniforms.uEmissive.value.set('#ff003c');
        u.coneMat.uniforms.uEmissive.value.set('#ff003c');
        u.coneMat.uniforms.uOpacity.value = 0.34;
      } else if (u.state === 'alert') {
        u.eyeMat.uniforms.uEmissive.value.set('#ff6d00');
        u.coneMat.uniforms.uEmissive.value.set('#ff6d00');
        u.coneMat.uniforms.uOpacity.value = 0.25;
      } else {
        u.eyeMat.uniforms.uEmissive.value.set('#ffbe0b');
        u.coneMat.uniforms.uEmissive.value.set('#ff9e00');
        u.coneMat.uniforms.uOpacity.value = 0.17;
      }

      if (sameMap && dist2D < 1.08 && u.attackCooldown <= 0) {
        u.attackCooldown = 2.4;
        u.position.addScaledVector(dirToPlayer, -2.2);
        onCatchPlayer(u);
      }
    }

    return { nearestDist, nearestDir, anyLocked };
  }

  clear(): void {
    for (const u of this.units) {
      this.group.remove(u.root);
      for (const m of u.allMaterials) m.dispose();
    }
    this.units.length = 0;
  }

  dispose(): void {
    this.clear();
    this.coreGeo.dispose();
    this.ringOuterGeo.dispose();
    this.ringInnerGeo.dispose();
    this.eyeGeo.dispose();
    this.coneGeo.dispose();
  }
}

export class KillSwitchNode {
  readonly group = new THREE.Group();
  readonly position = new THREE.Vector3();
  mapIndex: MapIndex = 1; // Can be placed on ANY of the 3 maps!

  private coreMesh: THREE.Mesh;
  private ringMesh: THREE.Mesh;
  private outerHaloMesh: THREE.Mesh;
  private beamMat: THREE.ShaderMaterial;
  private coreMat: THREE.ShaderMaterial;
  private materials: THREE.ShaderMaterial[] = [];

  private readonly pedestalGeo = new THREE.CylinderGeometry(0.28, 0.44, 1.45, 8);
  private readonly coreGeo = new THREE.OctahedronGeometry(0.38, 0);
  private readonly ringGeo = new THREE.TorusGeometry(0.62, 0.036, 8, 32);
  private readonly haloGeo = new THREE.TorusGeometry(0.85, 0.024, 8, 36);
  private readonly beamGeo = new THREE.CylinderGeometry(0.08, 0.24, 8.5, 14, 1, true);

  constructor(ctx: SharedEntityUniformContext) {
    this.group.name = 'HardwareKillSwitch';

    const pedMat = makeEntityMaterial(ctx, {
      dim: 1,
      baseColor: '#141b24',
      emissive: '#f59e0b',
    });
    this.coreMat = makeEntityMaterial(ctx, {
      dim: 1,
      baseColor: '#ffffff',
      emissive: '#00f5d4',
    });
    const ringMat = makeEntityMaterial(ctx, {
      dim: 1,
      baseColor: '#ffbe0b',
      emissive: '#ffbe0b',
    });
    this.beamMat = makeEntityMaterial(ctx, {
      dim: 1,
      baseColor: '#ffbe0b',
      emissive: '#00f5d4',
      opacity: 0.34,
      coneFade: true,
      additive: true,
    });

    this.materials.push(pedMat, this.coreMat, ringMat, this.beamMat);

    const pedestal = new THREE.Mesh(this.pedestalGeo, pedMat);
    pedestal.position.y = -0.65;

    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    this.coreMesh.position.y = 0.32;

    this.ringMesh = new THREE.Mesh(this.ringGeo, ringMat);
    this.ringMesh.position.y = 0.32;

    this.outerHaloMesh = new THREE.Mesh(this.haloGeo, ringMat);
    this.outerHaloMesh.position.y = 0.32;

    const beam = new THREE.Mesh(this.beamGeo, this.beamMat);
    beam.position.y = 3.8;
    beam.frustumCulled = false;

    this.group.add(pedestal, this.coreMesh, this.ringMesh, this.outerHaloMesh, beam);
  }

  placeOnMap(
    mapIndex: MapIndex,
    arenaCenter: THREE.Vector3,
    floorY: number
  ): THREE.Vector3 {
    this.mapIndex = mapIndex;
    for (const mat of this.materials) {
      mat.uniforms.uEntityDim.value = mapIndex;
    }

    const angle = Math.random() * Math.PI * 2;
    const dist = 5.8 + Math.random() * 3.4;
    this.position.set(
      arenaCenter.x + Math.cos(angle) * dist,
      floorY,
      arenaCenter.z + Math.sin(angle) * dist
    );
    this.group.position.copy(this.position);
    return this.position;
  }

  update(dt: number, elapsed: number, severProgress: number): void {
    const boost = 1 + severProgress * 8;
    this.coreMesh.rotation.y += dt * 1.8 * boost;
    this.coreMesh.rotation.x += dt * 1.1 * boost;
    this.coreMesh.position.y = 0.32 + Math.sin(elapsed * 3.5) * 0.09 + severProgress * 0.25;

    this.ringMesh.rotation.x = Math.PI * 0.35 + elapsed * 1.4 * boost;
    this.ringMesh.rotation.y = elapsed * 2.1 * boost;
    this.ringMesh.scale.setScalar(1 + severProgress * 0.45);

    this.outerHaloMesh.rotation.x = -Math.PI * 0.25 - elapsed * 0.9 * boost;
    this.outerHaloMesh.rotation.z = elapsed * 1.3 * boost;

    if (severProgress > 0.01) {
      this.coreMat.uniforms.uEmissive.value.set('#ffffff');
      this.beamMat.uniforms.uEmissive.value.set('#ffbe0b');
      this.beamMat.uniforms.uOpacity.value = 0.54;
    } else {
      this.coreMat.uniforms.uEmissive.value.set('#00f5d4');
      this.beamMat.uniforms.uEmissive.value.set('#00f5d4');
      this.beamMat.uniforms.uOpacity.value = 0.34;
    }
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.pedestalGeo.dispose();
    this.coreGeo.dispose();
    this.ringGeo.dispose();
    this.haloGeo.dispose();
    this.beamGeo.dispose();
  }
}
