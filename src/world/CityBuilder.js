import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY_CONFIG, getRoadGraph, seededRandom } from './MapLayout.js';

/**
 * Normalizes a BufferGeometry (non-indexed, position+normal+uv only) so mergeGeometries never fails.
 */
function prepGeo(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      g.deleteAttribute(attrName);
    }
  }
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  return g;
}

function addBoxToBucket(bucket, w, h, d, x, y, z, ry = 0, uvScale = null) {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (uvScale) {
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, uv.getX(i) * uvScale[0], uv.getY(i) * uvScale[1]);
    }
  }
  if (ry !== 0) geo.rotateY(ry);
  geo.translate(x, y, z);
  bucket.push(prepGeo(geo));
}

function addPlaneToBucket(bucket, w, l, x, y, z, ry = 0, uvRepeat = [1, 1]) {
  const geo = new THREE.PlaneGeometry(w, l);
  geo.rotateX(-Math.PI * 0.5);
  if (uvRepeat[0] !== 1 || uvRepeat[1] !== 1) {
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, uv.getX(i) * uvRepeat[0], uv.getY(i) * uvRepeat[1]);
    }
  }
  if (ry !== 0) geo.rotateY(ry);
  geo.translate(x, y, z);
  bucket.push(prepGeo(geo));
}

/**
 * Builds a flat arc road ribbon directly in XZ space so U = [0..1] follows radial width
 * and V follows arc distance cleanly with zero RingGeometry rotation mismatch.
 */
function createArcRibbonGeo(cx, cz, innerR, outerR, startAngle, endAngle, segments, y, vTiles = 4) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const angle = startAngle + (endAngle - startAngle) * t;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    positions.push(cx + cos * innerR, y, cz + sin * innerR);
    normals.push(0, 1, 0);
    uvs.push(0, t * vTiles);

    positions.push(cx + cos * outerR, y, cz + sin * outerR);
    normals.push(0, 1, 0);
    uvs.push(1, t * vTiles);
  }

  for (let i = 0; i < segments; i += 1) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return prepGeo(geo);
}

/**
 * Builds a flat fan-filled corner plaza polygon between (xInner, zInner) and the curved inner ring curb.
 */
function createCornerSectorGeo(cx, cz, xInner, zInner, innerR, startAngle, endAngle, segments, y) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  positions.push(xInner, y, zInner);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const a = startAngle + (endAngle - startAngle) * t;
    const px = cx + Math.cos(a) * innerR;
    const pz = cz + Math.sin(a) * innerR;
    positions.push(px, y, pz);
    normals.push(0, 1, 0);
    uvs.push((px - cx) / innerR, (pz - cz) / innerR);
  }

  for (let i = 1; i <= segments; i += 1) {
    indices.push(0, i + 1, i);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return prepGeo(geo);
}

/**
 * Builds a square sidewalk block with a smooth circular cutout around the (0,0) Central Roundabout.
 */
function createRoundaboutSidewalkGeo(block, cutoutRadius, height) {
  const { col, row, xWest, xEast, zNorth, zSouth } = block;
  const xNear = col === 6 ? xWest : xEast;
  const xFar = col === 6 ? xEast : xWest;
  const zNear = row === 6 ? zNorth : zSouth;
  const zFar = row === 6 ? zSouth : zNorth;

  const leg = Math.sqrt(Math.max(1, cutoutRadius * cutoutRadius - xNear * xNear));
  const xCut = Math.sign(xFar) * leg;
  const zCut = Math.sign(zFar) * leg;

  const shape = new THREE.Shape();
  // Draw in (x, -z) so rotateX(-PI/2) maps (x, y_shape) -> (x, 0, -y_shape) = (x, 0, z)
  const aXCut = Math.atan2(-zNear, xCut);
  const aZCut = Math.atan2(-zCut, xNear);
  let delta = aZCut - aXCut;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const clockwise = delta < 0;

  shape.moveTo(xCut, -zNear);
  shape.lineTo(xFar, -zNear);
  shape.lineTo(xFar, -zFar);
  shape.lineTo(xNear, -zFar);
  shape.lineTo(xNear, -zCut);
  shape.absarc(0, 0, cutoutRadius, aZCut, aXCut, !clockwise);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 14 });
  geo.rotateX(-Math.PI * 0.5);
  geo.computeBoundingBox();
  geo.translate(0, -geo.boundingBox.min.y, 0);
  return prepGeo(geo);
}

/**
 * Creates a rounded-corner island shape in 2D for extrusion into the island base/seawall.
 */
function createRoundedSquareShape(halfSize, cornerRadius) {
  const s = new THREE.Shape();
  const inner = halfSize - cornerRadius;
  s.moveTo(-inner, -halfSize);
  s.lineTo(inner, -halfSize);
  s.absarc(inner, -inner, cornerRadius, -Math.PI * 0.5, 0, false);
  s.lineTo(halfSize, inner);
  s.absarc(inner, inner, cornerRadius, 0, Math.PI * 0.5, false);
  s.lineTo(-inner, halfSize);
  s.absarc(-inner, inner, cornerRadius, Math.PI * 0.5, Math.PI, false);
  s.lineTo(-halfSize, -inner);
  s.absarc(-inner, -inner, cornerRadius, Math.PI, Math.PI * 1.5, false);
  return s;
}

/**
 * Builds the entire finite city: roads, districts, buildings, instanced props,
 * dockyard stunt ramps, seawalls, perimeter barriers, and animated ocean.
 */
export class CityBuilder {
  constructor(scene, physicsWorld, textureFactory) {
    this.scene = scene;
    this.physics = physicsWorld;
    this.textures = textureFactory;
    this.graph = getRoadGraph();
    this.root = new THREE.Group();
    this.root.name = 'libreauto-city';

    // Material references exposed for Phase 4 DayNightCycle
    this.nightWindowMaterials = [];
    this.lampGlowMaterial = null;
    this.neonMaterials = [];
    this.oceanTexture = null;
    this.oceanMesh = null;

    this.build();
  }

  build() {
    this._buildIslandAndOcean();
    this._buildRoadNetwork();
    this._buildRoundaboutPlaza();
    this._buildBlocksAndDistricts();
    this._buildDockyardRamps();
    this._buildInstancedProps();

    this.scene.add(this.root);
  }

  _buildIslandAndOcean() {
    const { islandHalfSize, seawallCornerRadius, cityHalfSize, cornerRadius, ringRoadWidth } = CITY_CONFIG;

    // 1. Flat continuous physics ground across entire island (top at y = 0)
    this.physics.createStaticCuboid(
      { x: 0, y: -1.5, z: 0 },
      { x: islandHalfSize, y: 1.5, z: islandHalfSize },
      { friction: 0.92, restitution: 0.02 },
    );

    // 2. Extruded concrete seawall foundation (y = -3.4 to y = -0.01)
    const wallShape = createRoundedSquareShape(islandHalfSize, seawallCornerRadius);
    const wallGeo = new THREE.ExtrudeGeometry(wallShape, { depth: 3.4, bevelEnabled: false, curveSegments: 16 });
    wallGeo.rotateX(Math.PI * 0.5);
    // After rotateX(+PI/2), extrude +Z becomes +Y downward? Let's place top flush at y = -0.01:
    wallGeo.computeBoundingBox();
    const maxY = wallGeo.boundingBox.max.y;
    wallGeo.translate(0, -0.01 - maxY, 0);

    const seawallMat = new THREE.MeshStandardMaterial({
      color: 0x525c6b,
      roughness: 0.9,
      metalness: 0.05,
    });
    const seawallMesh = new THREE.Mesh(wallGeo, seawallMat);
    seawallMesh.receiveShadow = true;
    this.root.add(seawallMesh);

    // Coastal asphalt base deck covering road plane up to guardrail border
    const deckLimit = cityHalfSize + ringRoadWidth * 0.5 + 1.0; // 322
    const deckShape = createRoundedSquareShape(deckLimit, cornerRadius + ringRoadWidth * 0.5 + 1.0);
    const deckGeo = new THREE.ShapeGeometry(deckShape, 16);
    deckGeo.rotateX(-Math.PI * 0.5);
    const deckMesh = new THREE.Mesh(
      deckGeo,
      new THREE.MeshStandardMaterial({ color: 0x1e222a, roughness: 0.9, metalness: 0.04 }),
    );
    deckMesh.position.y = 0.002;
    deckMesh.receiveShadow = true;
    this.root.add(deckMesh);

    // Coastal promenade stone rim between guardrail (321.5) and seawall edge (327)
    const rimOuter = islandHalfSize;
    const rimInner = cityHalfSize + ringRoadWidth * 0.5; // 321
    const rimShape = createRoundedSquareShape(rimOuter, seawallCornerRadius);
    const rimHole = createRoundedSquareShape(rimInner, cornerRadius + ringRoadWidth * 0.5);
    rimShape.holes.push(rimHole);
    const rimGeo = new THREE.ExtrudeGeometry(rimShape, { depth: 0.14, bevelEnabled: false, curveSegments: 16 });
    rimGeo.rotateX(-Math.PI * 0.5);
    rimGeo.computeBoundingBox();
    rimGeo.translate(0, -rimGeo.boundingBox.min.y, 0);

    const rimMat = new THREE.MeshStandardMaterial({
      map: this.textures.getSidewalkTexture(),
      color: 0xbac2ce,
      roughness: 0.85,
    });
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.receiveShadow = true;
    this.root.add(rimMesh);

    // 3. Perimeter physics barriers along Coastal Ring outer edge (so cars cannot fall off)
    const straightLimit = cityHalfSize - cornerRadius; // 260
    const guardOffset = cityHalfSize + ringRoadWidth * 0.5 + 0.6; // 321.6
    const barrierOpts = { friction: 0.08, restitution: 0.1 };

    // Straight perimeter barriers
    this.physics.createStaticCuboid({ x: 0, y: 0.9, z: -guardOffset }, { x: straightLimit, y: 0.9, z: 0.6 }, barrierOpts);
    this.physics.createStaticCuboid({ x: 0, y: 0.9, z: guardOffset }, { x: straightLimit, y: 0.9, z: 0.6 }, barrierOpts);
    this.physics.createStaticCuboid({ x: -guardOffset, y: 0.9, z: 0 }, { x: 0.6, y: 0.9, z: straightLimit }, barrierOpts);
    this.physics.createStaticCuboid({ x: guardOffset, y: 0.9, z: 0 }, { x: 0.6, y: 0.9, z: straightLimit }, barrierOpts);

    // Curved corner barriers (7 tangent wall segments per corner arc)
    const guardR = cornerRadius + ringRoadWidth * 0.5 + 0.6; // 61.6
    const cornerSegs = 7;
    for (const arc of this.graph.ringArcs) {
      for (let i = 0; i < cornerSegs; i += 1) {
        const aMid = arc.startAngle + ((i + 0.5) / cornerSegs) * (arc.endAngle - arc.startAngle);
        const segArcLen = (guardR * (Math.PI * 0.5)) / cornerSegs;
        const bx = arc.cx + Math.cos(aMid) * guardR;
        const bz = arc.cz + Math.sin(aMid) * guardR;
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -aMid);
        this.physics.createStaticCuboid(
          { x: bx, y: 0.9, z: bz },
          { x: 0.6, y: 0.9, z: segArcLen * 0.56 },
          { ...barrierOpts, rotation: q },
        );
      }
    }

    // 4. Surrounding Animated Translucent Ocean + Deep Seabed
    const seabed = new THREE.Mesh(
      new THREE.PlaneGeometry(2600, 2600),
      new THREE.MeshBasicMaterial({ color: 0x041928 }),
    );
    seabed.rotation.x = -Math.PI * 0.5;
    seabed.position.y = -3.4;
    this.root.add(seabed);

    this.oceanTexture = this.textures.getOceanTexture();
    const oceanGeo = new THREE.PlaneGeometry(2600, 2600, 32, 32);
    oceanGeo.rotateX(-Math.PI * 0.5);
    const oceanMat = new THREE.MeshStandardMaterial({
      map: this.oceanTexture,
      color: 0x1072a3,
      roughness: 0.16,
      metalness: 0.58,
      transparent: true,
      opacity: 0.86,
    });
    this.oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    this.oceanMesh.position.y = -1.65;
    this.oceanMesh.receiveShadow = true;
    this.root.add(this.oceanMesh);
  }

  _buildRoadNetwork() {
    const streetGeos = [];
    const blvdGeos = [];
    const expGeos = [];
    const interGeos = [];
    const crosswalkGeos = [];

    // 1. Straight road segments
    for (const seg of this.graph.segments) {
      const target =
        seg.type === 'expressway' ? expGeos : seg.type === 'boulevard' ? blvdGeos : streetGeos;
      const ry = seg.axis === 'ew' ? Math.PI * 0.5 : 0;
      const vRepeat = seg.length / seg.width;
      addPlaneToBucket(target, seg.width, seg.length, seg.x, 0.012, seg.z, ry, [1, vRepeat]);
    }

    // 2. 4 sweeping curved corner arcs for Coastal Ring Expressway
    const { cornerRadius, ringRoadWidth } = CITY_CONFIG;
    const innerR = cornerRadius - ringRoadWidth * 0.5; // 43
    const outerR = cornerRadius + ringRoadWidth * 0.5; // 61
    for (const arc of this.graph.ringArcs) {
      expGeos.push(
        createArcRibbonGeo(arc.cx, arc.cz, innerR, outerR, arc.startAngle, arc.endAngle, 20, 0.012, 4.5),
      );
    }

    // 3. Intersections & Zebra Crosswalks
    for (const inter of this.graph.intersections) {
      if (inter.isRoundabout) continue;
      addPlaneToBucket(interGeos, inter.widthX, inter.widthZ, inter.x, 0.015, inter.z, 0, [1, 1]);

      // Add crosswalks at boulevard and midtown street intersections (skip outer expressway T-edges on ocean side)
      if (!inter.isExpressway) {
        const cwDepth = 2.6;
        // North & South crosswalks across NS road
        addPlaneToBucket(
          crosswalkGeos,
          inter.widthX * 0.88,
          cwDepth,
          inter.x,
          0.018,
          inter.z - inter.widthZ * 0.5 - cwDepth * 0.55,
          0,
          [1, 1],
        );
        addPlaneToBucket(
          crosswalkGeos,
          inter.widthX * 0.88,
          cwDepth,
          inter.x,
          0.018,
          inter.z + inter.widthZ * 0.5 + cwDepth * 0.55,
          0,
          [1, 1],
        );
        // West & East crosswalks across EW road
        addPlaneToBucket(
          crosswalkGeos,
          inter.widthZ * 0.88,
          cwDepth,
          inter.x - inter.widthX * 0.5 - cwDepth * 0.55,
          0.018,
          inter.z,
          Math.PI * 0.5,
          [1, 1],
        );
        addPlaneToBucket(
          crosswalkGeos,
          inter.widthZ * 0.88,
          cwDepth,
          inter.x + inter.widthX * 0.5 + cwDepth * 0.55,
          0.018,
          inter.z,
          Math.PI * 0.5,
          [1, 1],
        );
      }
    }

    const addMerged = (geos, mat, yOffset = 0) => {
      if (!geos.length) return;
      const merged = mergeGeometries(geos, false);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.position.y = yOffset;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    };

    addMerged(
      streetGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getRoadTexture('street'), roughness: 0.88 }),
    );
    addMerged(
      blvdGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getRoadTexture('boulevard'), roughness: 0.86 }),
    );
    addMerged(
      expGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getRoadTexture('expressway'), roughness: 0.84 }),
    );
    addMerged(
      interGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getRoadTexture('intersection'), roughness: 0.88 }),
    );
    addMerged(
      crosswalkGeos,
      new THREE.MeshStandardMaterial({
        map: this.textures.getRoadTexture('crosswalk'),
        transparent: true,
        roughness: 0.78,
        depthWrite: false,
      }),
    );
  }

  _buildRoundaboutPlaza() {
    const { roundaboutInnerRadius: rIn, roundaboutOuterRadius: rOut } = CITY_CONFIG;

    // Circular asphalt roadway around central plaza
    const ringGeo = createArcRibbonGeo(0, 0, rIn, rOut, 0, Math.PI * 2, 48, 0.016, 8);
    const ringMesh = new THREE.Mesh(
      ringGeo,
      new THREE.MeshStandardMaterial({ map: this.textures.getRoadTexture('intersection'), roughness: 0.86 }),
    );
    ringMesh.receiveShadow = true;
    this.root.add(ringMesh);

    // Central Monument Island
    const islandGroup = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b2, roughness: 0.75 });
    const darkStoneMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.3 });
    const grassMat = new THREE.MeshStandardMaterial({ map: this.textures.getParkGrassTexture(), roughness: 0.9 });
    const monumentGlowMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x2de2e6,
      emissiveIntensity: 1.15,
      roughness: 0.2,
    });
    this.neonMaterials.push(monumentGlowMat);

    const baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(rIn, rIn + 0.3, 0.28, 36), stoneMat);
    baseDisc.position.y = 0.14;
    baseDisc.receiveShadow = true;
    baseDisc.castShadow = true;
    islandGroup.add(baseDisc);

    const lawnDisc = new THREE.Mesh(new THREE.CylinderGeometry(rIn - 1.2, rIn - 1.2, 0.34, 32), grassMat);
    lawnDisc.position.y = 0.17;
    lawnDisc.receiveShadow = true;
    islandGroup.add(lawnDisc);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.6, 1.4, 8), darkStoneMat);
    plinth.position.y = 0.9;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    islandGroup.add(plinth);

    // Architectural twisted/stepped central obelisk spire
    const spire = new THREE.Mesh(new THREE.ConeGeometry(1.75, 13.5, 4), darkStoneMat);
    spire.position.y = 8.2;
    spire.rotation.y = Math.PI * 0.25;
    spire.castShadow = true;
    islandGroup.add(spire);

    const haloRing = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.16, 10, 32), monumentGlowMat);
    haloRing.position.y = 5.4;
    haloRing.rotation.x = Math.PI * 0.42;
    islandGroup.add(haloRing);

    this.root.add(islandGroup);

    // Solid collider for the central monument island so cars deflect cleanly around the roundabout
    const cylDesc = this.physics.RAPIER.ColliderDesc.cylinder(1.5, rIn * 0.96)
      .setFriction(0.15)
      .setRestitution(0.1);
    const bodyDesc = this.physics.RAPIER.RigidBodyDesc.fixed().setTranslation(0, 1.5, 0);
    const body = this.physics.world.createRigidBody(bodyDesc);
    this.physics.world.createCollider(cylDesc, body);
  }

  _buildBlocksAndDistricts() {
    const { sidewalkHeight, cornerRadius, ringRoadWidth, cityHalfSize } = CITY_CONFIG;
    const rand = seededRandom(42069);

    // Batched geometry buckets
    const sidewalkGeos = [];
    const parkGrassGeos = [];
    const parkPathGeos = [];
    const dockyardSlabGeos = [];
    const hvacGeos = [];
    const helipadGeos = [];
    const trimDarkGeos = [];
    const trimLightGeos = [];
    const awningColorBuckets = new Map();
    const neonBuckets = new Map();

    // 4 architectural facade buckets (each maps to { map, emissiveMap } + color tint variations via sub-buckets or clean base)
    const facadeBuckets = {
      skyscraper: [],
      midtown: [],
      residential: [],
      warehouse: [],
    };

    const addBuildingBox = (bucketKey, w, h, d, x, baseY, z, collider = true) => {
      const cy = baseY + h * 0.5;
      // Scale facade UVs so windows stay proportional regardless of building height/width
      addBoxToBucket(facadeBuckets[bucketKey], w, h, d, x, cy, z, 0, [Math.max(1, w / 16), Math.max(1, h / 24)]);
      if (collider) {
        this.physics.createStaticCuboid({ x, y: cy, z }, { x: w * 0.5, y: h * 0.5, z: d * 0.5 }, { friction: 0.12 });
      }
    };

    // 1. Unified Central Park Meadow (col 3..4, row 7..8)
    const pm = this.graph.parkMeadow;
    addBoxToBucket(parkGrassGeos, pm.width, sidewalkHeight, pm.depth, pm.cx, sidewalkHeight * 0.5, pm.cz, 0, [6, 6]);
    // Cross walkways & central fountain plaza
    addPlaneToBucket(parkPathGeos, 5.2, pm.depth - 2, pm.cx, sidewalkHeight + 0.012, pm.cz, 0, [1, 10]);
    addPlaneToBucket(parkPathGeos, pm.width - 2, 5.2, pm.cx, sidewalkHeight + 0.012, pm.cz, 0, [10, 1]);

    const fountainGroup = new THREE.Group();
    const fBase = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.6, 0.55, 28),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.7 }),
    );
    fBase.position.set(pm.cx, sidewalkHeight + 0.275, pm.cz);
    fBase.castShadow = true;
    fBase.receiveShadow = true;
    fountainGroup.add(fBase);

    const fWater = new THREE.Mesh(
      new THREE.CylinderGeometry(6.3, 6.3, 0.42, 28),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.35, roughness: 0.12 }),
    );
    fWater.position.set(pm.cx, sidewalkHeight + 0.38, pm.cz);
    fountainGroup.add(fWater);

    const fSpire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.65, 1.4, 3.2, 12),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5 }),
    );
    fSpire.position.set(pm.cx, sidewalkHeight + 1.8, pm.cz);
    fSpire.castShadow = true;
    fountainGroup.add(fSpire);
    this.root.add(fountainGroup);

    const fBody = this.physics.world.createRigidBody(
      this.physics.RAPIER.RigidBodyDesc.fixed().setTranslation(pm.cx, 0.6, pm.cz),
    );
    this.physics.world.createCollider(this.physics.RAPIER.ColliderDesc.cylinder(0.6, 7.4).setFriction(0.2), fBody);

    // 2. Unified Dockyard Stunt & Drift Yard (col 9..10, row 9..10)
    const dy = this.graph.dockyardYard;
    addPlaneToBucket(dockyardSlabGeos, dy.width + 10, dy.depth + 10, dy.cx, 0.014, dy.cz, 0, [8, 8]);
    // Drift ring painted markings in the East half of the Dockyard Yard
    const driftRingMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.75 });
    const driftRing = new THREE.Mesh(new THREE.RingGeometry(16, 16.6, 48), driftRingMat);
    driftRing.rotation.x = -Math.PI * 0.5;
    driftRing.position.set(dy.cx + 18, 0.02, dy.cz - 16);
    driftRing.receiveShadow = true;
    this.root.add(driftRing);

    // 3. Process all 144 blocks
    this.treePositions = [];
    this.palmPositions = [];
    this.benchTransforms = [];
    this.containerSpecs = [];

    for (const block of this.graph.blocks) {
      const { col, row, district, isCorner, cx, cz, width, depth } = block;

      // Skip individual slabs inside unified park meadow & dockyard open yard
      if (col >= 3 && col <= 4 && row >= 7 && row <= 8) continue;
      if (col >= 9 && col <= 10 && row >= 9 && row <= 10) continue;

      if (isCorner) {
        this._buildCornerBlock(block, dockyardSlabGeos, parkGrassGeos, sidewalkHeight);
        continue;
      }

      // Standard rectangular block ground surface (smooth visual curbs, zero step-snag colliders)
      if (district === 'park') {
        addBoxToBucket(parkGrassGeos, width, sidewalkHeight, depth, cx, sidewalkHeight * 0.5, cz, 0, [3, 3]);
        addPlaneToBucket(parkPathGeos, 3.6, depth - 4, cx, sidewalkHeight + 0.01, cz, 0, [1, 5]);
        this._populateParkTrees(block, rand);
        continue;
      }

      if (district === 'dockyard') {
        addPlaneToBucket(dockyardSlabGeos, width, depth, cx, 0.014, cz, 0, [3, 3]);
        // Industrial warehouses on inner-border Dockyard blocks (col 8 or row 8)
        if (col === 8 || row === 8) {
          const wW = width * 0.74;
          const wD = depth * 0.72;
          const wH = 10 + Math.floor(rand() * 4) * 2;
          addBuildingBox('warehouse', wW, wH, wD, cx, 0, cz, true);
          // Pitched industrial roof cap
          addBoxToBucket(trimDarkGeos, wW + 0.6, 0.6, wD + 0.6, cx, wH + 0.3, cz);
          addBoxToBucket(hvacGeos, 3.2, 1.4, 2.4, cx - wW * 0.2, wH + 1.1, cz);
        } else {
          // Outer coastal Dockyard quay blocks: stacked shipping container rows
          this._populateContainerYard(block, rand);
        }
        continue;
      }

      // Downtown, Midtown, or Waterfront sidewalk slab (visual curb with smooth pass-through physics)
      const touchesPlaza = (col === 5 || col === 6) && (row === 5 || row === 6);
      if (touchesPlaza) {
        sidewalkGeos.push(
          createRoundaboutSidewalkGeo(block, CITY_CONFIG.roundaboutOuterRadius + 0.2, sidewalkHeight),
        );
      } else {
        addBoxToBucket(sidewalkGeos, width, sidewalkHeight, depth, cx, sidewalkHeight * 0.5, cz, 0, [3, 3]);
      }

      if (district === 'downtown') {
        // Set back corners slightly for the 4 blocks framing Central Plaza (0,0)
        const inset = touchesPlaza ? 4.5 : 0;
        const shiftX = touchesPlaza ? (col === 5 ? -2.2 : 2.2) : 0;
        const shiftZ = touchesPlaza ? (row === 5 ? -2.2 : 2.2) : 0;

        const baseW = width - 8 - inset;
        const baseD = depth - 8 - inset;
        const bx = cx + shiftX;
        const bz = cz + shiftZ;

        const podiumH = 8 + Math.floor(rand() * 5);
        const towerH = 38 + Math.floor(rand() * 62);
        const hasCrown = rand() > 0.35;
        const crownH = hasCrown ? 10 + Math.floor(rand() * 14) : 0;

        // Podium + Main Skyscraper Tower (both register clean colliders; podium collider covers footprint)
        addBuildingBox('skyscraper', baseW, podiumH, baseD, bx, sidewalkHeight, bz, true);
        const towerW = baseW * (0.72 + rand() * 0.12);
        const towerD = baseD * (0.72 + rand() * 0.12);
        addBuildingBox('skyscraper', towerW, towerH, towerD, bx, sidewalkHeight + podiumH, bz, false);

        const roofY = sidewalkHeight + podiumH + towerH;
        if (hasCrown) {
          const crownW = towerW * 0.65;
          const crownD = towerD * 0.65;
          addBuildingBox('skyscraper', crownW, crownH, crownD, bx, roofY, bz, false);

          // Glowing rooftop beacon trim
          const neonColor = rand() > 0.5 ? 0x2de2e6 : 0x38bdf8;
          if (!neonBuckets.has(neonColor)) neonBuckets.set(neonColor, []);
          addBoxToBucket(neonBuckets.get(neonColor), crownW + 0.3, 0.55, crownD + 0.3, bx, roofY + crownH - 0.5, bz);
          addBoxToBucket(trimDarkGeos, crownW + 0.4, 0.5, crownD + 0.4, bx, roofY + crownH + 0.25, bz);
        } else {
          // Flat skyscraper roof with helipad or HVAC units
          addBoxToBucket(trimDarkGeos, towerW + 0.4, 0.6, towerD + 0.4, bx, roofY + 0.3, bz);
          if (rand() > 0.45) {
            addPlaneToBucket(helipadGeos, Math.min(towerW, towerD) * 0.72, Math.min(towerW, towerD) * 0.72, bx, roofY + 0.64, bz);
          } else {
            addBoxToBucket(hvacGeos, 3.8, 1.8, 3.0, bx - 2.5, roofY + 1.5, bz + 2.0);
            addBoxToBucket(hvacGeos, 2.6, 1.4, 2.4, bx + 3.2, roofY + 1.3, bz - 2.4);
          }
        }
      } else if (district === 'midtown') {
        // 2-building commercial plot with storefront awnings and neon signs
        const splitHorizontal = (col + row) % 2 === 0;
        const awningPalette = [0xe11d48, 0x0d9488, 0xd97706, 0x2563eb];
        const neonPalette = [0x2de2e6, 0xf472b6, 0xfacc15, 0xfb923c];

        for (let b = 0; b < 2; b += 1) {
          const offset = b === 0 ? -0.24 : 0.24;
          const bw = splitHorizontal ? width - 9 : width * 0.42;
          const bd = splitHorizontal ? depth * 0.41 : depth - 9;
          const bx = splitHorizontal ? cx : cx + width * offset;
          const bz = splitHorizontal ? cz + depth * offset : cz;
          const bh = 13 + Math.floor(rand() * 19);

          addBuildingBox('midtown', bw, bh, bd, bx, sidewalkHeight, bz, true);
          addBoxToBucket(trimDarkGeos, bw + 0.35, 0.45, bd + 0.35, bx, sidewalkHeight + bh + 0.22, bz);
          addBoxToBucket(hvacGeos, 2.2, 1.0, 1.8, bx, sidewalkHeight + bh + 0.95, bz);

          // Storefront awning facing street
          const awColor = awningPalette[(col + row + b) % awningPalette.length];
          if (!awningColorBuckets.has(awColor)) awningColorBuckets.set(awColor, []);
          const awY = sidewalkHeight + 3.6;
          if (splitHorizontal) {
            const zDir = b === 0 ? -1 : 1;
            addBoxToBucket(awningColorBuckets.get(awColor), bw * 0.72, 0.35, 1.8, bx, awY, bz + zDir * (bd * 0.5 + 0.8));
          } else {
            const xDir = b === 0 ? -1 : 1;
            addBoxToBucket(awningColorBuckets.get(awColor), 1.8, 0.35, bd * 0.72, bx + xDir * (bw * 0.5 + 0.8), awY, bz);
          }

          // Glowing neon billboard sign on ~55% of midtown buildings
          if (rand() > 0.45) {
            const nCol = neonPalette[Math.floor(rand() * neonPalette.length)];
            if (!neonBuckets.has(nCol)) neonBuckets.set(nCol, []);
            addBoxToBucket(
              neonBuckets.get(nCol),
              Math.min(bw * 0.6, 8.5),
              1.6,
              0.32,
              bx,
              sidewalkHeight + bh * 0.65,
              bz + (splitHorizontal ? (b === 0 ? -bd * 0.5 - 0.2 : bd * 0.5 + 0.2) : 0),
              splitHorizontal ? 0 : Math.PI * 0.5,
            );
          }
        }
      } else {
        // Waterfront modern low-rise coastal residences + palm trees
        const bw = width - 10;
        const bd = depth - 10;
        const bh = 9 + Math.floor(rand() * 11);
        addBuildingBox('residential', bw, bh, bd, cx, sidewalkHeight, cz, true);
        // Penthouse setback
        addBuildingBox('residential', bw * 0.56, 3.6, bd * 0.56, cx, sidewalkHeight + bh, cz, false);
        addBoxToBucket(trimLightGeos, bw + 0.4, 0.35, bd + 0.4, cx, sidewalkHeight + bh + 0.18, cz);

        // Coastal palm trees along sidewalk edge
        this.palmPositions.push({ x: cx - width * 0.42, y: sidewalkHeight, z: cz - depth * 0.42 });
        this.palmPositions.push({ x: cx + width * 0.42, y: sidewalkHeight, z: cz + depth * 0.42 });
      }
    }

    // Add trees inside unified Central Park Meadow (avoiding central walkways & fountain)
    for (let i = 0; i < 40; i += 1) {
      const qx = (i % 2 === 0 ? -1 : 1) * (11 + rand() * (pm.width * 0.5 - 15));
      const qz = (i % 4 < 2 ? -1 : 1) * (11 + rand() * (pm.depth * 0.5 - 15));
      const tx = pm.cx + qx;
      const tz = pm.cz + qz;
      this.treePositions.push({ x: tx, y: sidewalkHeight, z: tz, scale: 0.85 + rand() * 0.55 });
    }
    // Park benches along Central Park cross paths
    for (const d of [-28, -16, 16, 28]) {
      this.benchTransforms.push({ x: pm.cx - 3.2, y: sidewalkHeight, z: pm.cz + d, ry: Math.PI * 0.5 });
      this.benchTransforms.push({ x: pm.cx + 3.2, y: sidewalkHeight, z: pm.cz + d, ry: -Math.PI * 0.5 });
      this.benchTransforms.push({ x: pm.cx + d, y: sidewalkHeight, z: pm.cz - 3.2, ry: 0 });
    }

    // Add stacked shipping containers inside unified Dockyard Yard (forming a gap jump tunnel & chicane)
    const cyYard = this.graph.dockyardYard;
    // Center 1-high container bridge between the twin opposing launch ramps, flanked by 2-high stacks
    this.containerSpecs.push({ x: cyYard.cx - 16, y: 0, z: cyYard.cz, ry: Math.PI * 0.5, colorIdx: 0 });
    this.containerSpecs.push({ x: cyYard.cx - 24, y: 0, z: cyYard.cz, ry: Math.PI * 0.5, colorIdx: 1 });
    this.containerSpecs.push({ x: cyYard.cx - 24, y: 2.6, z: cyYard.cz, ry: Math.PI * 0.5, colorIdx: 4 });
    this.containerSpecs.push({ x: cyYard.cx - 8, y: 0, z: cyYard.cz, ry: Math.PI * 0.5, colorIdx: 2 });
    this.containerSpecs.push({ x: cyYard.cx - 8, y: 2.6, z: cyYard.cz, ry: Math.PI * 0.5, colorIdx: 3 });
    // Side stunt/drift chicane containers
    this.containerSpecs.push({ x: cyYard.cx + 12, y: 0, z: cyYard.cz - 32, ry: 0, colorIdx: 2 });
    this.containerSpecs.push({ x: cyYard.cx + 12, y: 0, z: cyYard.cz - 28.8, ry: 0, colorIdx: 3 });
    this.containerSpecs.push({ x: cyYard.cx + 12, y: 2.6, z: cyYard.cz - 30.4, ry: 0, colorIdx: 4 });
    this.containerSpecs.push({ x: cyYard.cx - 34, y: 0, z: cyYard.cz + 26, ry: 0.3, colorIdx: 1 });

    // Merge all static architectural & terrain buckets into minimal draw calls
    const finalizeMerged = (geos, mat, castShadow = true) => {
      if (!geos.length) return null;
      const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.root.add(mesh);
      return mesh;
    };

    finalizeMerged(
      sidewalkGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getSidewalkTexture(), roughness: 0.85 }),
      false,
    );
    finalizeMerged(
      parkGrassGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getParkGrassTexture(), roughness: 0.92 }),
      false,
    );
    finalizeMerged(
      parkPathGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getParkPathTexture(), roughness: 0.85 }),
      false,
    );
    finalizeMerged(
      dockyardSlabGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getDockyardTexture(), roughness: 0.88 }),
      false,
    );
    finalizeMerged(
      trimDarkGeos,
      new THREE.MeshStandardMaterial({ color: 0x262d38, roughness: 0.6, metalness: 0.35 }),
    );
    finalizeMerged(
      trimLightGeos,
      new THREE.MeshStandardMaterial({ color: 0xdbe2ec, roughness: 0.5 }),
    );
    finalizeMerged(
      hvacGeos,
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.55, metalness: 0.4 }),
    );
    finalizeMerged(
      helipadGeos,
      new THREE.MeshStandardMaterial({ map: this.textures.getHelipadTexture(), roughness: 0.78 }),
      false,
    );

    for (const [colorHex, geos] of awningColorBuckets.entries()) {
      finalizeMerged(geos, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.6 }));
    }

    for (const [colorHex, geos] of neonBuckets.entries()) {
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 1.4,
        roughness: 0.2,
      });
      this.neonMaterials.push(mat);
      finalizeMerged(geos, mat, false);
    }

    // Build 4 architectural facade meshes with emissive night window masks
    const facadeConfigs = {
      skyscraper: { roughness: 0.22, metalness: 0.65, emissiveColor: 0xeef6ff, dayEmissive: 0.08 },
      midtown: { roughness: 0.72, metalness: 0.1, emissiveColor: 0xffe4b5, dayEmissive: 0.08 },
      residential: { roughness: 0.62, metalness: 0.12, emissiveColor: 0xffedd5, dayEmissive: 0.06 },
      warehouse: { roughness: 0.58, metalness: 0.42, emissiveColor: 0xfef08a, dayEmissive: 0.06 },
    };

    for (const [kind, geos] of Object.entries(facadeBuckets)) {
      if (!geos.length) continue;
      const tex = this.textures.getFacadeTextures(kind);
      const cfg = facadeConfigs[kind];
      const mat = new THREE.MeshStandardMaterial({
        map: tex.map,
        emissiveMap: tex.emissiveMap,
        emissive: cfg.emissiveColor,
        emissiveIntensity: cfg.dayEmissive,
        roughness: cfg.roughness,
        metalness: cfg.metalness,
      });
      this.nightWindowMaterials.push(mat);
      finalizeMerged(geos, mat, true);
    }

    // Coastal rim sidewalk curb around outside of ring road is already built in _buildIslandAndOcean;
    // register guard line info cleanly
    void cornerRadius;
    void ringRoadWidth;
    void cityHalfSize;
  }

  _buildCornerBlock(block, dockyardSlabGeos, parkGrassGeos, sidewalkHeight) {
    const { col, row, district } = block;
    const { cityHalfSize, cornerRadius, ringRoadWidth } = CITY_CONFIG;
    const arcOffset = cityHalfSize - cornerRadius; // 260
    const innerR = cornerRadius - ringRoadWidth * 0.5; // 43

    const cx = col === 0 ? -arcOffset : arcOffset;
    const cz = row === 0 ? -arcOffset : arcOffset;
    const xInner = col === 0 ? block.xEast : block.xWest;
    const zInner = row === 0 ? block.zSouth : block.zNorth;

    // Quarter sector trimmed neatly to inner curb arc (R = 43m)
    const startA =
      col === 0 && row === 0
        ? Math.PI
        : col === 11 && row === 0
          ? Math.PI * 1.5
          : col === 11 && row === 11
            ? 0
            : Math.PI * 0.5;

    const insetAngle = Math.asin(6 / innerR);
    const sector = createCornerSectorGeo(
      cx,
      cz,
      xInner,
      zInner,
      innerR,
      startA + insetAngle,
      startA + Math.PI * 0.5 - insetAngle,
      14,
      district === 'dockyard' ? 0.014 : sidewalkHeight,
    );

    if (district === 'dockyard') {
      dockyardSlabGeos.push(sector);
    } else {
      parkGrassGeos.push(sector);
      const px = (cx + xInner) * 0.5 + (col === 0 ? -10 : 10);
      const pz = (cz + zInner) * 0.5 + (row === 0 ? -10 : 10);
      this.palmPositions.push({ x: px, y: sidewalkHeight, z: pz });
    }
  }

  _populateParkTrees(block, rand) {
    for (let i = 0; i < 4; i += 1) {
      const sx = i % 2 === 0 ? -1 : 1;
      const sz = i < 2 ? -1 : 1;
      const tx = block.cx + sx * (8 + rand() * (block.width * 0.5 - 11));
      const tz = block.cz + sz * (8 + rand() * (block.depth * 0.5 - 11));
      this.treePositions.push({ x: tx, y: CITY_CONFIG.sidewalkHeight, z: tz, scale: 0.8 + rand() * 0.5 });
    }
  }

  _populateContainerYard(block, rand) {
    const colors = 5;
    const count = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < count; i += 1) {
      const cx = block.cx + (i - 0.5) * 9.5;
      const cz = block.cz + (rand() - 0.5) * 8;
      const ry = rand() > 0.5 ? 0 : Math.PI * 0.5;
      const cIdx = Math.floor(rand() * colors);
      this.containerSpecs.push({ x: cx, y: 0, z: cz, ry, colorIdx: cIdx });
      if (rand() > 0.55) {
        this.containerSpecs.push({ x: cx, y: 2.6, z: cz, ry, colorIdx: (cIdx + 2) % colors });
      }
    }
  }

  _buildDockyardRamps() {
    const rampTex = this.textures.getRampTexture();
    const rampDeckMat = new THREE.MeshStandardMaterial({ map: rampTex, roughness: 0.65, metalness: 0.15 });
    const rampSideMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.72, metalness: 0.2 });

    for (const ramp of this.graph.dockyardRamps) {
      const hw = ramp.width * 0.5;
      const hl = ramp.length * 0.5;
      const shape = new THREE.Shape();
      shape.moveTo(-hl, 0);
      shape.lineTo(hl, 0);
      shape.lineTo(hl, ramp.height);
      shape.closePath();

      const geo = new THREE.ExtrudeGeometry(shape, { depth: ramp.width, bevelEnabled: false });
      geo.translate(0, 0, -hw);
      geo.rotateY(Math.PI * 0.5);
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, [rampSideMat, rampDeckMat]);
      mesh.position.set(ramp.x, 0, ramp.z);
      mesh.rotation.y = ramp.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);

      this.physics.createStaticRamp(
        { x: ramp.x, y: 0, z: ramp.z },
        { width: ramp.width, height: ramp.height, length: ramp.length },
        ramp.yaw,
        { friction: 0.92 },
      );
    }
  }

  _buildInstancedProps() {
    const dummy = new THREE.Object3D();

    // 1. Streetlamps along boulevards, streets, and expressway
    const lampPositions = [];
    for (const seg of this.graph.segments) {
      const isMajor = seg.type === 'boulevard' || seg.type === 'expressway';
      if (!isMajor && seg.segIdx % 2 !== 0) continue;
      const offset = seg.width * 0.5 + 0.9;
      if (seg.axis === 'ns') {
        lampPositions.push({ x: seg.x - offset, z: seg.z, ry: Math.PI * 0.5 });
        lampPositions.push({ x: seg.x + offset, z: seg.z, ry: -Math.PI * 0.5 });
      } else {
        lampPositions.push({ x: seg.x, z: seg.z - offset, ry: 0 });
        lampPositions.push({ x: seg.x, z: seg.z + offset, ry: Math.PI });
      }
    }

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.72, roughness: 0.32 });
    this.lampGlowMaterial = new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xfde68a,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    });

    if (lampPositions.length) {
      const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 6.2, 8);
      const armGeo = new THREE.BoxGeometry(0.1, 0.1, 1.5);
      const headGeo = new THREE.BoxGeometry(0.32, 0.1, 0.55);

      const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampPositions.length);
      const arms = new THREE.InstancedMesh(armGeo, poleMat, lampPositions.length);
      const heads = new THREE.InstancedMesh(headGeo, this.lampGlowMaterial, lampPositions.length);
      poles.castShadow = true;

      lampPositions.forEach((lp, i) => {
        dummy.position.set(lp.x, 3.1, lp.z);
        dummy.rotation.set(0, lp.ry, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);

        const fwdX = Math.sin(lp.ry);
        const fwdZ = Math.cos(lp.ry);
        dummy.position.set(lp.x + fwdX * 0.65, 6.15, lp.z + fwdZ * 0.65);
        dummy.updateMatrix();
        arms.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.x + fwdX * 1.25, 6.08, lp.z + fwdZ * 1.25);
        dummy.updateMatrix();
        heads.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(poles, arms, heads);
    }

    // 2. Traffic Signal Poles at major non-roundabout boulevard & midtown crossings
    const signalPositions = [];
    for (const inter of this.graph.intersections) {
      if (inter.isRoundabout || inter.isExpressway) continue;
      if (!inter.isBoulevard && (inter.gx + inter.gz) % 2 !== 0) continue;
      const ox = inter.widthX * 0.5 + 1.0;
      const oz = inter.widthZ * 0.5 + 1.0;
      signalPositions.push({ x: inter.x - ox, z: inter.z - oz, ry: 0 });
      signalPositions.push({ x: inter.x + ox, z: inter.z + oz, ry: Math.PI });
    }

    if (signalPositions.length) {
      const sigPoleGeo = new THREE.CylinderGeometry(0.09, 0.12, 5.4, 8);
      const sigArmGeo = new THREE.BoxGeometry(2.8, 0.1, 0.1);
      const sigBoxGeo = new THREE.BoxGeometry(0.32, 0.85, 0.28);

      const sigPoles = new THREE.InstancedMesh(sigPoleGeo, poleMat, signalPositions.length);
      const sigArms = new THREE.InstancedMesh(sigArmGeo, poleMat, signalPositions.length);
      const sigHeads = new THREE.InstancedMesh(
        sigBoxGeo,
        new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: 0x22c55e, emissiveIntensity: 0.45 }),
        signalPositions.length,
      );

      signalPositions.forEach((sp, i) => {
        dummy.position.set(sp.x, 2.7, sp.z);
        dummy.rotation.set(0, sp.ry, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        sigPoles.setMatrixAt(i, dummy.matrix);

        const rx = Math.cos(sp.ry);
        const rz = -Math.sin(sp.ry);
        dummy.position.set(sp.x + rx * 1.25, 5.2, sp.z + rz * 1.25);
        dummy.updateMatrix();
        sigArms.setMatrixAt(i, dummy.matrix);

        dummy.position.set(sp.x + rx * 2.1, 4.95, sp.z + rz * 2.1);
        dummy.updateMatrix();
        sigHeads.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(sigPoles, sigArms, sigHeads);
    }

    // 3. Instanced Park Trees (trunk + lush 2-tier foliage) + Solid Trunk Colliders
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x2e7d32, roughness: 0.85 });

    if (this.treePositions.length) {
      const tGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.8, 7);
      const c1Geo = new THREE.DodecahedronGeometry(2.05, 1);
      const c2Geo = new THREE.DodecahedronGeometry(1.45, 1);

      const trunks = new THREE.InstancedMesh(tGeo, trunkMat, this.treePositions.length);
      const crown1 = new THREE.InstancedMesh(c1Geo, leafMat, this.treePositions.length);
      const crown2 = new THREE.InstancedMesh(c2Geo, leafMat, this.treePositions.length);
      trunks.castShadow = true;
      crown1.castShadow = true;
      crown1.receiveShadow = true;
      crown2.castShadow = true;

      this.treePositions.forEach((tp, i) => {
        const s = tp.scale || 1;
        dummy.position.set(tp.x, tp.y + 1.4 * s, tp.z);
        dummy.rotation.set(0, i * 1.1, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tp.x, tp.y + 3.4 * s, tp.z);
        dummy.updateMatrix();
        crown1.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tp.x + 0.35 * s, tp.y + 4.7 * s, tp.z - 0.25 * s);
        dummy.updateMatrix();
        crown2.setMatrixAt(i, dummy.matrix);

        this.physics.createStaticCuboid(
          { x: tp.x, y: tp.y + 1.4 * s, z: tp.z },
          { x: 0.32 * s, y: 1.4 * s, z: 0.32 * s },
          { friction: 0.2 },
        );
      });
      this.root.add(trunks, crown1, crown2);
    }

    // 4. Instanced Coastal Palm Trees
    if (this.palmPositions.length) {
      const pTrunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 5.2, 7);
      const pCrownGeo = new THREE.ConeGeometry(2.2, 1.35, 7);
      const pTrunks = new THREE.InstancedMesh(pTrunkGeo, trunkMat, this.palmPositions.length);
      const pCrowns = new THREE.InstancedMesh(
        pCrownGeo,
        new THREE.MeshStandardMaterial({ color: 0x3b8c42, roughness: 0.8 }),
        this.palmPositions.length,
      );
      pTrunks.castShadow = true;
      pCrowns.castShadow = true;

      this.palmPositions.forEach((pp, i) => {
        dummy.position.set(pp.x, pp.y + 2.6, pp.z);
        dummy.rotation.set(0.05, i * 1.3, 0.04);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pTrunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(pp.x + 0.15, pp.y + 5.2, pp.z + 0.15);
        dummy.rotation.set(0, i * 0.9, 0);
        dummy.updateMatrix();
        pCrowns.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(pTrunks, pCrowns);
    }

    // 5. Instanced Park Benches
    if (this.benchTransforms.length) {
      const bGeo = new THREE.BoxGeometry(2.0, 0.55, 0.7);
      const bMesh = new THREE.InstancedMesh(
        bGeo,
        new THREE.MeshStandardMaterial({ color: 0x784b2a, roughness: 0.78 }),
        this.benchTransforms.length,
      );
      bMesh.castShadow = true;
      this.benchTransforms.forEach((bt, i) => {
        dummy.position.set(bt.x, bt.y + 0.28, bt.z);
        dummy.rotation.set(0, bt.ry, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bMesh.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(bMesh);
    }

    // 6. Instanced Bollards around Central Plaza & Dockyard Ramps
    const bollardPts = [];
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      bollardPts.push({ x: Math.cos(a) * 10.2, y: 0.28, z: Math.sin(a) * 10.2 });
    }
    const dy = this.graph.dockyardYard;
    for (let i = 0; i < 8; i += 1) {
      bollardPts.push({ x: dy.xMin + 2 + i * 12, y: 0, z: dy.zMin + 1.5 });
      bollardPts.push({ x: dy.xMin + 2 + i * 12, y: 0, z: dy.zMax - 1.5 });
    }
    const bollardMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.16, 0.18, 0.9, 10),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4, metalness: 0.45 }),
      bollardPts.length,
    );
    bollardMesh.castShadow = true;
    bollardPts.forEach((bp, i) => {
      dummy.position.set(bp.x, bp.y + 0.45, bp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardMesh.setMatrixAt(i, dummy.matrix);
    });
    this.root.add(bollardMesh);

    // 7. Instanced Coastal Ring Road Guardrails
    const guardSegments = [];
    const { cityHalfSize, cornerRadius, ringRoadWidth } = CITY_CONFIG;
    const straightLimit = cityHalfSize - cornerRadius; // 260
    const guardOffset = cityHalfSize + ringRoadWidth * 0.5 + 0.4; // 321.4
    const segStep = 6.5;

    for (let p = -straightLimit + segStep * 0.5; p < straightLimit; p += segStep) {
      guardSegments.push({ x: p, z: -guardOffset, ry: 0, len: segStep });
      guardSegments.push({ x: p, z: guardOffset, ry: 0, len: segStep });
      guardSegments.push({ x: -guardOffset, z: p, ry: Math.PI * 0.5, len: segStep });
      guardSegments.push({ x: guardOffset, z: p, ry: Math.PI * 0.5, len: segStep });
    }

    const guardR = cornerRadius + ringRoadWidth * 0.5 + 0.4; // 61.4
    const arcCount = 14;
    for (const arc of this.graph.ringArcs) {
      for (let i = 0; i < arcCount; i += 1) {
        const aMid = arc.startAngle + ((i + 0.5) / arcCount) * (arc.endAngle - arc.startAngle);
        const arcLen = (guardR * Math.PI * 0.5) / arcCount;
        guardSegments.push({
          x: arc.cx + Math.cos(aMid) * guardR,
          z: arc.cz + Math.sin(aMid) * guardR,
          ry: -aMid + Math.PI * 0.5,
          len: arcLen * 1.06,
        });
      }
    }

    const railMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.7, roughness: 0.35 });
    const railBeam = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.34, 0.16), railMat, guardSegments.length);
    const railPost = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.85, 0.14), poleMat, guardSegments.length);
    railBeam.castShadow = true;

    guardSegments.forEach((gs, i) => {
      dummy.position.set(gs.x, 0.62, gs.z);
      dummy.rotation.set(0, gs.ry, 0);
      dummy.scale.set(gs.len, 1, 1);
      dummy.updateMatrix();
      railBeam.setMatrixAt(i, dummy.matrix);

      dummy.position.set(gs.x, 0.42, gs.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      railPost.setMatrixAt(i, dummy.matrix);
    });
    this.root.add(railBeam, railPost);

    // 8. Instanced Dockyard Shipping Containers + Solid Rapier Colliders
    if (this.containerSpecs.length) {
      const cW = 6.2;
      const cH = 2.6;
      const cD = 2.45;
      const cMat = new THREE.MeshStandardMaterial({
        map: this.textures.getContainerTexture(),
        roughness: 0.6,
        metalness: 0.35,
      });
      const containers = new THREE.InstancedMesh(
        new THREE.BoxGeometry(cW, cH, cD),
        cMat,
        this.containerSpecs.length,
      );
      containers.castShadow = true;
      containers.receiveShadow = true;

      const palette = [
        new THREE.Color(0xc2410c),
        new THREE.Color(0x1d4ed8),
        new THREE.Color(0x0f766e),
        new THREE.Color(0xb91c1c),
        new THREE.Color(0xca8a04),
      ];

      this.containerSpecs.forEach((cs, i) => {
        const cy = cs.y + cH * 0.5;
        dummy.position.set(cs.x, cy, cs.z);
        dummy.rotation.set(0, cs.ry, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        containers.setMatrixAt(i, dummy.matrix);
        containers.setColorAt(i, palette[cs.colorIdx % palette.length]);

        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), cs.ry);
        this.physics.createStaticCuboid(
          { x: cs.x, y: cy, z: cs.z },
          { x: cW * 0.5, y: cH * 0.5, z: cD * 0.5 },
          { rotation: q, friction: 0.25 },
        );
      });
      if (containers.instanceColor) containers.instanceColor.needsUpdate = true;
      this.root.add(containers);
    }
  }

  /**
   * Subtle ocean wave & UV drift animation called every frame.
   */
  update(elapsedSec) {
    if (this.oceanTexture) {
      this.oceanTexture.offset.x = elapsedSec * 0.014;
      this.oceanTexture.offset.y = elapsedSec * 0.009;
    }
    if (this.oceanMesh) {
      this.oceanMesh.position.y = -1.65 + Math.sin(elapsedSec * 0.85) * 0.14;
    }
  }
}
