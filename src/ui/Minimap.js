import { CITY_CONFIG, DISTRICTS, getRoadGraph } from '../world/MapLayout.js';

/**
 * Live 2D top-down canvas minimap generated directly from MapLayout.js's road graph.
 * Pre-renders static city geometry once to an offscreen canvas for fast per-frame updates.
 */
export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.viewSize = 184;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.viewSize * this.dpr;
    this.canvas.height = this.viewSize * this.dpr;

    this.worldSpan = 720; // Covers [-360, +360] including surrounding coastal ocean
    this.mapRes = 720; // 1 px = 1 m on pre-rendered offscreen map
    this.radarViewMeters = 280; // Zoomed neighborhood radar radius

    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.mapRes;
    this.offscreen.height = this.mapRes;
    this._prerenderStaticCity();
  }

  _toMapCoord(worldCoord) {
    return worldCoord + this.worldSpan * 0.5;
  }

  _drawRoundedIslandPath(ctx, halfSize, cornerRadius) {
    const cx = this.worldSpan * 0.5;
    const cz = this.worldSpan * 0.5;
    const x0 = cx - halfSize;
    const z0 = cz - halfSize;
    const x1 = cx + halfSize;
    const z1 = cz + halfSize;

    ctx.beginPath();
    ctx.moveTo(x0 + cornerRadius, z0);
    ctx.lineTo(x1 - cornerRadius, z0);
    ctx.arcTo(x1, z0, x1, z0 + cornerRadius, cornerRadius);
    ctx.lineTo(x1, z1 - cornerRadius);
    ctx.arcTo(x1, z1, x1 - cornerRadius, z1, cornerRadius);
    ctx.lineTo(x0 + cornerRadius, z1);
    ctx.arcTo(x0, z1, x0, z1 - cornerRadius, cornerRadius);
    ctx.lineTo(x0, z0 + cornerRadius);
    ctx.arcTo(x0, z0, x0 + cornerRadius, z0, cornerRadius);
    ctx.closePath();
  }

  _prerenderStaticCity() {
    const ctx = this.offscreen.getContext('2d');
    const graph = getRoadGraph();
    const { islandHalfSize, seawallCornerRadius, cornerRadius, ringRoadWidth, roundaboutOuterRadius, roundaboutInnerRadius } =
      CITY_CONFIG;

    // 1. Ocean backdrop
    ctx.fillStyle = '#071d30';
    ctx.fillRect(0, 0, this.mapRes, this.mapRes);

    // 2. Island landmass silhouette
    this._drawRoundedIslandPath(ctx, islandHalfSize, seawallCornerRadius);
    ctx.fillStyle = '#18202c';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#3b4a5e';
    ctx.stroke();

    // 3. District block footprints
    const districtFills = {
      downtown: '#2a3344',
      midtown: '#222835',
      park: '#1e5435',
      waterfront: '#213647',
      dockyard: '#2d333d',
    };

    for (const block of graph.blocks) {
      if (block.col >= 3 && block.col <= 4 && block.row >= 7 && block.row <= 8) continue;
      if (block.col >= 9 && block.col <= 10 && block.row >= 9 && block.row <= 10) continue;
      if (block.isCorner) continue;

      ctx.fillStyle = districtFills[block.district] || '#222835';
      ctx.fillRect(
        this._toMapCoord(block.xWest),
        this._toMapCoord(block.zNorth),
        block.width,
        block.depth,
      );
    }

    // Unified Central Park Meadow + Fountain
    const pm = graph.parkMeadow;
    ctx.fillStyle = districtFills.park;
    ctx.fillRect(this._toMapCoord(pm.xMin), this._toMapCoord(pm.zMin), pm.width, pm.depth);
    ctx.fillStyle = '#8b877c';
    ctx.fillRect(this._toMapCoord(pm.cx - 2), this._toMapCoord(pm.zMin + 2), 4, pm.depth - 4);
    ctx.fillRect(this._toMapCoord(pm.xMin + 2), this._toMapCoord(pm.cz - 2), pm.width - 4, 4);
    ctx.fillStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.arc(this._toMapCoord(pm.cx), this._toMapCoord(pm.cz), 6.5, 0, Math.PI * 2);
    ctx.fill();

    // Unified Dockyard Open Yard + Stunt Ramp Markers
    const dy = graph.dockyardYard;
    ctx.fillStyle = '#2d343e';
    ctx.fillRect(this._toMapCoord(dy.xMin), this._toMapCoord(dy.zMin), dy.width, dy.depth);
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(this._toMapCoord(dy.cx + 18), this._toMapCoord(dy.cz - 16), 16, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f59e0b';
    for (const ramp of graph.dockyardRamps) {
      ctx.save();
      ctx.translate(this._toMapCoord(ramp.x), this._toMapCoord(ramp.z));
      ctx.rotate(-ramp.yaw);
      ctx.fillRect(-ramp.width * 0.5, -ramp.length * 0.5, ramp.width, ramp.length);
      ctx.restore();
    }

    // 4. Straight Road Segments
    for (const seg of graph.segments) {
      ctx.fillStyle = seg.type === 'expressway' ? '#475569' : seg.type === 'boulevard' ? '#3b4658' : '#313a49';
      if (seg.axis === 'ns') {
        ctx.fillRect(
          this._toMapCoord(seg.x - seg.width * 0.5),
          this._toMapCoord(seg.z - seg.length * 0.5),
          seg.width,
          seg.length,
        );
      } else {
        ctx.fillRect(
          this._toMapCoord(seg.x - seg.length * 0.5),
          this._toMapCoord(seg.z - seg.width * 0.5),
          seg.length,
          seg.width,
        );
      }
    }

    // 5. Curved Coastal Ring Road Arcs
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = ringRoadWidth;
    for (const arc of graph.ringArcs) {
      ctx.beginPath();
      ctx.arc(this._toMapCoord(arc.cx), this._toMapCoord(arc.cz), cornerRadius, arc.startAngle, arc.endAngle);
      ctx.stroke();
    }

    // 6. Intersections & Central Plaza Roundabout
    for (const inter of graph.intersections) {
      if (inter.isRoundabout) continue;
      ctx.fillStyle = inter.isExpressway ? '#475569' : inter.isBoulevard ? '#3b4658' : '#313a49';
      ctx.fillRect(
        this._toMapCoord(inter.x - inter.widthX * 0.5),
        this._toMapCoord(inter.z - inter.widthZ * 0.5),
        inter.widthX,
        inter.widthZ,
      );
    }

    // Central Plaza Roundabout ring + monument island
    const center = this._toMapCoord(0);
    ctx.strokeStyle = '#3b4658';
    ctx.lineWidth = roundaboutOuterRadius - roundaboutInnerRadius;
    ctx.beginPath();
    ctx.arc(center, center, (roundaboutOuterRadius + roundaboutInnerRadius) * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#1e5435';
    ctx.beginPath();
    ctx.arc(center, center, roundaboutInnerRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = DISTRICTS.plaza.color;
    ctx.beginPath();
    ctx.arc(center, center, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Renders the live player-centered minimap with heading arrow, optional parked vehicle marker,
   * and optional traffic blips.
   */
  render(playerPos, playerHeadingYaw, { vehiclePos = null, trafficBlips = null } = {}) {
    const ctx = this.ctx;
    const size = this.viewSize;
    const scale = size / this.radarViewMeters;
    const halfView = size * 0.5;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, size, size);

    // Background ocean fill
    ctx.fillStyle = '#071d30';
    ctx.fillRect(0, 0, size, size);

    // Draw pre-rendered city map shifted so playerPos sits at radar center (North-up)
    const mapX = this._toMapCoord(playerPos.x);
    const mapZ = this._toMapCoord(playerPos.z);
    const srcHalf = this.radarViewMeters * 0.5;

    ctx.drawImage(
      this.offscreen,
      mapX - srcHalf,
      mapZ - srcHalf,
      this.radarViewMeters,
      this.radarViewMeters,
      0,
      0,
      size,
      size,
    );

    // Subtle radar grid crosshairs
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(halfView, halfView, size * 0.28, 0, Math.PI * 2);
    ctx.stroke();

    // Parked car icon when player is on foot
    if (vehiclePos) {
      const vx = halfView + (vehiclePos.x - playerPos.x) * scale;
      const vz = halfView + (vehiclePos.z - playerPos.z) * scale;
      if (vx >= 6 && vx <= size - 6 && vz >= 6 && vz <= size - 6) {
        ctx.fillStyle = '#facc15';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(vx, vz, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // AI traffic blips (populated in Phase 4)
    if (trafficBlips && trafficBlips.length) {
      ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
      for (let i = 0; i < trafficBlips.length; i += 1) {
        const b = trafficBlips[i];
        const bx = halfView + (b.x - playerPos.x) * scale;
        const bz = halfView + (b.z - playerPos.z) * scale;
        if (bx < 4 || bx > size - 4 || bz < 4 || bz > size - 4) continue;
        ctx.beginPath();
        ctx.arc(bx, bz, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Crisp player heading arrow (Note: yaw = 0 faces North = -Z = Up (-Y on canvas))
    ctx.save();
    ctx.translate(halfView, halfView);
    ctx.rotate(-playerHeadingYaw);

    ctx.fillStyle = '#2de2e6';
    ctx.strokeStyle = '#090d14';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -8.5);
    ctx.lineTo(6.2, 6.5);
    ctx.lineTo(0, 3.2);
    ctx.lineTo(-6.2, 6.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Subtle North indicator badge
    ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
    ctx.fillRect(halfView - 10, 4, 20, 14);
    ctx.fillStyle = '#2de2e6';
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', halfView, 11.5);

    ctx.restore();
  }
}
