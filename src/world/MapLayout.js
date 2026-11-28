/**
 * Deterministic 12 x 12 block finite island city layout (~624m x 624m).
 * Shared single source of truth for CityBuilder, Minimap (Phase 3), and TrafficManager (Phase 4).
 */

export const CITY_CONFIG = {
  gridCount: 12,
  blockPitch: 52,
  cityHalfSize: 312, // 12 * 52 / 2
  islandHalfSize: 327, // Outer seawall edge beyond ring road
  ringRoadWidth: 18,
  boulevardWidth: 16,
  streetWidth: 12,
  cornerRadius: 52, // Tangent to +/-312 from centers (+/-260, +/-260)
  seawallCornerRadius: 67,
  roundaboutInnerRadius: 10.5,
  roundaboutOuterRadius: 23.5,
  sidewalkHeight: 0.05,
};

export const DISTRICTS = {
  downtown: { id: 'downtown', label: 'DOWNTOWN CORE', color: '#38bdf8' },
  midtown: { id: 'midtown', label: 'MIDTOWN COMMERCIAL', color: '#f472b6' },
  park: { id: 'park', label: 'CENTRAL PARK', color: '#4ade80' },
  waterfront: { id: 'waterfront', label: 'WATERFRONT PROMENADE', color: '#22d3ee' },
  dockyard: { id: 'dockyard', label: 'DOCKYARD STUNT ZONE', color: '#fb923c' },
  expressway: { id: 'expressway', label: 'COASTAL RING EXPRESSWAY', color: '#facc15' },
  plaza: { id: 'plaza', label: 'CENTRAL PLAZA', color: '#a78bfa' },
};

/**
 * Deterministic PRNG for repeatable architectural heights, colors, and prop placement.
 */
export function seededRandom(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function getRoadLineCoord(index) {
  return -CITY_CONFIG.cityHalfSize + index * CITY_CONFIG.blockPitch;
}

export function getRoadLineWidth(index) {
  if (index === 0 || index === CITY_CONFIG.gridCount) {
    return CITY_CONFIG.ringRoadWidth;
  }
  if (index === 6) {
    return CITY_CONFIG.boulevardWidth;
  }
  return CITY_CONFIG.streetWidth;
}

export function getRoadLineType(index) {
  if (index === 0 || index === CITY_CONFIG.gridCount) return 'expressway';
  if (index === 6) return 'boulevard';
  return 'street';
}

export function getBlockDistrict(col, row) {
  if (col >= 8 && row >= 8) return 'dockyard';
  if (
    (col === 0 && row === 0) ||
    (col === 11 && row === 0) ||
    (col === 0 && row === 11)
  ) {
    return 'waterfront';
  }
  if (col >= 2 && col <= 5 && row >= 7 && row <= 9) return 'park';
  if (col >= 4 && col <= 7 && row >= 3 && row <= 6) return 'downtown';
  if ((row >= 10 && col >= 1 && col <= 7) || (col === 0 && row >= 1 && row <= 10)) {
    return 'waterfront';
  }
  return 'midtown';
}

function isCornerBlock(col, row) {
  return (
    (col === 0 && row === 0) ||
    (col === 11 && row === 0) ||
    (col === 0 && row === 11) ||
    (col === 11 && row === 11)
  );
}

/**
 * Checks whether an interior street segment is merged into Central Park or Dockyard open tarmac.
 */
function isSuppressedStreetSegment(axis, lineIdx, segIdx) {
  // Central Park continuous 2x2 lawn across (col 3..4, row 7..8):
  // suppresses NS segment on line 4 across row 7..8? Keep x=-104 street? Actually uniting (col 3..4, row 7..8):
  if (axis === 'ns' && lineIdx === 4 && (segIdx === 7 || segIdx === 8)) return true;
  if (axis === 'ew' && lineIdx === 8 && (segIdx === 3 || segIdx === 4)) return true;

  // Dockyard open 2x2 stunt yard across (col 9..10, row 9..10):
  // suppresses NS line 10 across rows 9..10 and EW line 10 across cols 9..10
  if (axis === 'ns' && lineIdx === 10 && (segIdx === 9 || segIdx === 10)) return true;
  if (axis === 'ew' && lineIdx === 10 && (segIdx === 9 || segIdx === 10)) return true;

  return false;
}

/**
 * Generates and caches the full finite city road graph, blocks, park zones, and dockyard ramps.
 */
let cachedGraph = null;

export function getRoadGraph() {
  if (cachedGraph) return cachedGraph;

  const { gridCount, blockPitch, cityHalfSize, cornerRadius } = CITY_CONFIG;
  const roadLines = [];
  for (let i = 0; i <= gridCount; i += 1) {
    roadLines.push({
      index: i,
      coord: getRoadLineCoord(i),
      width: getRoadLineWidth(i),
      halfWidth: getRoadLineWidth(i) * 0.5,
      type: getRoadLineType(i),
    });
  }

  // Straight road segments (excluding outer corner stubs covered by curved ring arcs)
  const segments = [];
  for (let lineIdx = 0; lineIdx <= gridCount; lineIdx += 1) {
    const line = roadLines[lineIdx];
    const isOuterRing = lineIdx === 0 || lineIdx === gridCount;

    for (let segIdx = 0; segIdx < gridCount; segIdx += 1) {
      if (isOuterRing && (segIdx === 0 || segIdx === gridCount - 1)) {
        continue;
      }

      const startCoord = getRoadLineCoord(segIdx);
      const endCoord = getRoadLineCoord(segIdx + 1);
      const mid = (startCoord + endCoord) * 0.5;

      // North-South segment (runs along Z at fixed X = line.coord)
      if (!isSuppressedStreetSegment('ns', lineIdx, segIdx)) {
        segments.push({
          id: `ns-${lineIdx}-${segIdx}`,
          axis: 'ns',
          lineIdx,
          segIdx,
          type: line.type,
          x: line.coord,
          z: mid,
          width: line.width,
          length: blockPitch,
          start: { x: line.coord, z: startCoord },
          end: { x: line.coord, z: endCoord },
        });
      }

      // East-West segment (runs along X at fixed Z = line.coord)
      if (!isSuppressedStreetSegment('ew', lineIdx, segIdx)) {
        segments.push({
          id: `ew-${lineIdx}-${segIdx}`,
          axis: 'ew',
          lineIdx,
          segIdx,
          type: line.type,
          x: mid,
          z: line.coord,
          width: line.width,
          length: blockPitch,
          start: { x: startCoord, z: line.coord },
          end: { x: endCoord, z: line.coord },
        });
      }
    }
  }

  // 4 sweeping 90-degree corner arcs on the Coastal Ring Expressway
  const arcOffset = cityHalfSize - cornerRadius; // 260
  const ringArcs = [
    { id: 'nw', cx: -arcOffset, cz: -arcOffset, startAngle: Math.PI, endAngle: Math.PI * 1.5 },
    { id: 'ne', cx: arcOffset, cz: -arcOffset, startAngle: Math.PI * 1.5, endAngle: Math.PI * 2 },
    { id: 'se', cx: arcOffset, cz: arcOffset, startAngle: 0, endAngle: Math.PI * 0.5 },
    { id: 'sw', cx: -arcOffset, cz: arcOffset, startAngle: Math.PI * 0.5, endAngle: Math.PI },
  ];

  // Intersections (grid nodes where roads meet)
  const intersections = [];
  for (let gx = 0; gx <= gridCount; gx += 1) {
    for (let gz = 0; gz <= gridCount; gz += 1) {
      // Skip outer corner square points outside curved ring arcs
      if ((gx === 0 || gx === gridCount) && (gz === 0 || gz === gridCount)) {
        continue;
      }
      // Skip suppressed interior crossings inside Central Park & Dockyard open yard
      if (gx === 4 && gz === 8) continue;
      if (gx === 10 && gz === 10) continue;

      const x = getRoadLineCoord(gx);
      const z = getRoadLineCoord(gz);
      const typeX = getRoadLineType(gx);
      const typeZ = getRoadLineType(gz);
      const isRoundabout = gx === 6 && gz === 6;

      intersections.push({
        gx,
        gz,
        x,
        z,
        widthX: getRoadLineWidth(gx),
        widthZ: getRoadLineWidth(gz),
        isExpressway: typeX === 'expressway' || typeZ === 'expressway',
        isBoulevard: typeX === 'boulevard' || typeZ === 'boulevard',
        isRoundabout,
      });
    }
  }

  // 144 Block descriptors
  const blocks = [];
  for (let row = 0; row < gridCount; row += 1) {
    for (let col = 0; col < gridCount; col += 1) {
      const xWest = getRoadLineCoord(col) + getRoadLineWidth(col) * 0.5;
      const xEast = getRoadLineCoord(col + 1) - getRoadLineWidth(col + 1) * 0.5;
      const zNorth = getRoadLineCoord(row) + getRoadLineWidth(row) * 0.5;
      const zSouth = getRoadLineCoord(row + 1) - getRoadLineWidth(row + 1) * 0.5;

      const width = xEast - xWest;
      const depth = zSouth - zNorth;
      const cx = (xWest + xEast) * 0.5;
      const cz = (zNorth + zSouth) * 0.5;

      blocks.push({
        col,
        row,
        district: getBlockDistrict(col, row),
        isCorner: isCornerBlock(col, row),
        xWest,
        xEast,
        zNorth,
        zSouth,
        cx,
        cz,
        width,
        depth,
      });
    }
  }

  // Unified Central Park open meadow (spans blocks col 3..4, row 7..8 -> x in [-150, -58], z in [58, 150])
  const parkMeadow = {
    xMin: getRoadLineCoord(3) + getRoadLineWidth(3) * 0.5,
    xMax: getRoadLineCoord(5) - getRoadLineWidth(5) * 0.5,
    zMin: getRoadLineCoord(7) + getRoadLineWidth(7) * 0.5,
    zMax: getRoadLineCoord(9) - getRoadLineWidth(9) * 0.5,
  };
  parkMeadow.cx = (parkMeadow.xMin + parkMeadow.xMax) * 0.5;
  parkMeadow.cz = (parkMeadow.zMin + parkMeadow.zMax) * 0.5;
  parkMeadow.width = parkMeadow.xMax - parkMeadow.xMin;
  parkMeadow.depth = parkMeadow.zMax - parkMeadow.zMin;

  // Unified Dockyard Stunt & Drift Tarmac Yard (spans blocks col 9..10, row 9..10 -> x in [162, 254], z in [162, 254])
  const dockyardYard = {
    xMin: getRoadLineCoord(9) + getRoadLineWidth(9) * 0.5,
    xMax: getRoadLineCoord(11) - getRoadLineWidth(11) * 0.5,
    zMin: getRoadLineCoord(9) + getRoadLineWidth(9) * 0.5,
    zMax: getRoadLineCoord(11) - getRoadLineWidth(11) * 0.5,
  };
  dockyardYard.cx = (dockyardYard.xMin + dockyardYard.xMax) * 0.5;
  dockyardYard.cz = (dockyardYard.zMin + dockyardYard.zMax) * 0.5;
  dockyardYard.width = dockyardYard.xMax - dockyardYard.xMin;
  dockyardYard.depth = dockyardYard.zMax - dockyardYard.zMin;

  // 3 smooth angled stunt ramps inside the Dockyard Stunt & Drift Yard
  const dockyardRamps = [
    // Twin opposing jump ramps launching across stacked containers
    {
      x: dockyardYard.cx - 16,
      z: dockyardYard.cz + 18,
      width: 11,
      height: 3.1,
      length: 14,
      yaw: 0,
    },
    {
      x: dockyardYard.cx - 16,
      z: dockyardYard.cz - 18,
      width: 11,
      height: 3.1,
      length: 14,
      yaw: Math.PI,
    },
    // Wide high-angle kicker facing South-East drift pad
    {
      x: dockyardYard.cx + 22,
      z: dockyardYard.cz + 16,
      width: 12,
      height: 3.5,
      length: 15,
      yaw: Math.PI * 0.25,
    },
  ];

  // Outer perimeter ring loop waypoints (CCW) for TrafficManager (Phase 4)
  const ringLoopPoints = [];
  const arcSteps = 8;
  // North edge East->West or West->East (let's provide ordered loop corners)
  for (let i = 0; i <= arcSteps; i += 1) {
    const a = Math.PI + (i / arcSteps) * (Math.PI * 0.5);
    ringLoopPoints.push({ x: -arcOffset + Math.cos(a) * cornerRadius, z: -arcOffset + Math.sin(a) * cornerRadius });
  }
  for (let i = 0; i <= arcSteps; i += 1) {
    const a = Math.PI * 1.5 + (i / arcSteps) * (Math.PI * 0.5);
    ringLoopPoints.push({ x: arcOffset + Math.cos(a) * cornerRadius, z: -arcOffset + Math.sin(a) * cornerRadius });
  }
  for (let i = 0; i <= arcSteps; i += 1) {
    const a = (i / arcSteps) * (Math.PI * 0.5);
    ringLoopPoints.push({ x: arcOffset + Math.cos(a) * cornerRadius, z: arcOffset + Math.sin(a) * cornerRadius });
  }
  for (let i = 0; i <= arcSteps; i += 1) {
    const a = Math.PI * 0.5 + (i / arcSteps) * (Math.PI * 0.5);
    ringLoopPoints.push({ x: -arcOffset + Math.cos(a) * cornerRadius, z: arcOffset + Math.sin(a) * cornerRadius });
  }

  cachedGraph = {
    config: CITY_CONFIG,
    roadLines,
    segments,
    ringArcs,
    intersections,
    blocks,
    parkMeadow,
    dockyardYard,
    dockyardRamps,
    ringLoopPoints,
  };

  return cachedGraph;
}

/**
 * Returns the active district metadata for world coordinate (x, z).
 */
export function getDistrictAt(x, z) {
  const distSqCenter = x * x + z * z;
  if (distSqCenter <= 30 * 30) {
    return DISTRICTS.plaza;
  }

  if (Math.abs(x) >= 295 || Math.abs(z) >= 295) {
    return DISTRICTS.expressway;
  }

  const col = Math.max(0, Math.min(CITY_CONFIG.gridCount - 1, Math.floor((x + CITY_CONFIG.cityHalfSize) / CITY_CONFIG.blockPitch)));
  const row = Math.max(0, Math.min(CITY_CONFIG.gridCount - 1, Math.floor((z + CITY_CONFIG.cityHalfSize) / CITY_CONFIG.blockPitch)));

  const districtKey = getBlockDistrict(col, row);
  return DISTRICTS[districtKey] || DISTRICTS.midtown;
}

/**
 * Returns the player's starting position and heading on the South Grand Central Boulevard,
 * looking North (-Z) toward Downtown skyscrapers and the Central Plaza Monument.
 */
export function getSpawnPoint() {
  return {
    position: { x: 4.0, y: 0.5, z: 130.0 },
    yaw: 0,
  };
}
