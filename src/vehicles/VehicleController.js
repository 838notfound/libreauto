import * as THREE from 'three';

const GEAR_RATIOS = [3.45, 2.28, 1.64, 1.24, 0.98, 0.8];

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Custom 4-wheel raycast suspension + arcade-sim handling controller
 * built atop a Rapier Dynamic RigidBody.
 */
export class VehicleController {
  constructor(physicsWorld, spec, visual, spawnPos = { x: 0, y: 0.5, z: 0 }, spawnYaw = 0) {
    this.physics = physicsWorld;
    this.RAPIER = physicsWorld.RAPIER;
    this.world = physicsWorld.world;
    this.spec = spec;
    this.visual = visual;

    this.spawnPos = { ...spawnPos };
    this.spawnYaw = spawnYaw;

    // Suspension & equilibrium calculations
    const {
      mass,
      rideHeight,
      wheelRadius,
      suspensionRestLength,
      staticSag,
      suspensionDampingRatio,
      chassisCollider,
      frontAxleZ,
      rearAxleZ,
      trackHalfWidth,
    } = spec;

    this.restLength = suspensionRestLength;
    this.staticBodyY = rideHeight + chassisCollider.halfHeight;
    const hubLocalYStatic = wheelRadius - this.staticBodyY;
    const mountLocalY = hubLocalYStatic + (suspensionRestLength - staticSag);

    // Compute per-wheel stiffness so staticSag balances gravity cleanly
    this.wheelStaticLoad = (mass * 9.81) / 4;
    this.springStiffness = this.wheelStaticLoad / Math.max(0.04, staticSag);
    const wheelEffectiveMass = mass / 4;
    this.damperCoeff = suspensionDampingRatio * 2 * Math.sqrt(this.springStiffness * wheelEffectiveMass);
    this.maxWheelForce = mass * 9.81 * 1.5;

    this.wheelMounts = [
      new THREE.Vector3(-trackHalfWidth, mountLocalY, frontAxleZ), // FL
      new THREE.Vector3(trackHalfWidth, mountLocalY, frontAxleZ),  // FR
      new THREE.Vector3(-trackHalfWidth, mountLocalY, rearAxleZ),  // RL
      new THREE.Vector3(trackHalfWidth, mountLocalY, rearAxleZ),   // RR
    ];

    this.wheelStates = this.wheelMounts.map(() => ({
      grounded: false,
      compression: staticSag,
      springLength: suspensionRestLength - staticSag,
      steerAngle: 0,
      spinAngle: 0,
      lateralSlip: 0,
    }));

    // Driving & telemetry state
    this.steerInput = 0;
    this.steerAngle = 0;
    this.nitro = 1.0;
    this.isBoosting = false;
    this.isDrifting = false;
    this.headlightsOn = false;
    this.gearIndex = 0;
    this.gearLabel = spec.isEV ? 'D' : '1';
    this.rpm = spec.audio.idleRpm;
    this.rpmNorm = 0.1;
    this.speedKmh = 0;
    this.forwardSpeed = 0;
    this.groundedWheels = 4;
    this.lateralSlip = 0;
    this.braking = false;
    this.reversing = false;
    this.hornActive = false;

    this._lastResetPressed = false;
    this._lastLightsPressed = false;

    // Reusable scratch objects (zero per-frame allocations)
    this._bodyPos = new THREE.Vector3();
    this._bodyQuat = new THREE.Quaternion();
    this._linvel = new THREE.Vector3();
    this._angvel = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._down = new THREE.Vector3();
    this._mountWorld = new THREE.Vector3();
    this._forcePoint = new THREE.Vector3();
    this._forcePointLocal = new THREE.Vector3();
    this._velPoint = new THREE.Vector3();
    this._hitNormal = new THREE.Vector3();
    this._wheelFwd = new THREE.Vector3();
    this._wheelRight = new THREE.Vector3();
    this._surfFwd = new THREE.Vector3();
    this._surfRight = new THREE.Vector3();
    this._wheelVel = new THREE.Vector3();
    this._steerQuat = new THREE.Quaternion();
    this._yAxis = new THREE.Vector3(0, 1, 0);

    this.body = this._createChassisBody(spawnPos, spawnYaw);
    this.syncVisuals(0);
  }

  _createChassisBody(spawnPos, spawnYaw) {
    const { mass, comOffsetY, chassisCollider } = this.spec;
    const { halfWidth: hw, halfHeight: hh, halfLength: hl, roofHeight } = chassisCollider;

    const fullW = hw * 2;
    const fullH = hh * 2;
    const fullL = hl * 2;

    // Box-approximated principal moments of inertia with extra roll/pitch stability
    const ix = (mass * (fullH * fullH + fullL * fullL)) / 10;
    const iy = (mass * (fullW * fullW + fullL * fullL)) / 10;
    const iz = (mass * (fullW * fullW + fullH * fullH)) / 9;

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spawnYaw);
    const startY = Math.max(spawnPos.y ?? 0, this.staticBodyY);

    const bodyDesc = this.RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawnPos.x, startY, spawnPos.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setLinearDamping(0.04)
      .setAngularDamping(0.18)
      .setAdditionalMassProperties(
        mass,
        { x: 0, y: comOffsetY, z: 0 },
        { x: ix, y: iy, z: iz },
        { x: 0, y: 0, z: 0, w: 1 },
      );

    const body = this.world.createRigidBody(bodyDesc);

    // Chamfered lower nose/tail + raised skid floorpan prevents high-speed road/curb snags
    const topY = -hh + roofHeight;
    const hullVerts = new Float32Array([
      // Raised low-friction mid-chassis skid floorpan (+0.04m margin above visual floorpan)
      -hw * 0.94, -hh + 0.04, -hl * 0.65,
      hw * 0.94, -hh + 0.04, -hl * 0.65,
      -hw * 0.94, -hh + 0.04, hl * 0.65,
      hw * 0.94, -hh + 0.04, hl * 0.65,
      // Chamfered front nose & rear tail lower edges (+0.11m clearance for steep ramps)
      -hw * 0.86, -hh + 0.11, -hl,
      hw * 0.86, -hh + 0.11, -hl,
      -hw * 0.88, -hh + 0.11, hl,
      hw * 0.88, -hh + 0.11, hl,
      // Beltline shoulder perimeter
      -hw, hh * 0.85, -hl * 0.92,
      hw, hh * 0.85, -hl * 0.92,
      -hw, hh * 0.85, hl * 0.92,
      hw, hh * 0.85, hl * 0.92,
      // Tapered greenhouse roof
      -hw * 0.68, topY, -hl * 0.16,
      hw * 0.68, topY, -hl * 0.16,
      -hw * 0.68, topY, hl * 0.3,
      hw * 0.68, topY, hl * 0.3,
    ]);

    const colliderDesc =
      this.RAPIER.ColliderDesc.convexHull(hullVerts) ||
      this.RAPIER.ColliderDesc.cuboid(hw, hh, hl);

    colliderDesc.setDensity(0).setFriction(0.01).setRestitution(0.0);
    this.world.createCollider(colliderDesc, body);

    return body;
  }

  /**
   * Resets the car upright in place (preserving yaw) or back to spawn if fallen below void.
   */
  resetUpright(toSpawn = false) {
    if (toSpawn) {
      const q = new THREE.Quaternion().setFromAxisAngle(this._yAxis, this.spawnYaw);
      this.body.setTranslation({ x: this.spawnPos.x, y: this.staticBodyY + 0.25, z: this.spawnPos.z }, true);
      this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    } else {
      const pos = this.body.translation();
      const rot = this.body.rotation();
      this._bodyQuat.set(rot.x, rot.y, rot.z, rot.w);
      this._forward.set(0, 0, -1).applyQuaternion(this._bodyQuat);
      this._forward.y = 0;
      const yaw =
        this._forward.lengthSq() > 1e-4
          ? Math.atan2(-this._forward.x, -this._forward.z)
          : this.spawnYaw;

      const q = new THREE.Quaternion().setFromAxisAngle(this._yAxis, yaw);
      const safeY = pos.y < -10 ? this.staticBodyY + 0.5 : Math.max(pos.y + 0.9, this.staticBodyY + 0.3);
      this.body.setTranslation({ x: pos.x, y: safeY, z: pos.z }, true);
      this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    }

    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);
    this.speedKmh = 0;
    this.forwardSpeed = 0;
    this.steerInput = 0;
    this.steerAngle = 0;
    this.gearIndex = 0;
    this.gearLabel = this.spec.isEV ? 'P' : 'N';
    this.rpm = this.spec.audio.idleRpm;
  }

  /**
   * Executes one fixed-timestep physics tick (1/60s).
   */
  updateFixed(dt, input) {
    if (!Number.isFinite(dt) || dt <= 0) return;

    this.body.resetForces(false);
    this.body.resetTorques(false);

    // Handle edge-triggered inputs
    if (input.reset && !this._lastResetPressed) {
      this.resetUpright(false);
    }
    this._lastResetPressed = Boolean(input.reset);

    if (input.toggleLights && !this._lastLightsPressed) {
      this.headlightsOn = !this.headlightsOn;
    }
    this._lastLightsPressed = Boolean(input.toggleLights);

    this.hornActive = Boolean(input.horn);

    // Sync current body transform & velocity
    const t = this.body.translation();
    const r = this.body.rotation();
    if (t.y < -25) {
      this.resetUpright(true);
      return;
    }

    const lv = this.body.linvel();
    const av = this.body.angvel();

    this._bodyPos.set(t.x, t.y, t.z);
    this._bodyQuat.set(r.x, r.y, r.z, r.w);
    this._linvel.set(lv.x, lv.y, lv.z);
    this._angvel.set(av.x, av.y, av.z);

    this._forward.set(0, 0, -1).applyQuaternion(this._bodyQuat).normalize();
    this._right.set(1, 0, 0).applyQuaternion(this._bodyQuat).normalize();
    this._up.set(0, 1, 0).applyQuaternion(this._bodyQuat).normalize();
    this._down.copy(this._up).negate();

    const rawSpeedMs = this._linvel.length();
    this.forwardSpeed = this._linvel.dot(this._forward);
    this.speedKmh = Math.abs(this.forwardSpeed) * 3.6;

    const handbrake = Boolean(input.handbrake);

    // Responsive, progressive, speed-sensitive steering smoothing
    const rawSteerInput = clamp(input.steer || 0, -1, 1);
    let steerInputRate;
    if (Math.abs(rawSteerInput) < 0.01) {
      // Crisp self-centering when A/D is released
      steerInputRate = 9.5;
    } else if (rawSteerInput * this.steerInput < -0.01) {
      // Snappy counter-steering when reversing turn direction
      steerInputRate = 10.5;
    } else {
      // Immediate turn-in with slight smoothing to prevent single-frame snap
      steerInputRate = 7.2;
    }
    const steerInputStep = steerInputRate * dt;
    if (Math.abs(rawSteerInput - this.steerInput) <= steerInputStep) {
      this.steerInput = rawSteerInput;
    } else {
      this.steerInput += Math.sign(rawSteerInput - this.steerInput) * steerInputStep;
    }

    const absSteer = Math.abs(this.steerInput);
    const shapedSteer = Math.sign(this.steerInput) * (0.85 * absSteer + 0.15 * absSteer * absSteer);
    const speedRatioSteer = 1 - 1 / (1 + Math.pow(this.speedKmh / 56, 1.55));
    let maxSteer = lerp(this.spec.maxSteerAngle, this.spec.highSpeedSteerAngle, speedRatioSteer);
    if (handbrake && this.speedKmh > 15) {
      maxSteer = Math.min(this.spec.maxSteerAngle, maxSteer * 1.3);
    }
    this.steerAngle = shapedSteer * maxSteer;

    // Throttle / Brake / Reverse intent
    const throttleIn = clamp(input.throttle || 0, 0, 1);
    const brakeIn = clamp(input.brake || 0, 0, 1);

    let driveCmd = 0;
    let brakeCmd = 0;
    let isReversing = false;

    if (brakeIn > 0.05) {
      if (this.forwardSpeed > 1.8) {
        brakeCmd = brakeIn;
      } else {
        isReversing = true;
        driveCmd = -brakeIn;
      }
    } else if (throttleIn > 0.05) {
      if (this.forwardSpeed < -1.8) {
        brakeCmd = throttleIn;
      } else {
        driveCmd = throttleIn;
      }
    }

    // Nitro boost management
    const wantsBoost = Boolean(input.boost) && driveCmd > 0.1 && this.nitro > 0.02;
    this.isBoosting = wantsBoost;
    if (wantsBoost) {
      this.nitro = Math.max(0, this.nitro - dt * 0.24);
    } else {
      const regenRate = this.isDrifting ? 0.16 : 0.085;
      this.nitro = Math.min(1, this.nitro + dt * regenRate);
    }

    const effectiveTopSpeedMs = (this.spec.topSpeedKmh / 3.6) * (this.isBoosting ? 1.22 : 1.0);
    const boostMult = this.isBoosting ? 1.55 : 1.0;

    // Gearbox & RPM update
    this._updateGearbox(dt, driveCmd, isReversing, effectiveTopSpeedMs);

    this.braking = brakeCmd > 0.1 || (handbrake && rawSpeedMs > 1.5);
    this.reversing = isReversing;

    // 4-wheel raycast suspension + tire forces
    const rayMaxToi = this.restLength + this.spec.wheelRadius;
    const compressions = [0, 0, 0, 0];
    const normalForces = [0, 0, 0, 0];
    let groundedCount = 0;
    let maxSlip = 0;

    for (let i = 0; i < 4; i += 1) {
      const state = this.wheelStates[i];
      const mountLocal = this.wheelMounts[i];
      const isFront = i < 2;

      this._mountWorld.copy(mountLocal).applyQuaternion(this._bodyQuat).add(this._bodyPos);

      const hit = this.physics.castRay(this._mountWorld, this._down, rayMaxToi, this.body, true);

      if (hit) {
        const distToGround = hit.toi;
        const springLen = distToGround - this.spec.wheelRadius;

        if (springLen <= this.restLength) {
          groundedCount += 1;
          state.grounded = true;
          const comp = clamp(this.restLength - springLen, 0, this.restLength);
          state.compression = comp;
          state.springLength = Math.max(0.03, springLen);
          compressions[i] = comp;

          this._hitNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
          if (this._hitNormal.lengthSq() > 1e-6) {
            this._hitNormal.normalize();
          } else {
            this._hitNormal.copy(this._up);
          }

          // Guard against sideways wall hits counting as upward suspension spikes
          const normalAlign = this._hitNormal.dot(this._up);
          if (normalAlign > 0.25) {
            const pVel = this.body.velocityAtPoint({
              x: this._mountWorld.x,
              y: this._mountWorld.y,
              z: this._mountWorld.z,
            });
            const velAlongRay = pVel.x * this._up.x + pVel.y * this._up.y + pVel.z * this._up.z;

            const bumpStart = this.spec.staticSag + (this.restLength - this.spec.staticSag) * 0.4;
            const extraComp = Math.max(0, comp - bumpStart);
            const springForce = this.springStiffness * (comp + extraComp * 2.2);
            const rawSpring = springForce - this.damperCoeff * velAlongRay;
            const nForce = clamp(rawSpring, 0, this.maxWheelForce);
            normalForces[i] = nForce;

            if (nForce > 0) {
              this.body.addForceAtPoint(
                {
                  x: this._hitNormal.x * nForce,
                  y: this._hitNormal.y * nForce,
                  z: this._hitNormal.z * nForce,
                },
                { x: this._mountWorld.x, y: this._mountWorld.y, z: this._mountWorld.z },
                false,
              );
            }
          }

          // Compute wheel orientation & surface-projected forward/right basis
          const wheelSteer = isFront ? this.steerAngle : 0;
          state.steerAngle = wheelSteer;
          this._steerQuat.setFromAxisAngle(this._up, wheelSteer);
          this._wheelFwd.copy(this._forward).applyQuaternion(this._steerQuat).normalize();
          this._wheelRight.copy(this._right).applyQuaternion(this._steerQuat).normalize();

          this._surfFwd.copy(this._wheelFwd).addScaledVector(this._hitNormal, -this._wheelFwd.dot(this._hitNormal));
          if (this._surfFwd.lengthSq() > 1e-6) {
            this._surfFwd.normalize();
          } else {
            this._surfFwd.copy(this._wheelFwd);
          }

          this._surfRight.copy(this._wheelRight).addScaledVector(this._hitNormal, -this._wheelRight.dot(this._hitNormal));
          if (this._surfRight.lengthSq() > 1e-6) {
            this._surfRight.normalize();
          } else {
            this._surfRight.copy(this._wheelRight);
          }

          // Sample tire velocity at hub height so body roll rate doesn't skew lateral slip
          this._velPoint.copy(this._mountWorld).addScaledVector(this._down, state.springLength);
          const wv = this.body.velocityAtPoint({
            x: this._velPoint.x,
            y: this._velPoint.y,
            z: this._velPoint.z,
          });
          this._wheelVel.set(wv.x, wv.y, wv.z);

          // Apply tire forces slightly below COM for realistic outward cornering roll without flip risk
          const rollLeverArm = clamp(this.spec.chassisCollider.halfHeight * 0.72, 0.15, 0.23);
          this._forcePointLocal.set(mountLocal.x, this.spec.comOffsetY - rollLeverArm, mountLocal.z);
          this._forcePoint.copy(this._forcePointLocal).applyQuaternion(this._bodyQuat).add(this._bodyPos);

          const vFwd = this._wheelVel.dot(this._surfFwd);
          const vLat = this._wheelVel.dot(this._surfRight);
          const absLat = Math.abs(vLat);
          state.lateralSlip = absLat;
          if (absLat > maxSlip) maxSlip = absLat;

          // 1) Lateral tire grip force (slip-angle curve with crisp turn-in and stable rear balance)
          const axleLoad = Math.max(normalForces[i], this.wheelStaticLoad * 0.45);
          const gripBias = isFront ? 1.03 : this.spec.rearGripBias;
          const handbrakeGrip = !isFront && handbrake ? this.spec.driftBias : 1.0;
          const maxLatForce = axleLoad * this.spec.lateralGrip * gripBias * handbrakeGrip;

          const refFwdSpeed = Math.max(Math.abs(vFwd), 5.0);
          const peakSlipAngle = isFront ? 0.16 : 0.14;
          const slipNorm = vLat / (refFwdSpeed * peakSlipAngle);
          const latForce = -maxLatForce * Math.tanh(slipNorm);

          // 2) Longitudinal drive / brake / rolling drag force
          let lonForce = 0;
          const torqueShare = isFront
            ? this.spec.frontTorqueSplit * 0.5
            : this.spec.rearTorqueSplit * 0.5;

          if (brakeCmd > 0.05) {
            const brakeDir = -Math.sign(vFwd);
            const highSpeedAssist = 1 + clamp((Math.abs(vFwd) - 18) / 45, 0, 0.22);
            lonForce =
              brakeDir *
              (this.spec.brakeForce * 0.33 * highSpeedAssist) *
              brakeCmd *
              clamp(Math.abs(vFwd) * 2.0, 0, 1);
          } else if (handbrake && !isFront) {
            lonForce = -Math.sign(vFwd) * (this.spec.brakeForce * 0.18) * clamp(Math.abs(vFwd) * 2.0, 0, 1);
          } else if (driveCmd > 0.02) {
            const speedRatio = clamp(this.forwardSpeed / effectiveTopSpeedMs, 0, 1.05);
            const curveFactor = this.spec.isEV
              ? lerp(1.08, 0.52, speedRatio)
              : lerp(1.0, 0.62, speedRatio);
            const speedCutoff = speedRatio >= 1.0 ? 0.0 : 1.0 - Math.pow(speedRatio, 6);
            lonForce = this.spec.engineForce * torqueShare * driveCmd * boostMult * curveFactor * speedCutoff;
          } else if (driveCmd < -0.02) {
            const revCapMs = 68 / 3.6;
            const revRatio = clamp(-this.forwardSpeed / revCapMs, 0, 1.05);
            const revCutoff = revRatio >= 1.0 ? 0.0 : 1.0;
            lonForce = this.spec.reverseForce * torqueShare * driveCmd * revCutoff;
          } else {
            // Mild rolling resistance when coasting
            lonForce = -vFwd * 16.0;
          }

          // Apply combined horizontal tire force
          const fx = this._surfFwd.x * lonForce + this._surfRight.x * latForce;
          const fy = this._surfFwd.y * lonForce + this._surfRight.y * latForce;
          const fz = this._surfFwd.z * lonForce + this._surfRight.z * latForce;

          if (Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) {
            this.body.addForceAtPoint(
              { x: fx, y: fy, z: fz },
              { x: this._forcePoint.x, y: this._forcePoint.y, z: this._forcePoint.z },
              false,
            );
          }

          // Spin wheel visually according to surface speed (with extra wheelspin during handbrake/boost)
          const wheelSpinSpeed = driveCmd > 0.2 && this.isBoosting ? vFwd * 1.18 : handbrake && !isFront ? 0 : vFwd;
          state.spinAngle -= (wheelSpinSpeed * dt) / Math.max(0.15, this.spec.wheelRadius);
        } else {
          this._setWheelAirborne(state, isFront, driveCmd, dt);
        }
      } else {
        this._setWheelAirborne(state, isFront, driveCmd, dt);
      }
    }

    // Anti-roll bars across front axle (0-1) and rear axle (2-3)
    this._applyAntiRoll(0, 1, compressions);
    this._applyAntiRoll(2, 3, compressions);

    this.groundedWheels = groundedCount;
    this.lateralSlip = maxSlip;
    const bodySlipAngle = Math.atan2(maxSlip, Math.max(4.0, Math.abs(this.forwardSpeed)));
    this.isDrifting =
      groundedCount >= 2 &&
      ((maxSlip > 4.6 && bodySlipAngle > 0.2) || (handbrake && rawSpeedMs > 5.0));

    // Yaw stability & self-aligning damping: eliminates lingering post-turn rotation on steer release
    if (groundedCount >= 2) {
      const yawRate = this._angvel.dot(this._up);
      const wheelbase = Math.max(1.5, this.spec.rearAxleZ - this.spec.frontAxleZ);
      const understeerGrad = 0.00095;
      const steerDenom = wheelbase * (1 + understeerGrad * this.forwardSpeed * this.forwardSpeed);
      const targetYawRate = (this.forwardSpeed * Math.tan(this.steerAngle)) / steerDenom;
      const yawError = yawRate - targetYawRate;

      let yawDampGain;
      if (handbrake) {
        yawDampGain = 0.35;
      } else if (Math.abs(rawSteerInput) < 0.05) {
        yawDampGain = 3.4;
      } else {
        yawDampGain = 1.2;
      }

      const yawTorque = -yawError * this.spec.mass * yawDampGain;
      this.body.addTorque(
        {
          x: this._up.x * yawTorque,
          y: this._up.y * yawTorque,
          z: this._up.z * yawTorque,
        },
        false,
      );
    }

    // Aerodynamic drag and speed-squared downforce
    if (rawSpeedMs > 0.5) {
      const dragMag = -0.5 * 1.225 * this.spec.dragCoeff * rawSpeedMs;
      this.body.addForce(
        {
          x: this._linvel.x * dragMag,
          y: this._linvel.y * dragMag * 0.35,
          z: this._linvel.z * dragMag,
        },
        false,
      );

      if (groundedCount >= 2) {
        const rawDownforce = this.spec.downforceCoeff * rawSpeedMs * rawSpeedMs;
        const downforce = Math.min(rawDownforce, this.spec.mass * 9.81 * 0.38);
        this.body.addForce(
          {
            x: -this._up.x * downforce,
            y: -this._up.y * downforce,
            z: -this._up.z * downforce,
          },
          false,
        );
      }
    }

    // Gentle airborne pitch/roll damping for predictable stunt ramp landings
    if (groundedCount === 0) {
      this.body.addTorque(
        {
          x: -this._angvel.x * this.spec.mass * 0.55,
          y: -this._angvel.y * this.spec.mass * 0.2,
          z: -this._angvel.z * this.spec.mass * 0.55,
        },
        false,
      );
    }
  }

  _setWheelAirborne(state, isFront, driveCmd, dt) {
    state.grounded = false;
    state.compression = 0;
    state.springLength = lerp(state.springLength, this.restLength, clamp(dt * 12, 0, 1));
    state.steerAngle = isFront ? this.steerAngle : 0;
    state.lateralSlip = 0;
    const freeSpin = Math.abs(driveCmd) > 0.05 ? driveCmd * 26 : this.forwardSpeed / Math.max(0.15, this.spec.wheelRadius);
    state.spinAngle -= freeSpin * dt;
  }

  _applyAntiRoll(leftIdx, rightIdx, compressions) {
    const leftGrounded = this.wheelStates[leftIdx].grounded;
    const rightGrounded = this.wheelStates[rightIdx].grounded;
    if (!leftGrounded && !rightGrounded) return;

    const travelDiff = compressions[leftIdx] - compressions[rightIdx];
    const antiRollForce = travelDiff * this.spec.antiRollStiffness;

    if (leftGrounded) {
      const m = this._mountWorld.copy(this.wheelMounts[leftIdx]).applyQuaternion(this._bodyQuat).add(this._bodyPos);
      this.body.addForceAtPoint(
        { x: -this._up.x * antiRollForce, y: -this._up.y * antiRollForce, z: -this._up.z * antiRollForce },
        { x: m.x, y: m.y, z: m.z },
        false,
      );
    }
    if (rightGrounded) {
      const m = this._mountWorld.copy(this.wheelMounts[rightIdx]).applyQuaternion(this._bodyQuat).add(this._bodyPos);
      this.body.addForceAtPoint(
        { x: this._up.x * antiRollForce, y: this._up.y * antiRollForce, z: this._up.z * antiRollForce },
        { x: m.x, y: m.y, z: m.z },
        false,
      );
    }
  }

  _updateGearbox(dt, driveCmd, isReversing, maxSpeedMs) {
    const { idleRpm, redlineRpm } = this.spec.audio;
    if (isReversing || this.forwardSpeed < -1.0) {
      this.gearLabel = 'R';
      const revNorm = clamp(-this.forwardSpeed / (65 / 3.6), 0, 1);
      const targetRpm = lerp(idleRpm + 300, redlineRpm * 0.72, revNorm);
      this.rpm = lerp(this.rpm, targetRpm, clamp(dt * 10, 0, 1));
      this.rpmNorm = clamp(this.rpm / Math.max(1, redlineRpm), 0, 1);
      return;
    }

    if (this.spec.isEV) {
      this.gearLabel = Math.abs(this.forwardSpeed) < 0.3 && Math.abs(driveCmd) < 0.05 ? 'P' : 'D';
      const norm = clamp(Math.abs(this.forwardSpeed) / maxSpeedMs, 0, 1);
      this.rpm = lerp(this.rpm, norm * redlineRpm, clamp(dt * 12, 0, 1));
      this.rpmNorm = clamp(norm, 0, 1);
      return;
    }

    if (Math.abs(this.forwardSpeed) < 0.4 && Math.abs(driveCmd) < 0.05) {
      this.gearLabel = 'N';
      this.gearIndex = 0;
      this.rpm = lerp(this.rpm, idleRpm, clamp(dt * 8, 0, 1));
      this.rpmNorm = clamp(this.rpm / redlineRpm, 0, 1);
      return;
    }

    const speedRatio = clamp(Math.abs(this.forwardSpeed) / maxSpeedMs, 0, 1.05);
    const topRatio = GEAR_RATIOS[GEAR_RATIOS.length - 1];
    const ratio = GEAR_RATIOS[this.gearIndex];
    const gearScale = topRatio / ratio;
    let targetNorm = clamp(speedRatio / gearScale + Math.max(0, driveCmd) * 0.14, 0.14, 1.0);

    if (targetNorm > 0.92 && this.gearIndex < GEAR_RATIOS.length - 1) {
      this.gearIndex += 1;
    } else if (targetNorm < 0.36 && this.gearIndex > 0) {
      this.gearIndex -= 1;
    }

    const activeScale = topRatio / GEAR_RATIOS[this.gearIndex];
    targetNorm = clamp(speedRatio / activeScale + Math.max(0, driveCmd) * 0.12, 0.13, 0.99);
    const targetRpm = lerp(idleRpm, redlineRpm, targetNorm);
    this.rpm = lerp(this.rpm, targetRpm, clamp(dt * 12, 0, 1));
    this.rpmNorm = clamp(this.rpm / redlineRpm, 0, 1);
    this.gearLabel = String(this.gearIndex + 1);
  }

  /**
   * Synchronizes the Three.js chassis group, 4 wheel positions/rotations, and light states.
   */
  syncVisuals() {
    const pos = this.body.translation();
    const rot = this.body.rotation();

    this.visual.group.position.set(pos.x, pos.y, pos.z);
    this.visual.group.quaternion.set(rot.x, rot.y, rot.z, rot.w);

    for (let i = 0; i < 4; i += 1) {
      const mount = this.wheelMounts[i];
      const state = this.wheelStates[i];
      const wheel = this.visual.wheels[i];

      wheel.steerPivot.position.set(mount.x, mount.y - state.springLength, mount.z);
      wheel.steerPivot.rotation.y = state.steerAngle;
      wheel.spinGroup.rotation.x = state.spinAngle;
    }

    this.visual.setLightState({
      headlightsOn: this.headlightsOn,
      braking: this.braking,
      reversing: this.reversing,
    });
  }

  getWorldPosition(target = new THREE.Vector3()) {
    const t = this.body.translation();
    return target.set(t.x, t.y, t.z);
  }

  getWorldQuaternion(target = new THREE.Quaternion()) {
    const r = this.body.rotation();
    return target.set(r.x, r.y, r.z, r.w);
  }

  getLinearVelocity(target = new THREE.Vector3()) {
    const v = this.body.linvel();
    return target.set(v.x, v.y, v.z);
  }

  getTelemetry() {
    return {
      carName: this.spec.name,
      carTag: `${this.spec.category} · ${this.spec.drivetrain}`,
      speedKmh: Math.round(this.speedKmh),
      gear: this.gearLabel,
      rpm: Math.round(this.rpm),
      rpmNorm: this.rpmNorm,
      nitro: this.nitro,
      isBoosting: this.isBoosting,
      isDrifting: this.isDrifting,
      headlightsOn: this.headlightsOn,
      hornActive: this.hornActive,
      groundedWheels: this.groundedWheels,
    };
  }
}
