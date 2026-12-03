import * as THREE from 'three';
import { MAX_SHADER_PORTALS } from '../shaders/riftComposite.glsl';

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

uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform vec3 uCameraPos;
uniform float uOpacity;
uniform float uConeFade; // 1.0 for volumetric searchlight cones, 0.0 for solid parts
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vLinearDepth;
varying vec2 vUv;

void main() {
  // 1. Cross-dimensional clipping: entities in the OTHER dimension are ONLY visible through open portals!
  if (uEntityDim != uPlayerDim) {
    bool insidePortal = false;
    for (int i = 0; i < 6; i++) {
      if (i >= uPortalCount) break;
      if (distance(vWorldPos, uPortals[i].xyz) <= uPortals[i].w) {
        insidePortal = true;
        break;
      }
    }
    if (!insidePortal) discard;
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
    // Volumetric searchlight cone fade along length + soft grazing edges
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
    cameraPos: { value: new THREE.Vector3() },
    time: { value: 0 },
  };
}

function makeEntityMaterial(
  ctx: SharedEntityUniformContext,
  opts: {
    dim: number;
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
  dimension: 0 | 1;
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

    // Build cone pointing forward along +Z with apex at origin
    const cone = new THREE.ConeGeometry(1.65, 6.2, 24, 1, true);
    cone.translate(0, -3.1, 0);
    cone.rotateX(-Math.PI / 2);
    this.coneGeo = cone;
  }

  spawnForRun(arenaCenter: THREE.Vector3, floorY: number, killSwitchPos: THREE.Vector3): void {
    this.clear();

    // Hunter 1: Patrols far end of Surface Grid (Dim 0) so the opening starts eerily quiet
    this.createUnit(
      'ARCHITECT-01',
      0,
      new THREE.Vector3(arenaCenter.x - 8.8, floorY, arenaCenter.z - 8.4),
      arenaCenter
    );

    // Hunter 2: Guards Breach Layer (Dim 1) near the Kill Switch
    this.createUnit(
      'ARCHITECT-02',
      1,
      killSwitchPos.clone().add(new THREE.Vector3(4.2, 0, -3.5)),
      arenaCenter
    );

    // Hunter 3: Far flank of Surface Grid (Dim 0)
    this.createUnit(
      'ARCHITECT-03',
      0,
      new THREE.Vector3(arenaCenter.x + 9.2, floorY, arenaCenter.z - 7.8),
      arenaCenter
    );
  }

  private createUnit(
    id: string,
    dimension: 0 | 1,
    startPos: THREE.Vector3,
    arenaCenter: THREE.Vector3
  ): HunterUnit {
    const root = new THREE.Group();
    root.position.copy(startPos);

    const bodyMat = makeEntityMaterial(this.ctx, {
      dim: dimension,
      baseColor: '#090d14',
      emissive: '#1e293b',
    });
    const wireMat = makeEntityMaterial(this.ctx, {
      dim: dimension,
      baseColor: '#111827',
      emissive: '#ff1e56',
      wireframe: true,
    });
    const eyeMat = makeEntityMaterial(this.ctx, {
      dim: dimension,
      baseColor: '#ffffff',
      emissive: '#ff9e00',
    });
    const coneMat = makeEntityMaterial(this.ctx, {
      dim: dimension,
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
      dimension,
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

  setUnitDimension(unit: HunterUnit, dim: 0 | 1): void {
    unit.dimension = dim;
    for (const mat of unit.allMaterials) {
      mat.uniforms.uEntityDim.value = dim;
    }
  }

  alertAllInDimension(dim: 0 | 1, targetPos: THREE.Vector3): void {
    for (const u of this.units) {
      if (u.dimension === dim && u.state !== 'chase') {
        u.state = 'alert';
        u.alertTarget.copy(targetPos);
        u.alertTimer = 6.5;
      }
    }
  }

  forceConvergeOnKillSwitch(killSwitchPos: THREE.Vector3): void {
    for (const u of this.units) {
      if (u.dimension === 1) {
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
    playerDim: 0 | 1;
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
      playerDim,
      arenaCenter,
      floorY,
      severingKillSwitch,
      onNewLockOn,
      onCatchPlayer,
    } = params;

    // Slow-burn dread ramp over the first 16 seconds of the run
    const graceRamp = THREE.MathUtils.clamp(survivedTime / 16.0, 0.35, 1.0);

    let nearestDist = Infinity;
    let nearestDir: THREE.Vector3 | null = null;
    let anyLocked = false;

    for (const u of this.units) {
      u.attackCooldown = Math.max(0, u.attackCooldown - dt);

      const sameDim = u.dimension === playerDim;
      const toPlayer = playerPos.clone().sub(u.position);
      toPlayer.y = 0;
      const dist2D = toPlayer.length();
      const dirToPlayer =
        dist2D > 1e-4 ? toPlayer.clone().divideScalar(dist2D) : new THREE.Vector3(0, 0, 1);

      const forward = new THREE.Vector3(Math.sin(u.yaw), 0, Math.cos(u.yaw));
      const cosAngle = forward.dot(dirToPlayer);

      const prevState = u.state;

      if (!sameDim) {
        // Lose lock immediately when player escapes into the other dimension!
        if (u.state === 'chase') {
          u.state = 'patrol';
          u.waypoint.copy(this.pickWaypoint(arenaCenter, floorY));
        }
      } else {
        // Detection check scales up from quiet opening into full hunt
        const sightRange = 5.5 + graceRamp * 4.3;
        const spottedInCone = dist2D < sightRange && cosAngle > 0.56;
        const heardClose = dist2D < 2.4 + graceRamp * 1.3;
        if (spottedInCone || heardClose || severingKillSwitch) {
          u.state = 'chase';
          if (prevState !== 'chase') {
            onNewLockOn(u);
          }
        } else if (u.state === 'chase' && dist2D > 13.5) {
          u.state = 'alert';
          u.alertTarget.copy(playerPos);
          u.alertTimer = 4.0;
        }
      }

      // Movement & Steering (eerie slow glide at start -> relentless pursuit)
      let desiredTarget = u.waypoint;
      let speed = 1.45 + graceRamp * 0.85;

      if (u.state === 'chase' && sameDim) {
        desiredTarget = playerPos;
        speed = severingKillSwitch ? 4.85 : 3.65 + graceRamp * 0.75;
        anyLocked = true;
      } else if (u.state === 'alert') {
        desiredTarget = u.alertTarget;
        speed = 2.8 + graceRamp * 0.85;
        u.alertTimer -= dt;
        if (u.alertTimer <= 0 || u.position.distanceTo(u.alertTarget) < 1.1) {
          u.state = 'patrol';
          u.waypoint.copy(this.pickWaypoint(arenaCenter, floorY));
        }
      } else if (u.position.distanceTo(u.waypoint) < 1.2) {
        u.waypoint.copy(this.pickWaypoint(arenaCenter, floorY));
      }

      const moveVec = desiredTarget.clone().sub(u.position);
      moveVec.y = 0;
      if (moveVec.lengthSq() > 0.01) {
        const desiredYaw = Math.atan2(moveVec.x, moveVec.z);
        let deltaYaw = desiredYaw - u.yaw;
        while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
        while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
        const turnRate = u.state === 'chase' ? 6.5 : 2.8;
        u.yaw += deltaYaw * Math.min(1, dt * turnRate);
      }

      const stepForward = new THREE.Vector3(Math.sin(u.yaw), 0, Math.cos(u.yaw));
      u.position.addScaledVector(stepForward, speed * dt);
      u.position.y =
        floorY + 0.05 + Math.sin(elapsed * 3.1 + u.phaseOffset) * 0.14;

      // Visual state colors & aggressive ring spin
      const spinMult = u.state === 'chase' ? 4.8 : u.state === 'alert' ? 2.4 : 1.0;
      u.ringOuter.rotation.x += dt * 1.6 * spinMult;
      u.ringOuter.rotation.y += dt * 1.1 * spinMult;
      u.ringInner.rotation.y -= dt * 2.1 * spinMult;
      u.ringInner.rotation.z += dt * 1.4 * spinMult;
      u.coreMesh.rotation.y -= dt * 0.8 * spinMult;

      if (u.state === 'chase') {
        u.eyeMat.uniforms.uEmissive.value.set('#ff1744');
        u.coneMat.uniforms.uEmissive.value.set('#ff1744');
        u.coneMat.uniforms.uOpacity.value = 0.34;
      } else if (u.state === 'alert') {
        u.eyeMat.uniforms.uEmissive.value.set('#ff6d00');
        u.coneMat.uniforms.uEmissive.value.set('#ff6d00');
        u.coneMat.uniforms.uOpacity.value = 0.26;
      } else {
        u.eyeMat.uniforms.uEmissive.value.set('#ffab00');
        u.coneMat.uniforms.uEmissive.value.set('#ffab00');
        u.coneMat.uniforms.uOpacity.value = 0.18;
      }

      u.root.position.copy(u.position);
      u.root.rotation.y = u.yaw;

      if (sameDim) {
        if (dist2D < nearestDist) {
          nearestDist = dist2D;
          nearestDir = dirToPlayer.clone();
        }
        if (dist2D < 1.08 && u.attackCooldown <= 0) {
          u.attackCooldown = 2.4;
          // Knock hunter slightly back after strike so player has a split second to bolt
          u.position.addScaledVector(dirToPlayer, -2.2);
          onCatchPlayer(u);
        }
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
  readonly dimension: 0 | 1 = 1; // Lives inside the Breach Layer!

  private coreMesh: THREE.Mesh;
  private ringMesh: THREE.Mesh;
  private beamMat: THREE.ShaderMaterial;
  private coreMat: THREE.ShaderMaterial;
  private materials: THREE.ShaderMaterial[] = [];

  private readonly pedestalGeo = new THREE.CylinderGeometry(0.24, 0.38, 1.35, 8);
  private readonly coreGeo = new THREE.OctahedronGeometry(0.32, 0);
  private readonly ringGeo = new THREE.TorusGeometry(0.52, 0.03, 8, 32);
  private readonly beamGeo = new THREE.CylinderGeometry(0.06, 0.18, 6.5, 12, 1, true);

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
      baseColor: '#00f5d4',
      emissive: '#00f5d4',
      opacity: 0.28,
      coneFade: true,
      additive: true,
    });

    this.materials.push(pedMat, this.coreMat, ringMat, this.beamMat);

    const pedestal = new THREE.Mesh(this.pedestalGeo, pedMat);
    pedestal.position.y = -0.65;

    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    this.coreMesh.position.y = 0.25;

    this.ringMesh = new THREE.Mesh(this.ringGeo, ringMat);
    this.ringMesh.position.y = 0.25;

    const beam = new THREE.Mesh(this.beamGeo, this.beamMat);
    beam.position.y = 2.8;
    beam.frustumCulled = false;

    this.group.add(pedestal, this.coreMesh, this.ringMesh, beam);
  }

  placeRandomly(arenaCenter: THREE.Vector3, floorY: number): THREE.Vector3 {
    const angle = Math.random() * Math.PI * 2;
    const dist = 6.8 + Math.random() * 3.2;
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
    this.coreMesh.position.y = 0.25 + Math.sin(elapsed * 3.5) * 0.08 + severProgress * 0.25;

    this.ringMesh.rotation.x = Math.PI * 0.35 + elapsed * 1.4 * boost;
    this.ringMesh.rotation.y = elapsed * 2.1 * boost;
    this.ringMesh.scale.setScalar(1 + severProgress * 0.45);

    if (severProgress > 0.01) {
      this.coreMat.uniforms.uEmissive.value.set('#ffffff');
      this.beamMat.uniforms.uEmissive.value.set('#ffbe0b');
      this.beamMat.uniforms.uOpacity.value = 0.48;
    } else {
      this.coreMat.uniforms.uEmissive.value.set('#00f5d4');
      this.beamMat.uniforms.uEmissive.value.set('#00f5d4');
      this.beamMat.uniforms.uOpacity.value = 0.26;
    }
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.pedestalGeo.dispose();
    this.coreGeo.dispose();
    this.ringGeo.dispose();
    this.beamGeo.dispose();
  }
}
