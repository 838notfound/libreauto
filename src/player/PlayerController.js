import * as THREE from 'three';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

const CAMERA_MODES = ['chase', 'far', 'hood'];
const CAMERA_MODE_LABELS = {
  chase: 'CHASE',
  far: 'FAR CHASE',
  hood: 'HOOD',
};

/**
 * Builds a stylized low-poly driver character with articulated arms & legs.
 */
function createDriverCharacter() {
  const root = new THREE.Group();
  root.name = 'player-character';

  const suitMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.5, metalness: 0.15 });
  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: 0xf8fafc,
    roughness: 0.18,
    metalness: 0.25,
    clearcoat: 0.9,
  });
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: 0x09131e,
    roughness: 0.08,
    metalness: 0.8,
    clearcoat: 1.0,
  });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.6 });

  // Torso (center around y = +0.18 relative to capsule center 0)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.54, 0.26), jacketMat);
  torso.position.set(0, 0.16, 0);
  torso.castShadow = true;
  root.add(torso);

  // Racing chest stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 0.27), suitMat);
  stripe.position.set(0, 0.16, 0);
  root.add(stripe);

  // Helmet & dark visor (facing -Z forward)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.58, 0);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 14), helmetMat);
  helmet.castShadow = true;
  headGroup.add(helmet);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.14), visorMat);
  visor.position.set(0, 0.01, -0.11);
  headGroup.add(visor);
  root.add(headGroup);

  // Articulated legs
  const makeLeg = (xOffset) => {
    const pivot = new THREE.Group();
    pivot.position.set(xOffset, -0.1, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.52, 0.18), suitMat);
    leg.position.set(0, -0.26, 0);
    leg.castShadow = true;
    pivot.add(leg);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.11, 0.25), shoeMat);
    shoe.position.set(0, -0.54, -0.03);
    shoe.castShadow = true;
    pivot.add(shoe);
    root.add(pivot);
    return pivot;
  };

  // Articulated arms
  const makeArm = (xOffset) => {
    const pivot = new THREE.Group();
    pivot.position.set(xOffset, 0.38, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.46, 0.14), jacketMat);
    arm.position.set(0, -0.21, 0);
    arm.castShadow = true;
    pivot.add(arm);
    root.add(pivot);
    return pivot;
  };

  const leftLeg = makeLeg(-0.11);
  const rightLeg = makeLeg(0.11);
  const leftArm = makeArm(-0.28);
  const rightArm = makeArm(0.28);

  return {
    root,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
  };
}

/**
 * Manages Driving vs On-Foot gameplay modes, vehicle entry/exit (`F`),
 * camera mode switching (`C`: Chase / Far Chase / Hood + On-Foot Orbit),
 * and the Rapier dynamic capsule character controller.
 */
export class PlayerController {
  constructor(scene, physicsWorld, camera, domElement, initialVehicle) {
    this.scene = scene;
    this.physics = physicsWorld;
    this.RAPIER = physicsWorld.RAPIER;
    this.world = physicsWorld.world;
    this.camera = camera;

    this.mode = 'driving'; // 'driving' | 'on-foot'
    this.cameraModeIndex = 0; // 0: chase, 1: far, 2: hood
    this.vehicles = initialVehicle ? [initialVehicle] : [];
    this.activeVehicle = initialVehicle || null;

    // On-foot capsule & visual mesh
    this.capsuleHalfHeight = 0.46;
    this.capsuleRadius = 0.28;
    this.playerHeightOffset = this.capsuleHalfHeight + this.capsuleRadius; // 0.74m to feet
    this.playerBody = this._createCapsuleBody();
    this.character = createDriverCharacter();
    this.character.root.visible = false;
    this.scene.add(this.character.root);

    this.onFootGrounded = false;
    this.playerYaw = 0;
    this.walkPhase = 0;
    this.onFootSpeed = 0;

    // Edge-trigger guards
    this._lastInteractPressed = false;
    this._lastCamPressed = false;
    this._lastJumpPressed = false;
    this._lastResetPressed = false;

    // Camera orbit & spring smoothing state
    this.chaseDistance = 7.2;
    this.farDistance = 11.2;
    this.onFootDistance = 4.6;
    this.orbitYaw = 0;
    this.orbitPitch = 0.16;
    this.isDragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.userOrbitTimer = 0;

    this.currentPos = new THREE.Vector3();
    this.currentLook = new THREE.Vector3();
    this.desiredPos = new THREE.Vector3();
    this.desiredLook = new THREE.Vector3();

    // Scratch vectors
    this._vPos = new THREE.Vector3();
    this._vQuat = new THREE.Quaternion();
    this._vVel = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._moveDir = new THREE.Vector3();
    this._hoodLocal = new THREE.Vector3();
    this._hoodLookLocal = new THREE.Vector3();

    this._bindPointerEvents(domElement);

    if (this.activeVehicle) {
      this.snapCamera();
    }
  }

  _bindPointerEvents(domElement) {
    domElement.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });

    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.orbitYaw -= dx * 0.0055;
      this.orbitPitch = clamp(this.orbitPitch + dy * 0.0045, -0.06, 1.05);
      this.userOrbitTimer = 2.4;
    });

    domElement.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.mode === 'on-foot') {
          this.onFootDistance = clamp(this.onFootDistance + e.deltaY * 0.004, 2.8, 9.0);
        } else if (this.getCameraMode() === 'far') {
          this.farDistance = clamp(this.farDistance + e.deltaY * 0.005, 8.5, 18.0);
        } else {
          this.chaseDistance = clamp(this.chaseDistance + e.deltaY * 0.0045, 4.4, 15.0);
        }
      },
      { passive: false },
    );
  }

  _createCapsuleBody() {
    const desc = this.RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 2, 0)
      .setEnabled(false)
      .setCanSleep(false)
      .setCcdEnabled(true)
      .lockRotations()
      .setLinearDamping(0.4);

    const body = this.world.createRigidBody(desc);
    const colDesc = this.RAPIER.ColliderDesc.capsule(this.capsuleHalfHeight, this.capsuleRadius)
      .setFriction(0.0)
      .setRestitution(0.0)
      .setMass(75);
    this.world.createCollider(colDesc, body);
    return body;
  }

  getCameraMode() {
    return CAMERA_MODES[this.cameraModeIndex];
  }

  getCameraModeLabel() {
    if (this.mode === 'on-foot') return 'ON FOOT';
    return CAMERA_MODE_LABELS[this.getCameraMode()];
  }

  setActiveVehicle(vehicle, oldVehicle = null) {
    if (oldVehicle) {
      const idx = this.vehicles.indexOf(oldVehicle);
      if (idx !== -1) this.vehicles.splice(idx, 1);
    }
    if (vehicle && !this.vehicles.includes(vehicle)) {
      this.vehicles.push(vehicle);
    }
    this.activeVehicle = vehicle;
  }

  /**
   * Returns the nearest vehicle within `maxDist` meters of the on-foot player, or null.
   */
  getNearbyVehicle(maxDist = 5.6) {
    if (this.mode !== 'on-foot') return null;
    const p = this.playerBody.translation();
    let best = null;
    let bestDistSq = maxDist * maxDist;

    for (let i = 0; i < this.vehicles.length; i += 1) {
      const v = this.vehicles[i];
      v.getWorldPosition(this._vPos);
      const dx = this._vPos.x - p.x;
      const dy = this._vPos.y - p.y;
      const dz = this._vPos.z - p.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = v;
      }
    }
    return best;
  }

  exitVehicle() {
    if (!this.activeVehicle || this.mode === 'on-foot') return;

    this.activeVehicle.getWorldPosition(this._vPos);
    this.activeVehicle.getWorldQuaternion(this._vQuat);
    this._fwd.set(0, 0, -1).applyQuaternion(this._vQuat).normalize();
    this._right.set(1, 0, 0).applyQuaternion(this._vQuat).normalize();
    this._up.set(0, 1, 0).applyQuaternion(this._vQuat).normalize();

    const { width, height, length } = this.activeVehicle.spec.dimensions;
    const sideDist = width * 0.5 + 1.1;
    const rearDist = length * 0.5 + 1.25;

    const candidates = [
      this._right.clone().multiplyScalar(-sideDist), // Driver left side
      this._right.clone().multiplyScalar(sideDist),  // Passenger right side
      this._fwd.clone().multiplyScalar(-rearDist),   // Behind car
      new THREE.Vector3(0, height + 0.9, 0),         // Roof fallback
    ];

    let chosenPos = null;
    for (const offset of candidates) {
      const len = offset.length();
      const hit = this.physics.castRay(this._vPos, offset, len + 0.35, this.activeVehicle.body, true);
      if (!hit) {
        chosenPos = this._vPos.clone().add(offset);
        break;
      }
    }
    if (!chosenPos) {
      chosenPos = this._vPos.clone().add(new THREE.Vector3(0, height + 1.0, 0));
    }

    // Snap down cleanly onto ground/sidewalk surface under chosen exit spot
    const groundHit = this.physics.castRay(
      { x: chosenPos.x, y: chosenPos.y + 1.2, z: chosenPos.z },
      { x: 0, y: -1, z: 0 },
      4.0,
      this.activeVehicle.body,
      true,
    );
    const spawnY = groundHit
      ? groundHit.point.y + this.playerHeightOffset + 0.05
      : Math.max(chosenPos.y, this.playerHeightOffset + 0.1);

    this.playerYaw = Math.atan2(-this._fwd.x, -this._fwd.z);
    this.playerBody.setTranslation({ x: chosenPos.x, y: spawnY, z: chosenPos.z }, true);
    this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.playerBody.setEnabled(true);
    this.playerBody.wakeUp();

    this.character.root.visible = true;
    this.mode = 'on-foot';
    this.orbitYaw = 0;
    this.orbitPitch = 0.22;
    this.syncVisuals(0);
  }

  enterNearestVehicle() {
    const nearby = this.getNearbyVehicle(5.8);
    if (!nearby) return false;

    this.activeVehicle = nearby;
    this.playerBody.setEnabled(false);
    this.character.root.visible = false;
    this.mode = 'driving';
    this.orbitYaw = 0;
    this.orbitPitch = 0.16;
    return true;
  }

  /**
   * Handles edge-triggered mode/camera keys and runs one fixed-timestep physics tick.
   */
  updateFixed(dt, input) {
    // Handle F (exit/enter vehicle)
    if (input.interact && !this._lastInteractPressed) {
      if (this.mode === 'driving') {
        this.exitVehicle();
      } else {
        this.enterNearestVehicle();
      }
    }
    this._lastInteractPressed = Boolean(input.interact);

    // Handle C (cycle driving camera modes)
    if (input.cycleCamera && !this._lastCamPressed) {
      if (this.mode === 'driving') {
        this.cameraModeIndex = (this.cameraModeIndex + 1) % CAMERA_MODES.length;
        this.orbitYaw = 0;
        if (this.getCameraMode() === 'hood') {
          this.snapCamera();
        }
      }
    }
    this._lastCamPressed = Boolean(input.cycleCamera);

    // Always step active vehicle(s): full control when driving, parked handbrake when unmanned
    if (this.mode === 'driving' && this.activeVehicle) {
      this.activeVehicle.updateFixed(dt, input);
      return;
    }

    if (this.activeVehicle) {
      this.activeVehicle.updateFixed(dt, {
        throttle: 0,
        brake: 0,
        steer: 0,
        handbrake: true,
        boost: false,
        reset: false,
        toggleLights: false,
        horn: false,
      });
    }

    // On-foot Rapier dynamic capsule movement
    this._updateOnFootFixed(dt, input);
  }

  _updateOnFootFixed(dt, input) {
    const pos = this.playerBody.translation();
    if (pos.y < -20 || (input.reset && !this._lastResetPressed)) {
      // Unstuck / recover back near active vehicle
      if (this.activeVehicle) {
        this.activeVehicle.getWorldPosition(this._vPos);
        this.playerBody.setTranslation(
          { x: this._vPos.x, y: this._vPos.y + 2.2, z: this._vPos.z },
          true,
        );
      } else {
        this.playerBody.setTranslation({ x: 4, y: 2.0, z: 130 }, true);
      }
      this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }
    this._lastResetPressed = Boolean(input.reset);

    // Ground raycast below player capsule
    const groundHit = this.physics.castRay(
      { x: pos.x, y: pos.y, z: pos.z },
      { x: 0, y: -1, z: 0 },
      this.playerHeightOffset + 0.14,
      this.playerBody,
      true,
    );
    this.onFootGrounded = Boolean(groundHit && groundHit.normal.y > 0.45);

    // Camera-relative horizontal movement vector
    this.camera.getWorldDirection(this._camFwd);
    this._camFwd.y = 0;
    if (this._camFwd.lengthSq() < 1e-6) {
      this._camFwd.set(0, 0, -1);
    } else {
      this._camFwd.normalize();
    }
    this._camRight.set(-this._camFwd.z, 0, this._camFwd.x).normalize();

    const moveFwd = (input.throttle || 0) - (input.brake || 0);
    const moveRight = -(input.steer || 0); // steer = left - right -> right = -steer

    this._moveDir.set(0, 0, 0);
    this._moveDir.addScaledVector(this._camFwd, moveFwd);
    this._moveDir.addScaledVector(this._camRight, moveRight);

    const hasInput = this._moveDir.lengthSq() > 0.01;
    if (hasInput) {
      this._moveDir.normalize();
      const targetYaw = Math.atan2(-this._moveDir.x, -this._moveDir.z);
      let diff = targetYaw - this.playerYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.playerYaw += diff * Math.min(1, dt * 12);
    }

    const maxRunSpeed = input.boost ? 11.2 : 6.8;
    const targetVx = hasInput ? this._moveDir.x * maxRunSpeed : 0;
    const targetVz = hasInput ? this._moveDir.z * maxRunSpeed : 0;

    const vel = this.playerBody.linvel();
    const accelRate = this.onFootGrounded ? (hasInput ? 18 : 22) : 5.5;
    const alpha = Math.min(1, accelRate * dt);
    const vx = vel.x + (targetVx - vel.x) * alpha;
    const vz = vel.z + (targetVz - vel.z) * alpha;
    let vy = vel.y;

    if (input.handbrake && !this._lastJumpPressed && this.onFootGrounded) {
      vy = 6.9;
      this.onFootGrounded = false;
    }
    this._lastJumpPressed = Boolean(input.handbrake);

    this.playerBody.setLinvel({ x: vx, y: vy, z: vz }, true);
    this.onFootSpeed = Math.hypot(vx, vz);
  }

  /**
   * Synchronizes visual transforms (vehicle, on-foot character animation) and updates camera.
   */
  syncVisuals(dt) {
    if (this.activeVehicle) {
      this.activeVehicle.syncVisuals();
    }

    if (this.mode === 'on-foot') {
      const pos = this.playerBody.translation();
      this.character.root.position.set(pos.x, pos.y + 0.08, pos.z);
      this.character.root.rotation.set(0, this.playerYaw, 0);

      // Animate arms & legs cleanly
      if (this.onFootGrounded && this.onFootSpeed > 0.35) {
        this.walkPhase += dt * (this.onFootSpeed * 1.9);
        const swing = Math.sin(this.walkPhase) * 0.65;
        this.character.leftLeg.rotation.x = swing;
        this.character.rightLeg.rotation.x = -swing;
        this.character.leftArm.rotation.x = -swing * 0.85;
        this.character.rightArm.rotation.x = swing * 0.85;
      } else if (!this.onFootGrounded) {
        this.character.leftLeg.rotation.x = 0.38;
        this.character.rightLeg.rotation.x = -0.25;
        this.character.leftArm.rotation.x = -0.5;
        this.character.rightArm.rotation.x = 0.25;
      } else {
        const settle = Math.min(1, dt * 14);
        this.character.leftLeg.rotation.x *= 1 - settle;
        this.character.rightLeg.rotation.x *= 1 - settle;
        this.character.leftArm.rotation.x *= 1 - settle;
        this.character.rightArm.rotation.x *= 1 - settle;
      }
    }

    this._updateCamera(dt);
  }

  snapCamera() {
    this._computeCameraTargets(10);
    this.currentPos.copy(this.desiredPos);
    this.currentLook.copy(this.desiredLook);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }

  _computeCameraTargets(dt) {
    if (this.mode === 'on-foot') {
      const p = this.playerBody.translation();
      const yaw = this.playerYaw + this.orbitYaw;
      const cosP = Math.cos(this.orbitPitch);
      const sinP = Math.sin(this.orbitPitch);

      this.desiredPos.set(
        p.x + Math.sin(yaw) * cosP * this.onFootDistance,
        Math.max(0.65, p.y + 0.65 + sinP * this.onFootDistance),
        p.z + Math.cos(yaw) * cosP * this.onFootDistance,
      );
      this.desiredLook.set(p.x, p.y + 0.55, p.z);
      return { smoothPos: 12, smoothLook: 16, targetFov: 62 };
    }

    if (!this.activeVehicle) {
      return { smoothPos: 10, smoothLook: 14, targetFov: 60 };
    }

    const v = this.activeVehicle;
    v.getWorldPosition(this._vPos);
    v.getWorldQuaternion(this._vQuat);
    v.getLinearVelocity(this._vVel);

    if (this.getCameraMode() === 'hood') {
      const spec = v.spec;
      const floorY = -spec.chassisCollider.halfHeight;
      const bodyH = spec.dimensions.height - spec.rideHeight;
      const hoodY = floorY + bodyH * 0.72;
      const hoodZ = spec.frontAxleZ * 0.34;

      this._hoodLocal.set(0, hoodY, hoodZ).applyQuaternion(this._vQuat).add(this._vPos);
      this._hoodLookLocal.set(0, hoodY - 0.12, hoodZ - 26).applyQuaternion(this._vQuat).add(this._vPos);

      this.desiredPos.copy(this._hoodLocal);
      this.desiredLook.copy(this._hoodLookLocal);

      const speedFov = clamp(v.speedKmh / 300, 0, 1) * 10;
      const boostFov = v.isBoosting ? 9 : 0;
      return { smoothPos: 40, smoothLook: 40, targetFov: 68 + speedFov + boostFov };
    }

    this._fwd.set(0, 0, -1).applyQuaternion(this._vQuat);
    const baseYaw = Math.atan2(-this._fwd.x, -this._fwd.z);

    if (!this.isDragging) {
      if (this.userOrbitTimer > 0) {
        this.userOrbitTimer -= dt;
      } else if (this._vVel.lengthSq() > 9) {
        const recenterAlpha = 1 - Math.exp(-2.6 * dt);
        this.orbitYaw = THREE.MathUtils.lerp(this.orbitYaw, 0, recenterAlpha);
        this.orbitPitch = THREE.MathUtils.lerp(this.orbitPitch, 0.16, recenterAlpha);
      }
    }

    const yaw = baseYaw + this.orbitYaw;
    const cosP = Math.cos(this.orbitPitch);
    const sinP = Math.sin(this.orbitPitch);
    const dist = this.getCameraMode() === 'far' ? this.farDistance : this.chaseDistance;
    const heightBase = this.getCameraMode() === 'far' ? 1.7 : 1.17;

    this.desiredPos.set(
      this._vPos.x + Math.sin(yaw) * cosP * dist,
      Math.max(0.65, this._vPos.y + heightBase + sinP * dist),
      this._vPos.z + Math.cos(yaw) * cosP * dist,
    );

    const lookAhead = clamp(v.forwardSpeed * 0.06, -1.5, 4.5);
    this.desiredLook.set(
      this._vPos.x - Math.sin(yaw) * lookAhead,
      this._vPos.y + 0.95,
      this._vPos.z - Math.cos(yaw) * lookAhead,
    );

    const speedFov = clamp(v.speedKmh / 300, 0, 1) * 9;
    const boostFov = v.isBoosting ? 8.5 : 0;
    const baseFov = this.getCameraMode() === 'far' ? 64 : 60;
    return { smoothPos: 9.5, smoothLook: 14.0, targetFov: baseFov + speedFov + boostFov };
  }

  _updateCamera(dt) {
    const safeDt = Math.max(dt, 0.0001);
    const { smoothPos, smoothLook, targetFov } = this._computeCameraTargets(safeDt);

    if (this.getCameraMode() === 'hood' && this.mode === 'driving') {
      this.currentPos.copy(this.desiredPos);
      this.currentLook.copy(this.desiredLook);
    } else {
      this.currentPos.lerp(this.desiredPos, 1 - Math.exp(-smoothPos * safeDt));
      this.currentLook.lerp(this.desiredLook, 1 - Math.exp(-smoothLook * safeDt));
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);

    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-8 * safeDt));
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Returns current player world position & heading yaw for HUD, minimap, and shadow camera.
   */
  getPlayerPosition(target = new THREE.Vector3()) {
    if (this.mode === 'on-foot') {
      const p = this.playerBody.translation();
      return target.set(p.x, p.y, p.z);
    }
    if (this.activeVehicle) {
      return this.activeVehicle.getWorldPosition(target);
    }
    return target.set(0, 0, 0);
  }

  getPlayerHeadingYaw() {
    if (this.mode === 'on-foot') {
      return this.playerYaw;
    }
    if (this.activeVehicle) {
      this.activeVehicle.getWorldQuaternion(this._vQuat);
      this._fwd.set(0, 0, -1).applyQuaternion(this._vQuat);
      return Math.atan2(-this._fwd.x, -this._fwd.z);
    }
    return 0;
  }
}
