import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/**
 * Wraps the Rapier WASM physics world, fixed-timestep accumulator,
 * static collider helpers, and vehicle-safe raycasts.
 */
export class PhysicsWorld {
  constructor(rapier, world) {
    this.RAPIER = rapier;
    this.world = world;
    this.fixedDt = 1 / 60;
    this.maxFrameDt = 0.05;
    this.maxSubSteps = 4;
    this.accumulator = 0;

    this.world.timestep = this.fixedDt;
  }

  /**
   * Initializes Rapier WASM asynchronously and constructs a PhysicsWorld.
   * @returns {Promise<PhysicsWorld>}
   */
  static async create() {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    return new PhysicsWorld(RAPIER, world);
  }

  /**
   * Advances physics in fixed 1/60s increments, clamping frame dt <= 0.05s.
   * Calls `onFixedStep(fixedDt)` before each Rapier world step.
   * @param {number} frameDt
   * @param {(fixedDt: number) => void} [onFixedStep]
   * @returns {number} Number of physics substeps executed
   */
  step(frameDt, onFixedStep) {
    if (!Number.isFinite(frameDt) || frameDt <= 0) {
      return 0;
    }

    const clampedDt = Math.min(frameDt, this.maxFrameDt);
    this.accumulator += clampedDt;

    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSubSteps) {
      if (onFixedStep) {
        onFixedStep(this.fixedDt);
      }
      this.world.step();
      this.accumulator -= this.fixedDt;
      steps += 1;
    }

    // Prevent spiral of death if a frame stalls longer than maxSubSteps * fixedDt
    if (steps >= this.maxSubSteps && this.accumulator > this.fixedDt) {
      this.accumulator = this.fixedDt * 0.5;
    }

    return steps;
  }

  /**
   * Creates a static cuboid collider attached to a fixed rigid body.
   */
  createStaticCuboid(
    position,
    halfExtents,
    { rotation = null, friction = 0.85, restitution = 0.05 } = {},
  ) {
    const bodyDesc = this.RAPIER.RigidBodyDesc.fixed().setTranslation(
      position.x,
      position.y,
      position.z,
    );

    if (rotation) {
      bodyDesc.setRotation({
        x: rotation.x,
        y: rotation.y,
        z: rotation.z,
        w: rotation.w,
      });
    }

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = this.RAPIER.ColliderDesc.cuboid(
      halfExtents.x,
      halfExtents.y,
      halfExtents.z,
    )
      .setFriction(friction)
      .setRestitution(restitution);

    const collider = this.world.createCollider(colliderDesc, body);
    return { body, collider };
  }

  /**
   * Creates a smooth triangular-prism wedge ramp collider whose entry edge sits flush with y = 0.
   * At yaw = 0, the low entry edge is at +length/2 and climbs toward -length/2 (local -Z forward).
   */
  createStaticRamp(
    position,
    { width, height, length },
    yaw = 0,
    { friction = 0.9, restitution = 0.02 } = {},
  ) {
    const hw = width * 0.5;
    const hl = length * 0.5;
    const baseY = -0.02;

    // 6-vertex wedge prism so the ramp entry edge has zero step-up lip
    const vertices = new Float32Array([
      -hw, baseY, hl,
      hw, baseY, hl,
      -hw, baseY, -hl,
      hw, baseY, -hl,
      -hw, height, -hl,
      hw, height, -hl,
    ]);

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const bodyDesc = this.RAPIER.RigidBodyDesc.fixed()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = this.RAPIER.ColliderDesc.convexHull(vertices);
    if (!colliderDesc) {
      throw new Error('Failed to create convex hull for static ramp');
    }
    colliderDesc.setFriction(friction).setRestitution(restitution);

    const collider = this.world.createCollider(colliderDesc, body);
    return { body, collider };
  }

  /**
   * Casts a ray and returns hit distance + surface normal, ignoring `excludeBody` (e.g. casting chassis).
   * Guards against non-finite inputs and zero-length directions.
   */
  castRay(origin, dir, maxToi, excludeBody = null, solid = true) {
    if (
      !Number.isFinite(maxToi) ||
      maxToi <= 0 ||
      !Number.isFinite(origin.x) ||
      !Number.isFinite(origin.y) ||
      !Number.isFinite(origin.z) ||
      !Number.isFinite(dir.x) ||
      !Number.isFinite(dir.y) ||
      !Number.isFinite(dir.z)
    ) {
      return null;
    }

    const lenSq = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z;
    if (lenSq < 1e-10) {
      return null;
    }

    const invLen = 1 / Math.sqrt(lenSq);
    const nx = dir.x * invLen;
    const ny = dir.y * invLen;
    const nz = dir.z * invLen;

    const ray = new this.RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: nx, y: ny, z: nz },
    );

    const hit = this.world.castRayAndGetNormal(
      ray,
      maxToi,
      solid,
      undefined,
      undefined,
      undefined,
      excludeBody ?? undefined,
    );

    if (
      !hit ||
      !Number.isFinite(hit.timeOfImpact) ||
      !hit.normal ||
      !Number.isFinite(hit.normal.x) ||
      !Number.isFinite(hit.normal.y) ||
      !Number.isFinite(hit.normal.z)
    ) {
      return null;
    }

    const toi = hit.timeOfImpact;
    return {
      toi,
      normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
      point: {
        x: origin.x + nx * toi,
        y: origin.y + ny * toi,
        z: origin.z + nz * toi,
      },
      collider: hit.collider,
    };
  }
}
