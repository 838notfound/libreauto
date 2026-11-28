import * as THREE from 'three';
import { CAR_CATALOG } from '../vehicles/CarCatalog.js';
import { createVehicleVisual } from '../vehicles/VehicleFactory.js';
import { CITY_CONFIG, getRoadGraph, getRoadLineCoord, getRoadLineWidth, seededRandom } from '../world/MapLayout.js';

const TRAFFIC_PAINTS = [
  0xe2e8f0, // Pearl silver
  0x334155, // Graphite slate
  0x1e3a8a, // Midnight cobalt
  0x991b1b, // Deep crimson
  0x0f766e, // Coastal teal
  0xd97706, // Amber copper
  0xf8fafc, // Glacier white
  0x3f6212, // Olive metallic
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerpAngle(a, b, t) {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Manages 16 pooled lightweight AI traffic vehicles cruising city streets,
 * turning smoothly at intersections along right-hand lanes, circulating the
 * Central Plaza roundabout, and looping the Coastal Ring Expressway.
 */
export class TrafficManager {
  constructor(scene, physicsWorld) {
    this.scene = scene;
    this.physics = physicsWorld;
    this.RAPIER = physicsWorld.RAPIER;
    this.world = physicsWorld.world;
    this.graph = getRoadGraph();

    this.agents = [];
    this.trafficBodies = new Set();
    this.nightLightsOn = false;
    this.frameCounter = 0;

    this._posScratch = new THREE.Vector3();
    this._quatScratch = new THREE.Quaternion();
    this._yAxis = new THREE.Vector3(0, 1, 0);
    this._rayOrigin = new THREE.Vector3();
    this._rayDir = new THREE.Vector3();

    this._buildGridAdjacency();
    this._spawnTrafficPool();
  }

  /**
   * Builds valid city-grid intersection nodes (1..11 x 1..11) excluding suppressed
   * park/dockyard centers, plus outer ring-road loop paths.
   */
  _buildGridAdjacency() {
    this.nodes = new Map();
    const { gridCount } = CITY_CONFIG;

    const isBlockedGridNode = (gx, gz) => {
      // Skip outer perimeter border nodes (ring road uses dedicated smooth loop)
      if (gx <= 0 || gx >= gridCount || gz <= 0 || gz >= gridCount) return true;
      // Skip suppressed interior Central Park meadow & Dockyard stunt yard crossings
      if (gx === 4 && gz === 8) return true;
      if (gx === 10 && gz === 10) return true;
      // Keep traffic out of the Dockyard stunt & drift yard (9..11, 9..11)
      if (gx >= 9 && gz >= 9) return true;
      return false;
    };

    const validSeg = (gx, gz, nx, nz) => {
      if (isBlockedGridNode(nx, nz)) return false;
      // Check Central Park suppressed edges
      if (gx === 4 && nx === 4 && ((gz === 7 && nz === 8) || (gz === 8 && nz === 9) || (gz === 8 && nz === 7) || (gz === 9 && nz === 8))) {
        return false;
      }
      if (gz === 8 && nz === 8 && ((gx === 3 && nx === 4) || (gx === 4 && nx === 5) || (gx === 4 && nx === 3) || (gx === 5 && nx === 4))) {
        return false;
      }
      return true;
    };

    const key = (gx, gz) => `${gx},${gz}`;

    for (let gx = 1; gx < gridCount; gx += 1) {
      for (let gz = 1; gz < gridCount; gz += 1) {
        if (isBlockedGridNode(gx, gz)) continue;
        const neighbors = [];
        const candidates = [
          [gx, gz - 1, 0, -1], // North
          [gx + 1, gz, 1, 0],  // East
          [gx, gz + 1, 0, 1],  // South
          [gx - 1, gz, -1, 0], // West
        ];
        for (const [nx, nz, dx, dz] of candidates) {
          if (validSeg(gx, gz, nx, nz)) {
            neighbors.push({ key: key(nx, nz), gx: nx, gz: nz, dx, dz });
          }
        }
        if (neighbors.length > 0) {
          this.nodes.set(key(gx, gz), {
            key: key(gx, gz),
            gx,
            gz,
            x: getRoadLineCoord(gx),
            z: getRoadLineCoord(gz),
            roadHalfWidthX: getRoadLineWidth(gx) * 0.5,
            roadHalfWidthZ: getRoadLineWidth(gz) * 0.5,
            neighbors,
          });
        }
      }
    }

    // Build smooth Coastal Ring Expressway loop points (CCW & CW right-hand lanes)
    const { cityHalfSize, cornerRadius } = CITY_CONFIG;
    const arcOffset = cityHalfSize - cornerRadius; // 260
    const buildRingWaypoints = (laneRadiusOffset) => {
      const r = cornerRadius + laneRadiusOffset;
      const pts = [];
      const steps = 10;
      const corners = [
        { cx: -arcOffset, cz: -arcOffset, start: Math.PI, end: Math.PI * 1.5 },
        { cx: arcOffset, cz: -arcOffset, start: Math.PI * 1.5, end: Math.PI * 2 },
        { cx: arcOffset, cz: arcOffset, start: 0, end: Math.PI * 0.5 },
        { cx: -arcOffset, cz: arcOffset, start: Math.PI * 0.5, end: Math.PI },
      ];
      for (const c of corners) {
        for (let i = 0; i <= steps; i += 1) {
          const a = c.start + (i / steps) * (c.end - c.start);
          pts.push({
            x: c.cx + Math.cos(a) * r,
            z: c.cz + Math.sin(a) * r,
          });
        }
      }
      return pts;
    };

    // CW around island: right-hand lane is INSIDE (radius - 4.5); CCW: right-hand lane is OUTSIDE (radius + 4.5)
    this.ringLoopOuterCCW = buildRingWaypoints(4.4).reverse(); // Wait: check winding!
    // In XZ (x = cos, z = sin): increasing angle 0 -> PI/2 goes (+r, 0) -> (0, +r) = East -> South = CLOCKWISE!
    // Moving CLOCKWISE: facing forward along +tangent, right-hand side is INSIDE (-4.4)!
    // Moving COUNTER-CLOCKWISE (reverse): right-hand side is OUTSIDE (+4.4)!
    this.ringLoopCW = buildRingWaypoints(-4.4);
    this.ringLoopCCW = buildRingWaypoints(4.4).reverse();
  }

  _spawnTrafficPool() {
    const rand = seededRandom(7731);
    const nodeKeys = Array.from(this.nodes.keys());

    // Pool of 16 traffic cars: 12 city-grid cruisers + 4 expressway ring cruisers
    const totalCount = 16;
    const commuterSpecs = [
      CAR_CATALOG[1], // Aether S-Plaid
      CAR_CATALOG[2], // Titan G-Apex
      CAR_CATALOG[3], // Kuro-Z Coupe
      CAR_CATALOG[4], // Volt-X Trail
      CAR_CATALOG[5], // Sprint RS-4
      CAR_CATALOG[0], // Vortex GT-R (occasional exotic!)
    ];

    for (let i = 0; i < totalCount; i += 1) {
      const baseSpec = commuterSpecs[i % commuterSpecs.length];
      const paintHex = TRAFFIC_PAINTS[i % TRAFFIC_PAINTS.length];
      const spec = {
        ...baseSpec,
        paint: {
          ...baseSpec.paint,
          body: paintHex,
        },
      };

      const visual = createVehicleVisual(spec, { simplified: true });
      this.scene.add(visual.group);

      const { halfWidth: hw, halfHeight: hh, halfLength: hl } = spec.chassisCollider;
      const bodyY = spec.rideHeight + hh;

      const isRingCruiser = i >= 12;
      let agent;

      if (isRingCruiser) {
        const isCW = i % 2 === 0;
        const loop = isCW ? this.ringLoopCW : this.ringLoopCCW;
        const startIdx = Math.floor(((i - 12) / 4) * loop.length) % loop.length;
        const nextIdx = (startIdx + 1) % loop.length;
        const p0 = loop[startIdx];
        const p1 = loop[nextIdx];
        const yaw = Math.atan2(-(p1.x - p0.x), -(p1.z - p0.z));

        const body = this._createKinematicBody({ x: p0.x, y: bodyY, z: p0.z }, yaw, hw, hh, hl);
        agent = {
          mode: 'ring',
          spec,
          visual,
          body,
          bodyY,
          loop,
          wpIndex: nextIdx,
          pos: new THREE.Vector3(p0.x, bodyY, p0.z),
          yaw,
          steerAngle: 0,
          wheelSpin: 0,
          baseSpeed: (66 + rand() * 14) / 3.6,
          currentSpeed: 14,
          braking: false,
          staticWheelLen: spec.suspensionRestLength - spec.staticSag,
          rand,
        };
      } else {
        // City-grid intersection-to-intersection cruiser
        const startKey = nodeKeys[(i * 7 + 3) % nodeKeys.length];
        const startNode = this.nodes.get(startKey);
        const firstEdge = startNode.neighbors[i % startNode.neighbors.length];
        const targetNode = this.nodes.get(firstEdge.key);

        const laneOffset = 3.2;
        const rightX = -firstEdge.dz * laneOffset;
        const rightZ = firstEdge.dx * laneOffset;
        const sx = startNode.x + firstEdge.dx * 14 + rightX;
        const sz = startNode.z + firstEdge.dz * 14 + rightZ;
        const yaw = Math.atan2(-firstEdge.dx, -firstEdge.dz);

        const body = this._createKinematicBody({ x: sx, y: bodyY, z: sz }, yaw, hw, hh, hl);
        agent = {
          mode: 'grid',
          spec,
          visual,
          body,
          bodyY,
          fromNode: startNode,
          toNode: targetNode,
          dirX: firstEdge.dx,
          dirZ: firstEdge.dz,
          laneOffset,
          waypoints: this._buildEdgeWaypoints(startNode, targetNode, firstEdge.dx, firstEdge.dz, laneOffset, true, { x: sx, z: sz }),
          wpIdx: 0,
          pos: new THREE.Vector3(sx, bodyY, sz),
          yaw,
          steerAngle: 0,
          wheelSpin: 0,
          baseSpeed: (38 + rand() * 14) / 3.6,
          currentSpeed: 10,
          braking: false,
          staticWheelLen: spec.suspensionRestLength - spec.staticSag,
          rand,
        };
      }

      this._syncAgentTransform(agent, 0);
      this.agents.push(agent);
    }
  }

  _createKinematicBody(pos, yaw, hw, hh, hl) {
    const q = new THREE.Quaternion().setFromAxisAngle(this._yAxis, yaw);
    const bodyDesc = this.RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = this.RAPIER.ColliderDesc.cuboid(hw, hh + 0.16, hl)
      .setFriction(0.15)
      .setRestitution(0.05);
    this.world.createCollider(colDesc, body);
    this.trafficBodies.add(body.handle);
    return body;
  }

  /**
   * Generates waypoints along an edge from `fromNode` to `toNode`, curving smoothly CCW
   * around the Central Plaza Roundabout whenever entering or exiting `(6, 6)`.
   */
  _buildEdgeWaypoints(fromNode, toNode, dx, dz, laneOffset, skipEntryTurn = false, curPos = null) {
    const pts = [];
    const rx = -dz * laneOffset;
    const rz = dx * laneOffset;

    // Exiting Central Plaza roundabout (6,6): arc CCW around r = 17.5m to outgoing right-hand lane
    if (fromNode.gx === 6 && fromNode.gz === 6) {
      const r = 17.5;
      const px = curPos ? curPos.x : 0;
      const pz = curPos ? curPos.z : 17.5;
      const startAng = Math.atan2(pz, px);
      let endAng = Math.atan2(dz, dx) + 0.19;
      while (endAng > startAng - 0.1) {
        endAng -= Math.PI * 2;
      }
      const arcDelta = startAng - endAng;
      const steps = Math.max(2, Math.ceil(arcDelta / 0.42));
      for (let s = 1; s <= steps; s += 1) {
        const a = startAng - (s / steps) * arcDelta;
        pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
      }
    } else if (!skipEntryTurn) {
      pts.push({
        x: fromNode.x + dx * 12 + rx,
        z: fromNode.z + dz * 12 + rz,
      });
    }

    // Approaching Central Plaza roundabout (6,6): stop at outer roundabout ring entry (r = 22.5m)
    if (toNode.gx === 6 && toNode.gz === 6) {
      pts.push({
        x: toNode.x - dx * 22 + rx,
        z: toNode.z - dz * 22 + rz,
      });
      return pts;
    }

    // Stop 10m before next intersection center so corner turn transitions smoothly
    pts.push({
      x: toNode.x - dx * 10 + rx,
      z: toNode.z - dz * 10 + rz,
    });

    return pts;
  }

  _advanceGridRoute(agent) {
    const current = agent.toNode;
    // Choose next connected neighbor, strongly preferring straight or gentle turns over U-turns
    const choices = current.neighbors.filter(
      (n) => !(n.dx === -agent.dirX && n.dz === -agent.dirZ),
    );
    const pool = choices.length > 0 ? choices : current.neighbors;

    // Weight straight movement higher for realistic boulevard cruising
    let chosen = pool[Math.floor(agent.rand() * pool.length)];
    const straight = pool.find((n) => n.dx === agent.dirX && n.dz === agent.dirZ);
    if (straight && agent.rand() < 0.58) {
      chosen = straight;
    }

    const nextNode = this.nodes.get(chosen.key);
    agent.fromNode = current;
    agent.toNode = nextNode;
    agent.dirX = chosen.dx;
    agent.dirZ = chosen.dz;

    const edgePts = this._buildEdgeWaypoints(
      current,
      nextNode,
      chosen.dx,
      chosen.dz,
      agent.laneOffset,
      false,
      agent.pos,
    );

    if (current.gx === 6 && current.gz === 6) {
      agent.waypoints = edgePts;
    } else {
      const rxNext = -chosen.dz * agent.laneOffset;
      const rzNext = chosen.dx * agent.laneOffset;
      const cornerMid = {
        x: current.x + (agent.pos.x - current.x) * 0.35 + (chosen.dx * 7 + rxNext) * 0.65,
        z: current.z + (agent.pos.z - current.z) * 0.35 + (chosen.dz * 7 + rzNext) * 0.65,
      };
      agent.waypoints = [cornerMid, ...edgePts];
    }
    agent.wpIdx = 0;
  }

  /**
   * Checks forward distance to player and other traffic vehicles + staggered short raycast.
   */
  _computeTargetSpeed(agent, agentIdx, playerPos) {
    const fwdX = -Math.sin(agent.yaw);
    const fwdZ = -Math.cos(agent.yaw);
    let maxAllowedSpeed = agent.baseSpeed;

    // 1. Check distance to player (driving car or on-foot character)
    if (playerPos) {
      const dx = playerPos.x - agent.pos.x;
      const dz = playerPos.z - agent.pos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 26 * 26 && distSq > 0.01) {
        const dist = Math.sqrt(distSq);
        const dot = (dx * fwdX + dz * fwdZ) / dist;
        if (dot > 0.72) {
          if (dist < 10.5) return 0;
          maxAllowedSpeed = Math.min(maxAllowedSpeed, agent.baseSpeed * clamp((dist - 10.5) / 14, 0, 1));
        }
      }
    }

    // 2. Check distance to other AI traffic cars ahead in lane
    for (let j = 0; j < this.agents.length; j += 1) {
      if (j === agentIdx) continue;
      const other = this.agents[j];
      const dx = other.pos.x - agent.pos.x;
      const dz = other.pos.z - agent.pos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 22 * 22 && distSq > 0.01) {
        const dist = Math.sqrt(distSq);
        const dot = (dx * fwdX + dz * fwdZ) / dist;
        if (dot > 0.78) {
          if (dist < 10.0) return 0;
          maxAllowedSpeed = Math.min(maxAllowedSpeed, agent.baseSpeed * clamp((dist - 10.0) / 11, 0, 1));
        }
      }
    }

    // 3. Staggered forward Rapier raycast (every 4th step per car) to stop before parked vehicles/obstacles
    if ((this.frameCounter + agentIdx) % 4 === 0) {
      const halfLen = agent.spec.dimensions.length * 0.5;
      this._rayOrigin.set(
        agent.pos.x + fwdX * (halfLen + 0.45),
        agent.pos.y + 0.25,
        agent.pos.z + fwdZ * (halfLen + 0.45),
      );
      this._rayDir.set(fwdX, 0, fwdZ);
      const hit = this.physics.castRay(this._rayOrigin, this._rayDir, 13.5, agent.body, true);
      if (hit && hit.toi < 9.5) {
        const hitBody = hit.collider?.parent?.();
        // Slow/stop if hitting player's car or another vehicle
        if (!hitBody || !hitBody.isFixed()) {
          maxAllowedSpeed = Math.min(maxAllowedSpeed, agent.baseSpeed * clamp((hit.toi - 4.0) / 5.5, 0, 1));
        }
      }
    }

    return maxAllowedSpeed;
  }

  /**
   * Advances all AI traffic kinematic bodies in sync with fixed physics steps.
   */
  updateFixed(dt, playerPos) {
    this.frameCounter += 1;

    for (let i = 0; i < this.agents.length; i += 1) {
      const a = this.agents[i];
      const targetPos = a.mode === 'ring' ? a.loop[a.wpIndex] : a.waypoints[a.wpIdx];

      const dx = targetPos.x - a.pos.x;
      const dz = targetPos.z - a.pos.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 4.5) {
        if (a.mode === 'ring') {
          a.wpIndex = (a.wpIndex + 1) % a.loop.length;
        } else {
          a.wpIdx += 1;
          if (a.wpIdx >= a.waypoints.length) {
            this._advanceGridRoute(a);
          }
        }
      }

      const nextTarget = a.mode === 'ring' ? a.loop[a.wpIndex] : a.waypoints[a.wpIdx];
      const tx = nextTarget.x - a.pos.x;
      const tz = nextTarget.z - a.pos.z;
      const desiredYaw = Math.hypot(tx, tz) > 0.1 ? Math.atan2(-tx, -tz) : a.yaw;

      const prevYaw = a.yaw;
      a.yaw = lerpAngle(a.yaw, desiredYaw, clamp(dt * 4.5, 0, 1));
      let yawDelta = a.yaw - prevYaw;
      while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
      while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      a.steerAngle = clamp(yawDelta * 6.5, -0.42, 0.42);

      const targetSpeed = this._computeTargetSpeed(a, i, playerPos);
      const accel = targetSpeed < a.currentSpeed ? 14.0 : 5.5;
      a.braking = targetSpeed < a.currentSpeed - 0.8 || targetSpeed < 0.5;
      a.currentSpeed += (targetSpeed - a.currentSpeed) * clamp(accel * dt, 0, 1);

      const fwdX = -Math.sin(a.yaw);
      const fwdZ = -Math.cos(a.yaw);
      a.pos.x += fwdX * a.currentSpeed * dt;
      a.pos.z += fwdZ * a.currentSpeed * dt;
      a.wheelSpin -= (a.currentSpeed * dt) / Math.max(0.15, a.spec.wheelRadius);

      this._quatScratch.setFromAxisAngle(this._yAxis, a.yaw);
      a.body.setNextKinematicTranslation({ x: a.pos.x, y: a.pos.y, z: a.pos.z });
      a.body.setNextKinematicRotation({
        x: this._quatScratch.x,
        y: this._quatScratch.y,
        z: this._quatScratch.z,
        w: this._quatScratch.w,
      });
    }
  }

  _syncAgentTransform(agent, dt) {
    const t = agent.body.translation();
    const r = agent.body.rotation();
    agent.visual.group.position.set(t.x, t.y, t.z);
    agent.visual.group.quaternion.set(r.x, r.y, r.z, r.w);

    const mounts = [
      [-agent.spec.trackHalfWidth, agent.spec.frontAxleZ],
      [agent.spec.trackHalfWidth, agent.spec.frontAxleZ],
      [-agent.spec.trackHalfWidth, agent.spec.rearAxleZ],
      [agent.spec.trackHalfWidth, agent.spec.rearAxleZ],
    ];
    const hubLocalY =
      agent.spec.wheelRadius - (agent.spec.rideHeight + agent.spec.chassisCollider.halfHeight);

    for (let w = 0; w < 4; w += 1) {
      const wheel = agent.visual.wheels[w];
      wheel.steerPivot.position.set(mounts[w][0], hubLocalY, mounts[w][1]);
      wheel.steerPivot.rotation.y = w < 2 ? agent.steerAngle : 0;
      wheel.spinGroup.rotation.x = agent.wheelSpin;
    }

    agent.visual.setLightState({
      headlightsOn: this.nightLightsOn,
      braking: agent.braking,
      reversing: false,
    });
    void dt;
  }

  /**
   * Syncs Three.js meshes and night lighting state for all traffic vehicles.
   */
  syncVisuals(isNight) {
    this.nightLightsOn = Boolean(isNight);
    for (let i = 0; i < this.agents.length; i += 1) {
      this._syncAgentTransform(this.agents[i], 0);
    }
  }

  /**
   * Returns lightweight world coordinates for Minimap traffic blips.
   */
  getTrafficBlips() {
    return this.agents.map((a) => ({ x: a.pos.x, z: a.pos.z }));
  }
}
