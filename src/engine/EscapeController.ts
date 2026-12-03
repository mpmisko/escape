import * as THREE from 'three';

export class EscapeController {
  readonly camera: THREE.PerspectiveCamera;
  readonly position = new THREE.Vector3(2.0, 2.0, 4.2);

  yaw = Math.PI; // Facing -Z initially toward (2.0, 2.0, 0.2)
  pitch = -0.03;

  stamina = 1.0;
  isSprinting = false;
  isPointerLocked = false;
  enabled = false;

  arenaCenter = new THREE.Vector3(2.0, 2.0, 0.5);
  floorY = 2.0;
  arenaRadius = 11.2;

  private readonly domElement: HTMLElement;
  private readonly keys = new Set<string>();
  private readonly velocity = new THREE.Vector2(0, 0); // XZ velocity
  private bobPhase = 0;
  private lastBobSign = 1;
  private isDraggingFallback = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private shakeIntensity = 0;

  private readonly onFootstep?: (sprinting: boolean) => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    onFootstep?: (sprinting: boolean) => void
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.onFootstep = onFootstep;
    this.camera.rotation.order = 'YXZ';
    this.bindEvents();
    this.syncCamera(0);
  }

  resetForArena(spawnPos: THREE.Vector3, arenaCenter: THREE.Vector3): void {
    this.position.copy(spawnPos);
    this.arenaCenter.copy(arenaCenter);
    this.floorY = spawnPos.y;
    this.velocity.set(0, 0);
    this.stamina = 1.0;
    this.shakeIntensity = 0;

    // Face arena center
    const dx = arenaCenter.x - spawnPos.x;
    const dz = arenaCenter.z - spawnPos.z;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = -0.02;
    this.syncCamera(0);
  }

  requestLock(): void {
    try {
      if (document.pointerLockElement !== this.domElement) {
        void Promise.resolve(this.domElement.requestPointerLock?.()).catch(() => {
          // Fallback drag-look works automatically if pointer lock is rejected
        });
      }
    } catch {
      // Fallback drag-look works automatically if pointer lock is blocked
    }
  }

  releaseLock(): void {
    try {
      if (document.pointerLockElement === this.domElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore
    }
  }

  addCameraShake(amount: number): void {
    this.shakeIntensity = Math.min(1.0, this.shakeIntensity + amount);
  }

  applyKnockback(dirXZ: THREE.Vector3, meters: number): void {
    this.position.x += dirXZ.x * meters;
    this.position.z += dirXZ.z * meters;
    this.clampToArena();
  }

  isHoldingInteract(): boolean {
    return this.keys.has('KeyE') || this.keys.has('KeyF');
  }

  private bindEvents(): void {
    document.addEventListener('pointerlockchange', this.onLockChange);
    window.addEventListener('mousemove', this.onMouseMove);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  private onLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement === this.domElement;
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (!this.isPointerLocked) {
      this.requestLock();
      this.isDraggingFallback = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    }
  };

  private onPointerUp = (): void => {
    this.isDraggingFallback = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.enabled) return;

    if (this.isPointerLocked) {
      const sens = 0.0021;
      this.yaw -= e.movementX * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sens, -1.18, 1.18);
    } else if (this.isDraggingFallback) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      const sens = 0.004;
      this.yaw -= dx * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.18, 1.18);
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.isDraggingFallback = false;
  };

  update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - clampedDt * 2.4);

    if (!this.enabled) {
      this.syncCamera(0);
      return;
    }

    // Forward (-Z rotated by yaw) and Right (+X rotated by yaw) on XZ plane
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let inputX = 0;
    let inputZ = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      inputX += forwardX;
      inputZ += forwardZ;
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      inputX -= forwardX;
      inputZ -= forwardZ;
    }
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
      inputX += rightX;
      inputZ += rightZ;
    }
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
      inputX -= rightX;
      inputZ -= rightZ;
    }

    const moving = inputX * inputX + inputZ * inputZ > 1e-4;
    const wantsSprint =
      moving && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));

    if (wantsSprint && this.stamina > 0.04) {
      this.isSprinting = true;
      this.stamina = Math.max(0, this.stamina - clampedDt * 0.19);
    } else {
      this.isSprinting = false;
      this.stamina = Math.min(1, this.stamina + clampedDt * (moving ? 0.16 : 0.28));
    }

    const topSpeed = this.isSprinting ? 5.95 : 3.55;
    let targetVx = 0;
    let targetVz = 0;
    if (moving) {
      const len = Math.hypot(inputX, inputZ);
      targetVx = (inputX / len) * topSpeed;
      targetVz = (inputZ / len) * topSpeed;
    }

    const accel = 1 - Math.exp(-clampedDt * 11);
    this.velocity.x += (targetVx - this.velocity.x) * accel;
    this.velocity.y += (targetVz - this.velocity.y) * accel;

    this.position.x += this.velocity.x * clampedDt;
    this.position.z += this.velocity.y * clampedDt;
    this.clampToArena();

    const speed = this.velocity.length();
    let bobOffset = 0;
    if (speed > 0.35) {
      const bobFreq = this.isSprinting ? 13.5 : 8.8;
      this.bobPhase += clampedDt * bobFreq;
      const s = Math.sin(this.bobPhase);
      bobOffset = s * (this.isSprinting ? 0.075 : 0.038);

      // Trigger footstep on bottom trough of stride
      const sign = s < -0.7 ? -1 : 1;
      if (sign === -1 && this.lastBobSign === 1) {
        this.onFootstep?.(this.isSprinting);
      }
      this.lastBobSign = sign;
    } else {
      this.bobPhase = 0;
    }

    // Dynamic FOV sprint kick
    const targetFov = this.isSprinting ? 74.5 : 68.0;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-clampedDt * 8));
      this.camera.updateProjectionMatrix();
    }

    this.syncCamera(bobOffset);
  }

  private clampToArena(): void {
    const dx = this.position.x - this.arenaCenter.x;
    const dz = this.position.z - this.arenaCenter.z;
    const dist = Math.hypot(dx, dz);
    if (dist > this.arenaRadius) {
      const scale = this.arenaRadius / dist;
      this.position.x = this.arenaCenter.x + dx * scale;
      this.position.z = this.arenaCenter.z + dz * scale;
    }
  }

  private syncCamera(bobOffset: number): void {
    const shakeX =
      this.shakeIntensity > 0 ? (Math.random() - 0.5) * 0.14 * this.shakeIntensity : 0;
    const shakeY =
      this.shakeIntensity > 0 ? (Math.random() - 0.5) * 0.14 * this.shakeIntensity : 0;

    this.camera.position.set(
      this.position.x + shakeX,
      this.floorY + bobOffset + shakeY,
      this.position.z
    );
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    this.camera.rotation.z =
      this.shakeIntensity > 0 ? (Math.random() - 0.5) * 0.06 * this.shakeIntensity : 0;
  }

  dispose(): void {
    this.releaseLock();
    document.removeEventListener('pointerlockchange', this.onLockChange);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
