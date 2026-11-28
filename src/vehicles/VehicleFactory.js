import * as THREE from 'three';

/**
 * Shared procedural geometry cache and sculpted multi-part vehicle builder
 * implementing all 6 distinct modern archetypes from CarCatalog.js.
 */

const SHARED_GEO_CACHE = new Map();

function getCachedGeo(key, factory) {
  if (!SHARED_GEO_CACHE.has(key)) {
    SHARED_GEO_CACHE.set(key, factory());
  }
  return SHARED_GEO_CACHE.get(key);
}

/**
 * Extrudes a 2D side-profile Shape (x_s = forward toward -Z, y_s = vertical)
 * symmetrically along the vehicle X axis centered at x = 0.
 */
function createSideExtrude(points, width, bevel = 0.04) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const innerDepth = Math.max(0.02, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 8,
  });

  geo.translate(0, 0, -innerDepth * 0.5);
  geo.rotateY(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates side-extrusion points for a fender skirt with an open trapezoidal/curved wheel arch
 * centered at axleX_s (where axleX_s = -axleZ).
 */
function createWheelArchCutout(axleXs, floorY, sillY, archApexY, halfSpan = 0.42) {
  const midY = (sillY + archApexY) * 0.56;
  const shoulderY = archApexY - 0.045;
  return [
    [axleXs - halfSpan, sillY],
    [axleXs - halfSpan * 0.85, midY],
    [axleXs - halfSpan * 0.48, shoulderY],
    [axleXs, archApexY],
    [axleXs + halfSpan * 0.48, shoulderY],
    [axleXs + halfSpan * 0.85, midY],
    [axleXs + halfSpan, sillY],
  ];
}

function addPart(parent, geo, mat, [x, y, z] = [0, 0, 0], [rx, ry, rz] = [0, 0, 0], castShadow = true) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) {
    mesh.rotation.set(rx, ry, rz);
  }
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addStrut(parent, start, end, thicknessX, thicknessY, material) {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thicknessX, thicknessY, len), material);
  mesh.position.copy(mid);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addWheelWellLiners(bodyGroup, spec, materials, height = 0.48) {
  const floorY = -spec.chassisCollider.halfHeight;
  const wellBackGeo = new THREE.BoxGeometry(0.14, height, spec.wheelRadius * 2.3);
  const xIn = spec.trackHalfWidth - spec.wheelWidth * 0.68;
  const yCenter = floorY + height * 0.62;
  addPart(bodyGroup, wellBackGeo, materials.darkTrim, [-xIn, yCenter, spec.frontAxleZ], [0, 0, 0], false);
  addPart(bodyGroup, wellBackGeo, materials.darkTrim, [xIn, yCenter, spec.frontAxleZ], [0, 0, 0], false);
  addPart(bodyGroup, wellBackGeo, materials.darkTrim, [-xIn, yCenter, spec.rearAxleZ], [0, 0, 0], false);
  addPart(bodyGroup, wellBackGeo, materials.darkTrim, [xIn, yCenter, spec.rearAxleZ], [0, 0, 0], false);
}

/**
 * Builds a single wheel assembly: steerPivot -> spinGroup (tire + rotor + rim + spokes) + caliper.
 * Adapts spoke styling by vehicle archetype (sport twin-5, EV turbine, rugged 6-lug, rally 10-spoke).
 */
function createWheelAssembly(spec, index, materials, simplified = false) {
  const isFront = index < 2;
  const isLeft = index % 2 === 0;
  const radius = spec.wheelRadius;
  const width = spec.wheelWidth;
  const isOffroad = spec.id === 'volt-x-trail' || spec.id === 'titan-g-apex';

  const steerPivot = new THREE.Group();
  steerPivot.name = `wheel-pivot-${index}`;

  const spinGroup = new THREE.Group();
  spinGroup.name = `wheel-spin-${index}`;
  steerPivot.add(spinGroup);

  // Sculpted tire profile via LatheGeometry
  const tireKey = `tire-${radius.toFixed(3)}-${width.toFixed(3)}-${isOffroad ? 'at' : 'perf'}`;
  const tireGeo = getCachedGeo(tireKey, () => {
    const hw = width * 0.5;
    const innerR = isOffroad ? radius * 0.56 : radius * 0.68;
    const shoulderR = isOffroad ? radius * 0.94 : radius * 0.965;
    const profile = [
      new THREE.Vector2(innerR, -hw * 0.88),
      new THREE.Vector2(shoulderR, -hw * 0.96),
      new THREE.Vector2(radius, -hw * 0.72),
      new THREE.Vector2(radius, hw * 0.72),
      new THREE.Vector2(shoulderR, hw * 0.96),
      new THREE.Vector2(innerR, hw * 0.88),
      new THREE.Vector2(innerR, -hw * 0.88),
    ];
    const g = new THREE.LatheGeometry(profile, simplified ? 16 : 28);
    g.rotateZ(Math.PI * 0.5);
    g.computeVertexNormals();
    return g;
  });

  const tireMesh = new THREE.Mesh(tireGeo, materials.tire);
  tireMesh.castShadow = !simplified;
  tireMesh.receiveShadow = true;
  spinGroup.add(tireMesh);

  // Chunky off-road tread lugs for Volt-X Trail
  if (!simplified && spec.id === 'volt-x-trail') {
    const lugGeo = getCachedGeo(`lug-${radius.toFixed(3)}`, () => {
      return new THREE.BoxGeometry(width * 0.84, 0.032, 0.075);
    });
    const lugCount = 16;
    for (let l = 0; l < lugCount; l += 1) {
      const a = (l / lugCount) * Math.PI * 2;
      const lug = new THREE.Mesh(lugGeo, materials.tire);
      lug.position.set(0, Math.cos(a) * (radius - 0.005), Math.sin(a) * (radius - 0.005));
      lug.rotation.x = -a;
      spinGroup.add(lug);
    }
  }

  const rimScale = isOffroad ? 0.58 : 0.69;
  const rimBarrelGeo = getCachedGeo(`rim-barrel-${radius.toFixed(3)}-${width.toFixed(3)}-${rimScale}`, () => {
    const g = new THREE.CylinderGeometry(radius * rimScale, radius * rimScale, width * 0.82, simplified ? 14 : 24, 1, true);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  spinGroup.add(new THREE.Mesh(rimBarrelGeo, materials.wheel));

  const drumGeo = getCachedGeo(`wheel-drum-${radius.toFixed(3)}-${width.toFixed(3)}-${rimScale}`, () => {
    const g = new THREE.CylinderGeometry(radius * (rimScale - 0.05), radius * (rimScale - 0.05), width * 0.68, simplified ? 12 : 20);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  spinGroup.add(new THREE.Mesh(drumGeo, materials.darkTrim));

  if (!simplified) {
    const rotorOffsetX = isLeft ? -width * 0.14 : width * 0.14;
    const rotorGeo = getCachedGeo(`rotor-${radius.toFixed(3)}`, () => {
      const g = new THREE.CylinderGeometry(radius * 0.48, radius * 0.48, 0.028, 20);
      g.rotateZ(Math.PI * 0.5);
      return g;
    });
    const rotor = new THREE.Mesh(rotorGeo, materials.rotor);
    rotor.position.x = rotorOffsetX;
    spinGroup.add(rotor);

    const caliperGeo = getCachedGeo(`caliper-${radius.toFixed(3)}`, () => {
      return new THREE.BoxGeometry(0.065, radius * 0.32, radius * 0.22);
    });
    const caliper = new THREE.Mesh(caliperGeo, materials.caliper);
    caliper.position.set(
      isLeft ? -width * 0.18 : width * 0.18,
      radius * 0.18,
      isFront ? radius * 0.24 : -radius * 0.24,
    );
    steerPivot.add(caliper);
  }

  // Outboard alloy wheel face & spokes
  const faceX = isLeft ? -width * 0.37 : width * 0.37;
  const hubGeo = getCachedGeo(`hub-${radius.toFixed(3)}`, () => {
    const g = new THREE.CylinderGeometry(radius * 0.15, radius * 0.17, 0.06, 14);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const hub = new THREE.Mesh(hubGeo, materials.wheel);
  hub.position.x = faceX;
  spinGroup.add(hub);

  const capGeo = getCachedGeo(`cap-${radius.toFixed(3)}`, () => {
    const g = new THREE.CylinderGeometry(radius * 0.07, radius * 0.07, 0.072, 12);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const centerCap = new THREE.Mesh(capGeo, materials.accent);
  centerCap.position.x = faceX;
  spinGroup.add(centerCap);

  if (!simplified) {
    if (spec.isEV) {
      // Aero turbine directional blades
      const bladeGeo = getCachedGeo(`ev-blade-${radius.toFixed(3)}`, () => {
        return new THREE.BoxGeometry(0.032, radius * 0.52, 0.075);
      });
      const count = 6;
      for (let s = 0; s < count; s += 1) {
        const a = (s / count) * Math.PI * 2;
        const spoke = new THREE.Mesh(bladeGeo, materials.wheel);
        const rMid = radius * (rimScale * 0.56);
        spoke.position.set(faceX, Math.cos(a) * rMid, Math.sin(a) * rMid);
        spoke.rotation.x = a + 0.25;
        spinGroup.add(spoke);
      }
    } else if (isOffroad) {
      // Rugged 6-spoke heavy duty alloy
      const spokeGeo = getCachedGeo(`off-spoke-${radius.toFixed(3)}`, () => {
        return new THREE.BoxGeometry(0.042, radius * 0.44, 0.068);
      });
      const count = 6;
      for (let s = 0; s < count; s += 1) {
        const a = (s / count) * Math.PI * 2;
        const spoke = new THREE.Mesh(spokeGeo, materials.wheel);
        const rMid = radius * 0.34;
        spoke.position.set(faceX, Math.cos(a) * rMid, Math.sin(a) * rMid);
        spoke.rotation.x = a;
        spinGroup.add(spoke);
      }
    } else if (spec.id === 'sprint-rs4') {
      // Rally 10-spoke crisp mesh
      const spokeGeo = getCachedGeo(`rally-spoke-${radius.toFixed(3)}`, () => {
        return new THREE.BoxGeometry(0.03, radius * 0.54, 0.028);
      });
      for (let s = 0; s < 10; s += 1) {
        const a = (s / 10) * Math.PI * 2;
        const spoke = new THREE.Mesh(spokeGeo, materials.wheel);
        const rMid = radius * 0.39;
        spoke.position.set(faceX, Math.cos(a) * rMid, Math.sin(a) * rMid);
        spoke.rotation.x = a;
        spinGroup.add(spoke);
      }
    } else {
      // 5-twin-spoke forged sports wheel (Vortex GT-R & Kuro-Z Coupe)
      const spokeGeo = getCachedGeo(`spoke-${radius.toFixed(3)}`, () => {
        return new THREE.BoxGeometry(0.032, radius * 0.56, 0.032);
      });
      for (let s = 0; s < 5; s += 1) {
        const baseAngle = (s / 5) * Math.PI * 2;
        for (const pairOffset of [-0.11, 0.11]) {
          const a = baseAngle + pairOffset;
          const spoke = new THREE.Mesh(spokeGeo, materials.wheel);
          const rMid = radius * 0.39;
          spoke.position.set(faceX, Math.cos(a) * rMid, Math.sin(a) * rMid);
          spoke.rotation.x = a + pairOffset * 0.85;
          spinGroup.add(spoke);
        }
      }
    }
  }

  return { steerPivot, spinGroup, isFront, isLeft, radius };
}

function createBaseMaterials(spec) {
  const { paint } = spec;
  return {
    body: new THREE.MeshPhysicalMaterial({
      color: paint.body,
      metalness: paint.metalness,
      roughness: paint.roughness,
      clearcoat: paint.clearcoat,
      clearcoatRoughness: 0.08,
    }),
    carbon: new THREE.MeshStandardMaterial({
      color: paint.secondary,
      metalness: 0.35,
      roughness: 0.42,
    }),
    darkTrim: new THREE.MeshStandardMaterial({
      color: 0x101318,
      metalness: 0.25,
      roughness: 0.72,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x0b131e,
      metalness: 0.15,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.9,
    }),
    wheel: new THREE.MeshStandardMaterial({
      color: paint.wheel,
      metalness: 0.82,
      roughness: 0.24,
    }),
    tire: new THREE.MeshStandardMaterial({
      color: 0x181a1f,
      metalness: 0.05,
      roughness: 0.88,
    }),
    rotor: new THREE.MeshStandardMaterial({
      color: 0x8d95a3,
      metalness: 0.85,
      roughness: 0.35,
    }),
    caliper: new THREE.MeshStandardMaterial({
      color: paint.caliper,
      metalness: 0.45,
      roughness: 0.32,
    }),
    accent: new THREE.MeshStandardMaterial({
      color: paint.accent,
      metalness: 0.55,
      roughness: 0.25,
    }),
    exhaust: new THREE.MeshStandardMaterial({
      color: 0xaab4c2,
      metalness: 0.92,
      roughness: 0.2,
    }),
    headlightEmissive: new THREE.MeshStandardMaterial({
      color: 0xe8f6ff,
      emissive: 0xdbeafe,
      emissiveIntensity: 1.4,
      roughness: 0.15,
    }),
    brakeEmissive: new THREE.MeshStandardMaterial({
      color: 0x8f0d1f,
      emissive: 0xff1e42,
      emissiveIntensity: 0.85,
      roughness: 0.22,
    }),
    reverseEmissive: new THREE.MeshStandardMaterial({
      color: 0x9aa4b2,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    }),
  };
}

/**
 * 1. Vortex GT-R — Modern Mid-Engine Supercar
 */
function buildVortexGTR(bodyGroup, spec, materials) {
  const floorY = -spec.chassisCollider.halfHeight;

  const monoProfile = [
    [2.24, floorY + 0.14],
    [2.12, floorY + 0.3],
    [1.34, floorY + 0.46],
    [0.64, floorY + 0.54],
    [-0.95, floorY + 0.58],
    [-1.72, floorY + 0.62],
    [-2.2, floorY + 0.52],
    [-2.24, floorY + 0.12],
    [-1.92, floorY + 0.02],
    [1.92, floorY + 0.02],
    [2.2, floorY + 0.07],
  ];
  addPart(bodyGroup, createSideExtrude(monoProfile, 1.38, 0.045), materials.body);

  const canopyProfile = [
    [0.68, floorY + 0.52],
    [0.06, floorY + 0.99],
    [-0.56, floorY + 1.0],
    [-1.44, floorY + 0.65],
    [-1.18, floorY + 0.55],
    [0.44, floorY + 0.48],
  ];
  addPart(bodyGroup, createSideExtrude(canopyProfile, 1.24, 0.028), materials.glass);

  addPart(bodyGroup, new THREE.BoxGeometry(1.06, 0.04, 0.72), materials.body, [0, floorY + 1.01, 0.25]);
  for (const side of [-1, 1]) {
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.57, floorY + 0.54, -0.64),
      new THREE.Vector3(side * 0.52, floorY + 0.99, -0.05),
      0.055,
      0.045,
      materials.body,
    );
  }

  const frontHaunchProfile = [
    [2.2, floorY + 0.14],
    [2.05, floorY + 0.36],
    [1.64, floorY + 0.62],
    [1.32, floorY + 0.68],
    [0.72, floorY + 0.54],
    [0.72, floorY + 0.06],
    ...createWheelArchCutout(-spec.frontAxleZ, floorY, floorY + 0.06, floorY + 0.59, 0.45),
    [2.16, floorY + 0.08],
  ];
  const frontHaunchGeo = createSideExtrude(frontHaunchProfile, 0.36, 0.025);
  addPart(bodyGroup, frontHaunchGeo, materials.body, [-0.82, 0, 0]);
  addPart(bodyGroup, frontHaunchGeo, materials.body, [0.82, 0, 0]);

  const rearHaunchProfile = [
    [-0.55, floorY + 0.06],
    [-0.55, floorY + 0.55],
    [-1.08, floorY + 0.7],
    [-1.58, floorY + 0.69],
    [-2.18, floorY + 0.55],
    [-2.22, floorY + 0.12],
    ...createWheelArchCutout(-spec.rearAxleZ, floorY, floorY + 0.08, floorY + 0.6, 0.45),
  ];
  const rearHaunchGeo = createSideExtrude(rearHaunchProfile, 0.38, 0.025);
  addPart(bodyGroup, rearHaunchGeo, materials.body, [-0.81, 0, 0]);
  addPart(bodyGroup, rearHaunchGeo, materials.body, [0.81, 0, 0]);

  addWheelWellLiners(bodyGroup, spec, materials, 0.44);

  const doorGeo = new THREE.BoxGeometry(0.2, 0.44, 1.32);
  addPart(bodyGroup, doorGeo, materials.body, [-0.86, floorY + 0.3, -0.02]);
  addPart(bodyGroup, doorGeo, materials.body, [0.86, floorY + 0.3, -0.02]);

  const intakePocketGeo = new THREE.BoxGeometry(0.1, 0.28, 0.52);
  addPart(bodyGroup, intakePocketGeo, materials.darkTrim, [-0.98, floorY + 0.36, 0.62]);
  addPart(bodyGroup, intakePocketGeo, materials.darkTrim, [0.98, floorY + 0.36, 0.62]);
  const intakeBladeGeo = new THREE.BoxGeometry(0.05, 0.31, 0.14);
  addPart(bodyGroup, intakeBladeGeo, materials.carbon, [-1.01, floorY + 0.36, 0.46], [0, 0.22, 0]);
  addPart(bodyGroup, intakeBladeGeo, materials.carbon, [1.01, floorY + 0.36, 0.46], [0, -0.22, 0]);

  const mirrorStemGeo = new THREE.BoxGeometry(0.18, 0.035, 0.05);
  const mirrorCapGeo = new THREE.BoxGeometry(0.16, 0.07, 0.12);
  addPart(bodyGroup, mirrorStemGeo, materials.carbon, [-0.86, floorY + 0.56, -0.45], [0, 0, -0.22]);
  addPart(bodyGroup, mirrorStemGeo, materials.carbon, [0.86, floorY + 0.56, -0.45], [0, 0, 0.22]);
  addPart(bodyGroup, mirrorCapGeo, materials.body, [-0.94, floorY + 0.6, -0.43]);
  addPart(bodyGroup, mirrorCapGeo, materials.body, [0.94, floorY + 0.6, -0.43]);

  addPart(bodyGroup, new THREE.BoxGeometry(2.04, 0.04, 0.52), materials.carbon, [0, floorY + 0.02, -2.08]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.035, 0.13, 0.48), materials.carbon, [-1.01, floorY + 0.07, -2.06]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.035, 0.13, 0.48), materials.carbon, [1.01, floorY + 0.07, -2.06]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.32, 0.14, 0.16), materials.darkTrim, [0, floorY + 0.11, -2.2]);

  const skirtGeo = new THREE.BoxGeometry(0.16, 0.045, 1.92);
  addPart(bodyGroup, skirtGeo, materials.carbon, [-0.96, floorY + 0.02, -0.02]);
  addPart(bodyGroup, skirtGeo, materials.carbon, [0.96, floorY + 0.02, -0.02]);

  const louverGeo = new THREE.BoxGeometry(0.92, 0.03, 0.12);
  for (let i = 0; i < 4; i += 1) {
    addPart(bodyGroup, louverGeo, materials.carbon, [0, floorY + 0.72 - i * 0.055, 0.92 + i * 0.2], [0.24, 0, 0]);
  }

  addPart(bodyGroup, new THREE.BoxGeometry(1.88, 0.16, 0.24), materials.carbon, [0, floorY + 0.08, 2.18]);
  const finGeo = new THREE.BoxGeometry(0.035, 0.18, 0.28);
  for (const fx of [-0.64, -0.32, 0, 0.32, 0.64]) {
    addPart(bodyGroup, finGeo, materials.carbon, [fx, floorY + 0.07, 2.18]);
  }
  const exhaustGeo = new THREE.CylinderGeometry(0.048, 0.052, 0.16, 14);
  exhaustGeo.rotateX(Math.PI * 0.5);
  for (const ex of [-0.52, -0.4, 0.4, 0.52]) {
    addPart(bodyGroup, exhaustGeo, materials.exhaust, [ex, floorY + 0.16, 2.24]);
  }

  const wingUprightGeo = new THREE.BoxGeometry(0.045, 0.36, 0.26);
  addPart(bodyGroup, wingUprightGeo, materials.carbon, [-0.46, floorY + 0.72, 1.94], [-0.18, 0, 0]);
  addPart(bodyGroup, wingUprightGeo, materials.carbon, [0.46, floorY + 0.72, 1.94], [-0.18, 0, 0]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.94, 0.045, 0.34), materials.carbon, [0, floorY + 0.9, 2.04], [-0.1, 0, 0]);
  const endplateGeo = new THREE.BoxGeometry(0.035, 0.2, 0.42);
  addPart(bodyGroup, endplateGeo, materials.body, [-0.97, floorY + 0.9, 2.04], [-0.08, 0, 0]);
  addPart(bodyGroup, endplateGeo, materials.body, [0.97, floorY + 0.9, 2.04], [-0.08, 0, 0]);

  const drlGeo = new THREE.BoxGeometry(0.32, 0.04, 0.24);
  addPart(bodyGroup, drlGeo, materials.headlightEmissive, [-0.76, floorY + 0.32, -2.14], [0.22, -0.18, 0], false);
  addPart(bodyGroup, drlGeo, materials.headlightEmissive, [0.76, floorY + 0.32, -2.14], [0.22, 0.18, 0], false);
  const innerLedGeo = new THREE.BoxGeometry(0.14, 0.055, 0.14);
  addPart(bodyGroup, innerLedGeo, materials.headlightEmissive, [-0.66, floorY + 0.28, -2.2], [0.18, 0, 0], false);
  addPart(bodyGroup, innerLedGeo, materials.headlightEmissive, [0.66, floorY + 0.28, -2.2], [0.18, 0, 0], false);

  addPart(bodyGroup, new THREE.BoxGeometry(1.82, 0.04, 0.06), materials.brakeEmissive, [0, floorY + 0.42, 2.29], [0, 0, 0], false);
  const tailPodGeo = new THREE.BoxGeometry(0.38, 0.09, 0.07);
  addPart(bodyGroup, tailPodGeo, materials.brakeEmissive, [-0.75, floorY + 0.42, 2.28], [0, 0, 0], false);
  addPart(bodyGroup, tailPodGeo, materials.brakeEmissive, [0.75, floorY + 0.42, 2.28], [0, 0, 0], false);
  const reverseGeo = new THREE.BoxGeometry(0.2, 0.04, 0.06);
  addPart(bodyGroup, reverseGeo, materials.reverseEmissive, [-0.46, floorY + 0.35, 2.29], [0, 0, 0], false);
  addPart(bodyGroup, reverseGeo, materials.reverseEmissive, [0.46, floorY + 0.35, 2.29], [0, 0, 0], false);
}

/**
 * 2. Aether S-Plaid — Sleek Electric Fastback Sedan
 */
function buildAetherSPlaid(bodyGroup, spec, materials) {
  const floorY = -spec.chassisCollider.halfHeight; // -0.26

  // Smooth full-length streamlined sedan fuselage
  const coreProfile = [
    [2.46, floorY + 0.18],
    [2.32, floorY + 0.42],
    [1.65, floorY + 0.6],
    [0.85, floorY + 0.68],
    [-1.1, floorY + 0.72],
    [-2.15, floorY + 0.66],
    [-2.44, floorY + 0.56],
    [-2.46, floorY + 0.16],
    [-2.12, floorY + 0.04],
    [2.15, floorY + 0.04],
    [2.44, floorY + 0.12],
  ];
  addPart(bodyGroup, createSideExtrude(coreProfile, 1.48, 0.06), materials.body);

  // Full panoramic glass fastback roof
  const canopyProfile = [
    [0.86, floorY + 0.66],
    [0.12, floorY + 1.21],
    [-0.72, floorY + 1.2],
    [-1.82, floorY + 0.74],
    [-1.4, floorY + 0.66],
    [0.64, floorY + 0.6],
  ];
  addPart(bodyGroup, createSideExtrude(canopyProfile, 1.38, 0.035), materials.glass);

  // Sleek gloss-black roof arch rails framing panoramic glass
  for (const side of [-1, 1]) {
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.64, floorY + 0.67, -0.85),
      new THREE.Vector3(side * 0.58, floorY + 1.19, -0.14),
      0.055,
      0.05,
      materials.body,
    );
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.58, floorY + 1.19, -0.14),
      new THREE.Vector3(side * 0.58, floorY + 1.18, 0.72),
      0.065,
      0.045,
      materials.body,
    );
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.58, floorY + 1.18, 0.72),
      new THREE.Vector3(side * 0.64, floorY + 0.7, 1.82),
      0.065,
      0.05,
      materials.body,
    );
  }

  // Sculpted side fenders with clean EV wheel-arch cutouts
  const sideFenderProfile = [
    [2.42, floorY + 0.18],
    [2.22, floorY + 0.44],
    [1.48, floorY + 0.65],
    [0.82, floorY + 0.67],
    [-1.08, floorY + 0.7],
    [-2.08, floorY + 0.66],
    [-2.4, floorY + 0.52],
    [-2.4, floorY + 0.14],
    ...createWheelArchCutout(-spec.rearAxleZ, floorY, floorY + 0.06, floorY + 0.61, 0.46),
    [-0.95, floorY + 0.04],
    [0.95, floorY + 0.04],
    ...createWheelArchCutout(-spec.frontAxleZ, floorY, floorY + 0.06, floorY + 0.61, 0.46),
    [2.1, floorY + 0.08],
  ];
  const fenderGeo = createSideExtrude(sideFenderProfile, 0.34, 0.03);
  addPart(bodyGroup, fenderGeo, materials.body, [-0.81, 0, 0]);
  addPart(bodyGroup, fenderGeo, materials.body, [0.81, 0, 0]);

  addWheelWellLiners(bodyGroup, spec, materials, 0.46);

  // Subtle aero lip & lower dark skirts
  addPart(bodyGroup, new THREE.BoxGeometry(1.94, 0.045, 0.36), materials.carbon, [0, floorY + 0.04, -2.36]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.62, 0.05, 0.18), materials.carbon, [0, floorY + 0.69, 2.38], [-0.14, 0, 0]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.78, 0.14, 0.2), materials.carbon, [0, floorY + 0.09, 2.4]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.06, 2.02), materials.carbon, [-0.94, floorY + 0.03, 0]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.06, 2.02), materials.carbon, [0.94, floorY + 0.03, 0]);

  // Mirrors
  const mGeo = new THREE.BoxGeometry(0.16, 0.07, 0.12);
  addPart(bodyGroup, mGeo, materials.carbon, [-0.94, floorY + 0.68, -0.58]);
  addPart(bodyGroup, mGeo, materials.carbon, [0.94, floorY + 0.68, -0.58]);

  // Signature full-width front EV DRL lightbar + projector eyes
  addPart(bodyGroup, new THREE.BoxGeometry(1.78, 0.045, 0.08), materials.headlightEmissive, [0, floorY + 0.38, -2.44], [0, 0, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(0.28, 0.065, 0.12), materials.headlightEmissive, [-0.72, floorY + 0.38, -2.41], [0, -0.14, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(0.28, 0.065, 0.12), materials.headlightEmissive, [0.72, floorY + 0.38, -2.41], [0, 0.14, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(1.36, 0.1, 0.1), materials.darkTrim, [0, floorY + 0.16, -2.46]);

  // Seamless full-width rear LED lightbar
  addPart(bodyGroup, new THREE.BoxGeometry(1.86, 0.055, 0.07), materials.brakeEmissive, [0, floorY + 0.5, 2.47], [0, 0, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(0.24, 0.038, 0.07), materials.reverseEmissive, [-0.52, floorY + 0.43, 2.47], [0, 0, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(0.24, 0.038, 0.07), materials.reverseEmissive, [0.52, floorY + 0.43, 2.47], [0, 0, 0], false);
}

/**
 * 3. Titan G-Apex — Boxy Performance Luxury SUV
 */
function buildTitanGApex(bodyGroup, spec, materials) {
  const floorY = -spec.chassisCollider.halfHeight; // -0.30

  // Tall boxy upright SUV body
  const suvProfile = [
    [2.32, floorY + 0.2],
    [2.28, floorY + 0.8],
    [1.12, floorY + 0.88],
    [0.72, floorY + 1.62],
    [-2.18, floorY + 1.62],
    [-2.28, floorY + 0.22],
    [-2.02, floorY + 0.06],
    [2.05, floorY + 0.06],
  ];
  addPart(bodyGroup, createSideExtrude(suvProfile, 1.76, 0.045), materials.body);

  // Dark upper window greenhouse wrap
  const windowBand = new THREE.BoxGeometry(1.78, 0.56, 2.86);
  addPart(bodyGroup, windowBand, materials.glass, [0, floorY + 1.24, 0.62]);
  // Sloped windshield glass insert
  addPart(bodyGroup, new THREE.BoxGeometry(1.62, 0.64, 0.14), materials.glass, [0, floorY + 1.22, -0.9], [-0.42, 0, 0]);

  // Squared heavy black off-road wheel arch flares (clearing 0.44m tires!)
  const archTopY = floorY + 0.72;
  const flareTopGeo = new THREE.BoxGeometry(0.24, 0.12, 0.74);
  const flareLegGeo = new THREE.BoxGeometry(0.22, 0.54, 0.16);
  for (const side of [-1, 1]) {
    for (const az of [spec.frontAxleZ, spec.rearAxleZ]) {
      addPart(bodyGroup, flareTopGeo, materials.carbon, [side * 0.94, archTopY, az]);
      addPart(bodyGroup, flareLegGeo, materials.carbon, [side * 0.94, floorY + 0.43, az - 0.44], [0.22, 0, 0]);
      addPart(bodyGroup, flareLegGeo, materials.carbon, [side * 0.94, floorY + 0.43, az + 0.44], [-0.22, 0, 0]);
    }
    // Side running board step rails
    addPart(bodyGroup, new THREE.BoxGeometry(0.24, 0.08, 1.84), materials.carbon, [side * 0.95, floorY + 0.08, 0]);
    // Protective side rub strip
    addPart(bodyGroup, new THREE.BoxGeometry(0.06, 0.07, 4.35), materials.carbon, [side * 0.9, floorY + 0.62, 0.02]);
    // Upright chunky mirrors
    addPart(bodyGroup, new THREE.BoxGeometry(0.16, 0.16, 0.14), materials.carbon, [side * 1.0, floorY + 1.0, -0.78]);
    // Roof rails
    addPart(bodyGroup, new THREE.BoxGeometry(0.08, 0.09, 2.55), materials.carbon, [side * 0.74, floorY + 1.68, 0.66]);
  }
  for (const rz of [-0.2, 0.65, 1.5]) {
    addPart(bodyGroup, new THREE.BoxGeometry(1.44, 0.045, 0.08), materials.carbon, [0, floorY + 1.71, rz]);
  }

  addWheelWellLiners(bodyGroup, spec, materials, 0.62);

  // Beefy front off-road bumper + skid plate + slatted grille
  addPart(bodyGroup, new THREE.BoxGeometry(2.04, 0.26, 0.22), materials.carbon, [0, floorY + 0.2, -2.32]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.22, 0.18, 0.12), materials.exhaust, [0, floorY + 0.1, -2.35], [-0.3, 0, 0]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.04, 0.42, 0.08), materials.darkTrim, [0, floorY + 0.56, -2.33]);
  for (let g = -1; g <= 1; g += 1) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.96, 0.04, 0.1), materials.exhaust, [0, floorY + 0.56 + g * 0.11, -2.34]);
  }

  // Signature twin round Halo LED headlights + hood corner amber indicators
  const haloGeo = new THREE.TorusGeometry(0.125, 0.026, 10, 22);
  for (const side of [-1, 1]) {
    addPart(bodyGroup, haloGeo, materials.headlightEmissive, [side * 0.7, floorY + 0.58, -2.35], [0, 0, 0], false);
    addPart(bodyGroup, new THREE.CylinderGeometry(0.09, 0.09, 0.05, 14), materials.darkTrim, [side * 0.7, floorY + 0.58, -2.33], [Math.PI * 0.5, 0, 0], false);
    addPart(bodyGroup, new THREE.BoxGeometry(0.08, 0.07, 0.14), materials.accent, [side * 0.78, floorY + 0.87, -2.02], [0, 0, 0], false);
  }

  // Rear-mounted spare tire box + rear bumper + vertical LED taillights
  const spareHousing = new THREE.CylinderGeometry(0.45, 0.45, 0.28, 16);
  spareHousing.rotateX(Math.PI * 0.5);
  addPart(bodyGroup, spareHousing, materials.carbon, [0, floorY + 0.86, 2.4]);
  const spareCenter = new THREE.CylinderGeometry(0.32, 0.32, 0.31, 16);
  spareCenter.rotateX(Math.PI * 0.5);
  addPart(bodyGroup, spareCenter, materials.body, [0, floorY + 0.86, 2.41]);

  addPart(bodyGroup, new THREE.BoxGeometry(2.04, 0.24, 0.2), materials.carbon, [0, floorY + 0.2, 2.3]);
  for (const side of [-1, 1]) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.34, 0.08), materials.brakeEmissive, [side * 0.8, floorY + 0.56, 2.33], [0, 0, 0], false);
    addPart(bodyGroup, new THREE.BoxGeometry(0.1, 0.09, 0.08), materials.reverseEmissive, [side * 0.64, floorY + 0.42, 2.33], [0, 0, 0], false);
  }
}

/**
 * 4. Kuro-Z Coupe — Modern JDM Widebody Sports Coupe
 */
function buildKuroZCoupe(bodyGroup, spec, materials) {
  const floorY = -spec.chassisCollider.halfHeight; // -0.24

  // Long-hood, cab-rearward coupe lower body (beltline stops cleanly under glasshouse) + JDM ducktail
  const coupeProfile = [
    [2.18, floorY + 0.14],
    [2.08, floorY + 0.38],
    [1.36, floorY + 0.52],
    [0.42, floorY + 0.57],
    [-1.76, floorY + 0.65],
    [-2.16, floorY + 0.78], // Integrated JDM ducktail upsweep
    [-2.2, floorY + 0.52],
    [-2.16, floorY + 0.12],
    [-1.84, floorY + 0.04],
    [1.86, floorY + 0.04],
  ];
  addPart(bodyGroup, createSideExtrude(coupeProfile, 1.46, 0.04), materials.body);

  // Fastback glasshouse
  const canopyProfile = [
    [0.44, floorY + 0.54],
    [-0.16, floorY + 1.02],
    [-0.78, floorY + 1.01],
    [-1.72, floorY + 0.66],
    [-1.35, floorY + 0.56],
    [0.24, floorY + 0.49],
  ];
  addPart(bodyGroup, createSideExtrude(canopyProfile, 1.34, 0.025), materials.glass);

  // Gloss black roof cap & flush A/C-pillars framing the glasshouse
  addPart(bodyGroup, new THREE.BoxGeometry(1.18, 0.04, 0.66), materials.carbon, [0, floorY + 1.03, 0.46]);
  for (const side of [-1, 1]) {
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.62, floorY + 0.57, -0.44),
      new THREE.Vector3(side * 0.56, floorY + 1.01, 0.16),
      0.055,
      0.045,
      materials.body,
    );
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.56, floorY + 1.01, 0.76),
      new THREE.Vector3(side * 0.63, floorY + 0.67, 1.72),
      0.075,
      0.05,
      materials.body,
    );
  }

  // Aggressive widebody front & rear fenders with open wheel arches
  const wideProfile = [
    [2.14, floorY + 0.14],
    [1.98, floorY + 0.42],
    [1.34, floorY + 0.66],
    [0.62, floorY + 0.58],
    [-0.65, floorY + 0.58],
    [-1.25, floorY + 0.7],
    [-2.08, floorY + 0.64],
    [-2.14, floorY + 0.12],
    ...createWheelArchCutout(-spec.rearAxleZ, floorY, floorY + 0.06, floorY + 0.58, 0.44),
    [-0.78, floorY + 0.04],
    [0.78, floorY + 0.04],
    ...createWheelArchCutout(-spec.frontAxleZ, floorY, floorY + 0.06, floorY + 0.58, 0.44),
    [1.86, floorY + 0.08],
  ];
  const wideGeo = createSideExtrude(wideProfile, 0.36, 0.03);
  addPart(bodyGroup, wideGeo, materials.body, [-0.8, 0, 0]);
  addPart(bodyGroup, wideGeo, materials.body, [0.8, 0, 0]);

  addWheelWellLiners(bodyGroup, spec, materials, 0.44);

  // JDM aero: deep front splitter + side skirts + intercooler mouth + canards
  addPart(bodyGroup, new THREE.BoxGeometry(1.96, 0.045, 0.46), materials.carbon, [0, floorY + 0.03, -2.04]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.18, 0.2, 0.14), materials.darkTrim, [0, floorY + 0.16, -2.16]);
  for (const side of [-1, 1]) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.16, 0.05, 1.84), materials.carbon, [side * 0.94, floorY + 0.03, 0]);
    addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.03, 0.26), materials.carbon, [side * 0.96, floorY + 0.18, -2.02], [0.1, 0, side * 0.22]);
    addPart(bodyGroup, new THREE.BoxGeometry(0.16, 0.07, 0.12), materials.carbon, [side * 0.92, floorY + 0.62, -0.34]);
  }

  // Rear diffuser + dual large titanium JDM cannon exhausts
  addPart(bodyGroup, new THREE.BoxGeometry(1.74, 0.16, 0.22), materials.carbon, [0, floorY + 0.09, 2.13]);
  const tipGeo = new THREE.CylinderGeometry(0.068, 0.072, 0.18, 16);
  tipGeo.rotateX(Math.PI * 0.5);
  addPart(bodyGroup, tipGeo, materials.exhaust, [-0.56, floorY + 0.15, 2.2]);
  addPart(bodyGroup, tipGeo, materials.exhaust, [0.56, floorY + 0.15, 2.2]);

  // Sharp angular twin katana LED headlights & JDM 4-element taillights
  for (const side of [-1, 1]) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.32, 0.055, 0.22), materials.headlightEmissive, [side * 0.72, floorY + 0.34, -2.06], [0.16, side * 0.25, 0], false);
    addPart(bodyGroup, new THREE.BoxGeometry(0.36, 0.09, 0.08), materials.brakeEmissive, [side * 0.66, floorY + 0.45, 2.21], [0, 0, side * -0.08], false);
    addPart(bodyGroup, new THREE.BoxGeometry(0.16, 0.04, 0.07), materials.reverseEmissive, [side * 0.36, floorY + 0.4, 2.22], [0, 0, 0], false);
  }
}

/**
 * 5. Volt-X Trail — Modern Angular Electric Pickup
 */
function buildVoltXTrail(bodyGroup, spec, materials) {
  const floorY = -spec.chassisCollider.halfHeight; // -0.30

  // Angular lower chassis tub spanning full pickup length (5.28m)
  const lowerTubProfile = [
    [2.62, floorY + 0.22],
    [2.56, floorY + 0.88],
    [1.1, floorY + 0.96],
    [-2.58, floorY + 0.96],
    [-2.62, floorY + 0.24],
    [-2.24, floorY + 0.08],
    [2.28, floorY + 0.08],
  ];
  addPart(bodyGroup, createSideExtrude(lowerTubProfile, 1.72, 0.03), materials.body);

  // Dark cab glasshouse & cab roof cap with angular pillars
  const cabGlassProfile = [
    [1.06, floorY + 0.94],
    [0.48, floorY + 1.52],
    [-0.55, floorY + 1.52],
    [-0.95, floorY + 0.94],
  ];
  addPart(bodyGroup, createSideExtrude(cabGlassProfile, 1.62, 0.02), materials.glass);
  addPart(bodyGroup, new THREE.BoxGeometry(1.56, 0.05, 1.05), materials.body, [0, floorY + 1.53, 0.04]);
  for (const side of [-1, 1]) {
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.77, floorY + 0.95, -1.04),
      new THREE.Vector3(side * 0.75, floorY + 1.52, -0.48),
      0.075,
      0.06,
      materials.body,
    );
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.75, floorY + 1.52, 0.54),
      new THREE.Vector3(side * 0.78, floorY + 0.96, 1.05),
      0.1,
      0.07,
      materials.body,
    );
  }

  // Open truck bed floor & raised side rails + tonneau lip (creating real recessed bed!)
  addPart(bodyGroup, new THREE.BoxGeometry(1.56, 0.22, 1.68), materials.darkTrim, [0, floorY + 0.72, 1.66]);
  for (const side of [-1, 1]) {
    // Bed sidewalls + flared angular off-road fenders
    const sideWallProfile = [
      [2.58, floorY + 0.2],
      [2.5, floorY + 0.92],
      [1.02, floorY + 0.98],
      [-2.56, floorY + 0.98],
      [-2.58, floorY + 0.24],
      ...createWheelArchCutout(-spec.rearAxleZ, floorY, floorY + 0.08, floorY + 0.76, 0.54),
      [-0.9, floorY + 0.08],
      [0.95, floorY + 0.08],
      ...createWheelArchCutout(-spec.frontAxleZ, floorY, floorY + 0.08, floorY + 0.76, 0.54),
      [2.24, floorY + 0.12],
    ];
    addPart(bodyGroup, createSideExtrude(sideWallProfile, 0.24, 0.025), materials.body, [side * 0.92, 0, 0]);

    // Angular dark wheel arch cladding & rock sliders
    addPart(bodyGroup, new THREE.BoxGeometry(0.18, 0.1, 1.92), materials.carbon, [side * 0.99, floorY + 0.1, 0]);
    addPart(bodyGroup, new THREE.BoxGeometry(0.18, 0.09, 0.84), materials.carbon, [side * 1.0, floorY + 0.78, spec.frontAxleZ]);
    addPart(bodyGroup, new THREE.BoxGeometry(0.18, 0.09, 0.84), materials.carbon, [side * 1.0, floorY + 0.78, spec.rearAxleZ]);
    // Tonneau bed rail lip & sail panel accent
    addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.08, 1.65), materials.carbon, [side * 0.92, floorY + 1.02, 1.68]);
    addPart(bodyGroup, new THREE.BoxGeometry(0.16, 0.12, 0.14), materials.carbon, [side * 1.02, floorY + 1.0, -0.78]);
  }
  // Tailgate cap
  addPart(bodyGroup, new THREE.BoxGeometry(1.96, 0.09, 0.18), materials.carbon, [0, floorY + 1.01, 2.52]);

  addWheelWellLiners(bodyGroup, spec, materials, 0.65);

  // Rugged front & rear steel bumpers + orange recovery tow hooks
  addPart(bodyGroup, new THREE.BoxGeometry(2.12, 0.24, 0.24), materials.carbon, [0, floorY + 0.2, -2.58]);
  addPart(bodyGroup, new THREE.BoxGeometry(2.12, 0.24, 0.22), materials.carbon, [0, floorY + 0.2, 2.56]);
  for (const side of [-1, 1]) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.12, 0.08, 0.16), materials.accent, [side * 0.56, floorY + 0.18, -2.66]);
  }

  // Wide horizontal front EV lightbar + roof off-road auxiliary lightbar
  addPart(bodyGroup, new THREE.BoxGeometry(2.0, 0.065, 0.09), materials.headlightEmissive, [0, floorY + 0.82, -2.6], [0, 0, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(1.42, 0.055, 0.12), materials.carbon, [0, floorY + 1.58, -0.35]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.26, 0.045, 0.06), materials.accent, [0, floorY + 1.58, -0.42], [0, 0, 0], false);

  // Full-width horizontal rear tailgate LED bar + reverse lights
  addPart(bodyGroup, new THREE.BoxGeometry(1.98, 0.06, 0.07), materials.brakeEmissive, [0, floorY + 0.88, 2.6], [0, 0, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(0.24, 0.045, 0.07), materials.reverseEmissive, [-0.56, floorY + 0.78, 2.6], [0, 0, 0], false);
  addPart(bodyGroup, new THREE.BoxGeometry(0.24, 0.045, 0.07), materials.reverseEmissive, [0.56, floorY + 0.78, 2.6], [0, 0, 0], false);
}

/**
 * 6. Sprint RS-4 — Modern AWD Hot Hatch
 */
function buildSprintRS4(bodyGroup, spec, materials) {
  const floorY = -spec.chassisCollider.halfHeight; // -0.24

  // Compact punchy hatchback lower body (beltline stops cleanly below glasshouse)
  const hatchProfile = [
    [2.08, floorY + 0.14],
    [1.98, floorY + 0.42],
    [1.36, floorY + 0.56],
    [0.72, floorY + 0.63],
    [-1.98, floorY + 0.64],
    [-2.04, floorY + 0.14],
    [-1.78, floorY + 0.03],
    [1.8, floorY + 0.03],
  ];
  addPart(bodyGroup, createSideExtrude(hatchProfile, 1.44, 0.045), materials.body);

  // Hatchback greenhouse glass
  const glassProfile = [
    [0.72, floorY + 0.6],
    [0.14, floorY + 1.17],
    [-1.38, floorY + 1.16],
    [-1.94, floorY + 0.64],
    [-1.5, floorY + 0.56],
    [0.5, floorY + 0.55],
  ];
  addPart(bodyGroup, createSideExtrude(glassProfile, 1.34, 0.025), materials.glass);

  // Contrast gloss-black rally roof & A/C-pillars
  addPart(bodyGroup, new THREE.BoxGeometry(1.24, 0.045, 1.48), materials.carbon, [0, floorY + 1.19, 0.62]);
  for (const side of [-1, 1]) {
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.62, floorY + 0.63, -0.7),
      new THREE.Vector3(side * 0.58, floorY + 1.17, -0.14),
      0.05,
      0.045,
      materials.carbon,
    );
    addStrut(
      bodyGroup,
      new THREE.Vector3(side * 0.58, floorY + 1.17, 1.36),
      new THREE.Vector3(side * 0.64, floorY + 0.64, 1.94),
      0.08,
      0.06,
      materials.body,
    );
  }

  // Flared rally box-fenders with open wheel arches
  const rallySideProfile = [
    [2.02, floorY + 0.14],
    [1.88, floorY + 0.44],
    [1.26, floorY + 0.64],
    [0.65, floorY + 0.6],
    [-0.65, floorY + 0.6],
    [-1.24, floorY + 0.66],
    [-1.96, floorY + 0.6],
    [-2.0, floorY + 0.14],
    ...createWheelArchCutout(-spec.rearAxleZ, floorY, floorY + 0.05, floorY + 0.56, 0.41),
    [-0.75, floorY + 0.04],
    [0.75, floorY + 0.04],
    ...createWheelArchCutout(-spec.frontAxleZ, floorY, floorY + 0.05, floorY + 0.56, 0.41),
    [1.72, floorY + 0.07],
  ];
  const rallySideGeo = createSideExtrude(rallySideProfile, 0.34, 0.03);
  addPart(bodyGroup, rallySideGeo, materials.body, [-0.77, 0, 0]);
  addPart(bodyGroup, rallySideGeo, materials.body, [0.77, 0, 0]);

  addWheelWellLiners(bodyGroup, spec, materials, 0.44);

  // Aggressive rally roof spoiler + splitter + rear diffuser + twin center exhausts
  addPart(bodyGroup, new THREE.BoxGeometry(1.48, 0.05, 0.34), materials.carbon, [0, floorY + 1.24, 1.66], [-0.14, 0, 0]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.05, 0.16, 0.36), materials.body, [-0.72, floorY + 1.21, 1.66]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.05, 0.16, 0.36), materials.body, [0.72, floorY + 1.21, 1.66]);

  addPart(bodyGroup, new THREE.BoxGeometry(1.88, 0.045, 0.4), materials.carbon, [0, floorY + 0.03, -1.94]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.24, 0.2, 0.12), materials.darkTrim, [0, floorY + 0.18, -2.06]);
  addPart(bodyGroup, new THREE.BoxGeometry(0.56, 0.035, 0.24), materials.darkTrim, [0, floorY + 0.56, -1.42]);
  addPart(bodyGroup, new THREE.BoxGeometry(1.66, 0.16, 0.22), materials.carbon, [0, floorY + 0.08, 2.02]);

  const pipeGeo = new THREE.CylinderGeometry(0.052, 0.056, 0.16, 14);
  pipeGeo.rotateX(Math.PI * 0.5);
  addPart(bodyGroup, pipeGeo, materials.exhaust, [-0.12, floorY + 0.12, 2.08]);
  addPart(bodyGroup, pipeGeo, materials.exhaust, [0.12, floorY + 0.12, 2.08]);

  for (const side of [-1, 1]) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.045, 1.64), materials.carbon, [side * 0.89, floorY + 0.03, 0]);
    addPart(bodyGroup, new THREE.BoxGeometry(0.15, 0.07, 0.11), materials.carbon, [side * 0.88, floorY + 0.65, -0.58]);
    // Front L-blade LED headlights & rear C-shaped LED taillights
    addPart(bodyGroup, new THREE.BoxGeometry(0.3, 0.06, 0.16), materials.headlightEmissive, [side * 0.66, floorY + 0.36, -2.02], [0.15, side * 0.18, 0], false);
    addPart(bodyGroup, new THREE.BoxGeometry(0.34, 0.11, 0.08), materials.brakeEmissive, [side * 0.66, floorY + 0.5, 2.06], [0, 0, 0], false);
    addPart(bodyGroup, new THREE.BoxGeometry(0.14, 0.04, 0.07), materials.reverseEmissive, [side * 0.38, floorY + 0.44, 2.07], [0, 0, 0], false);
  }
}

/**
 * Attaches dual SpotLight headlight beams facing -Z forward.
 */
function createHeadlightRig(rootGroup, spec) {
  const zFront = -spec.dimensions.length * 0.47;
  const xHalf = spec.dimensions.width * 0.33;
  const yLight = -spec.chassisCollider.halfHeight + 0.34;

  const lights = [];
  for (const side of [-1, 1]) {
    const spot = new THREE.SpotLight(0xeef6ff, 0, 62, Math.PI * 0.21, 0.45, 1.35);
    spot.position.set(side * xHalf, yLight, zFront);
    spot.target.position.set(side * xHalf * 0.85, yLight - 1.15, zFront - 24);
    rootGroup.add(spot);
    rootGroup.add(spot.target);
    lights.push(spot);
  }
  return lights;
}

const ARCHETYPE_BUILDERS = {
  'vortex-gtr': buildVortexGTR,
  'aether-s-plaid': buildAetherSPlaid,
  'titan-g-apex': buildTitanGApex,
  'kuro-z-coupe': buildKuroZCoupe,
  'volt-x-trail': buildVoltXTrail,
  'sprint-rs4': buildSprintRS4,
};

/**
 * Builds a complete Three.js vehicle object from a CarCatalog spec.
 * Supports `simplified = true` for pooled AI traffic cars in Phase 4.
 */
export function createVehicleVisual(spec, { simplified = false } = {}) {
  const group = new THREE.Group();
  group.name = `vehicle-${spec.id}`;

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'chassis-body';
  group.add(bodyGroup);

  const materials = createBaseMaterials(spec);
  const builder = ARCHETYPE_BUILDERS[spec.id] || buildVortexGTR;
  builder(bodyGroup, spec, materials);

  const wheels = [];
  for (let i = 0; i < 4; i += 1) {
    const wheel = createWheelAssembly(spec, i, materials, simplified);
    group.add(wheel.steerPivot);
    wheels.push(wheel);
  }

  const spotLights = simplified ? [] : createHeadlightRig(bodyGroup, spec);

  const setLightState = ({ headlightsOn, braking, reversing }) => {
    materials.headlightEmissive.emissiveIntensity = headlightsOn ? 3.2 : 0.9;
    const beamIntensity = headlightsOn ? 46 : 0;
    for (let i = 0; i < spotLights.length; i += 1) {
      spotLights[i].intensity = beamIntensity;
    }

    materials.brakeEmissive.emissiveIntensity = braking ? 3.4 : headlightsOn ? 1.15 : 0.45;
    materials.reverseEmissive.emissiveIntensity = reversing ? 2.8 : 0.0;
  };

  return {
    spec,
    group,
    bodyGroup,
    wheels,
    spotLights,
    materials,
    brakeLights: materials.brakeEmissive,
    reverseLights: materials.reverseEmissive,
    headlights: {
      material: materials.headlightEmissive,
      spotLights,
    },
    setLightState,
  };
}
