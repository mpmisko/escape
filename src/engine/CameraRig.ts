import * as THREE from 'three';

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly target = new THREE.Vector3(2, 1.9, 0.2);

  private readonly domElement: HTMLElement;
  private readonly pressedKeys = new Set<string>();
  private readonly velocity = new THREE.Vector3();
  private readonly spherical = new THREE.Spherical();
  private targetSpherical = new THREE.Spherical();

  private isOrbitDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  autopilot = false;
  private autopilotPhase = 0;
  private readonly autopilotAnchor = new THREE.Vector3(2, 1.9, 0.8);

  moveSpeed = 4.4;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.setPose(new THREE.Vector3(2.0, 2.0, 4.2), new THREE.Vector3(2.0, 1.9, 0.2));
    this.bindEvents();
  }

  setPose(position: THREE.Vector3, lookTarget: THREE.Vector3): void {
    this.camera.position.copy(position);
    this.target.copy(lookTarget);
    this.autopilotAnchor.copy(lookTarget);

    const offset = position.clone().sub(lookTarget);
    if (offset.lengthSq() < 1e-4) offset.set(0, 0, 3.5);
    this.spherical.setFromVector3(offset);
    this.targetSpherical.copy(this.spherical);
    this.camera.lookAt(this.target);
  }

  setAutopilotAnchor(anchor: THREE.Vector3): void {
    this.autopilotAnchor.copy(anchor);
  }

  private bindEvents(): void {
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  private onPointerDown = (e: PointerEvent): void => {
    // Shift+Drag or Right-Click is reserved for Portal Sculpting in RiftEngine
    if (e.button !== 0 || e.shiftKey) return;
    this.isOrbitDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    if (this.autopilot) this.autopilot = false;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isOrbitDragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const sensitivity = 0.0042;
    this.targetSpherical.theta -= dx * sensitivity;
    this.targetSpherical.phi = THREE.MathUtils.clamp(
      this.targetSpherical.phi - dy * sensitivity,
      0.12,
      Math.PI - 0.12
    );
  };

  private onPointerUp = (): void => {
    this.isOrbitDragging = false;
  };

  private onWheel = (e: WheelEvent): void => {
    if (e.altKey) return; // Alt+Wheel resizes hovered/latest portal in RiftEngine
    e.preventDefault();
    if (this.autopilot) this.autopilot = false;

    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const step = -e.deltaY * 0.0045;
    this.target.addScaledVector(forward, step);
    this.camera.position.addScaledVector(forward, step);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const code = e.code;
    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'KeyE' ||
      code === 'KeyQ' ||
      code === 'KeyC' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      this.pressedKeys.add(code);
      if (this.autopilot) this.autopilot = false;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.pressedKeys.delete(e.code);
  };

  private onBlur = (): void => {
    this.pressedKeys.clear();
    this.isOrbitDragging = false;
  };

  update(deltaSeconds: number): void {
    const dt = Math.min(deltaSeconds, 0.05);

    if (this.autopilot) {
      this.autopilotPhase += dt * 0.42;
      const t = this.autopilotPhase;
      const orbitRadius = 3.4 + Math.sin(t * 0.7) * 0.85;
      const desiredPos = new THREE.Vector3(
        this.autopilotAnchor.x + Math.sin(t) * orbitRadius,
        this.autopilotAnchor.y + 0.25 + Math.sin(t * 1.5) * 0.38,
        this.autopilotAnchor.z + Math.cos(t * 0.85) * orbitRadius
      );
      this.camera.position.lerp(desiredPos, 1 - Math.exp(-dt * 2.8));
      this.target.lerp(this.autopilotAnchor, 1 - Math.exp(-dt * 3.5));
      const offset = this.camera.position.clone().sub(this.target);
      this.spherical.setFromVector3(offset);
      this.targetSpherical.copy(this.spherical);
      this.camera.lookAt(this.target);
      return;
    }

    // Smooth spherical damping around target
    const damp = 1 - Math.exp(-dt * 14);
    this.spherical.theta += (this.targetSpherical.theta - this.spherical.theta) * damp;
    this.spherical.phi += (this.targetSpherical.phi - this.spherical.phi) * damp;
    this.spherical.radius += (this.targetSpherical.radius - this.spherical.radius) * damp;

    // Recompute camera position around target first
    const offset = new THREE.Vector3().setFromSpherical(this.spherical);
    this.camera.position.copy(this.target).add(offset);
    this.camera.lookAt(this.target);

    // Apply WASD / Arrow 6-DOF translation to both camera and target
    const moveInput = new THREE.Vector3();
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();

    if (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp')) moveInput.add(forward);
    if (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown')) moveInput.sub(forward);
    if (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight')) moveInput.add(right);
    if (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft')) moveInput.sub(right);
    if (this.pressedKeys.has('KeyE')) moveInput.y += 1;
    if (this.pressedKeys.has('KeyQ') || this.pressedKeys.has('KeyC')) moveInput.y -= 1;

    if (moveInput.lengthSq() > 0) {
      moveInput.normalize().multiplyScalar(this.moveSpeed);
    }

    this.velocity.lerp(moveInput, 1 - Math.exp(-dt * 10));
    if (this.velocity.lengthSq() > 1e-5) {
      this.target.addScaledVector(this.velocity, dt);
      this.camera.position.addScaledVector(this.velocity, dt);
    }
  }

  dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
