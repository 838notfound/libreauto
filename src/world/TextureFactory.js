import * as THREE from 'three';
import { seededRandom } from './MapLayout.js';

/**
 * Procedural cached CanvasTexture factory for roads, sidewalks, park surfaces,
 * ocean water, and 4 architectural facade sets with matching night emissive masks.
 */
export class TextureFactory {
  constructor(renderer) {
    this.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.cache = new Map();
  }

  _makeTexture(key, width, height, drawFn, { repeat = [1, 1], srgb = true } = {}) {
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    drawFn(ctx, width, height);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = this.maxAnisotropy;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;

    this.cache.set(key, tex);
    return tex;
  }

  _addAsphaltNoise(ctx, w, h, seed = 17, base = 34, spread = 18, count = 4500) {
    const rand = seededRandom(seed);
    for (let i = 0; i < count; i += 1) {
      const x = rand() * w;
      const y = rand() * h;
      const v = Math.floor(base + rand() * spread);
      ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v + 5})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }

  getRoadTexture(kind) {
    if (kind === 'boulevard') {
      return this._makeTexture('road-boulevard', 512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#20242c';
        ctx.fillRect(0, 0, w, h);
        this._addAsphaltNoise(ctx, w, h, 101, 24, 18, 5200);

        // Edge shoulder lines
        ctx.fillStyle = 'rgba(235, 240, 248, 0.72)';
        ctx.fillRect(14, 0, 5, h);
        ctx.fillRect(w - 19, 0, 5, h);

        // Double yellow center divider
        ctx.fillStyle = '#f5b82e';
        ctx.fillRect(w * 0.5 - 8, 0, 5, h);
        ctx.fillRect(w * 0.5 + 3, 0, 5, h);

        // Dashed lane markings for 4-lane boulevard
        ctx.fillStyle = 'rgba(235, 240, 248, 0.65)';
        for (let y = 16; y < h; y += 64) {
          ctx.fillRect(w * 0.25 - 2, y, 4, 34);
          ctx.fillRect(w * 0.75 - 2, y, 4, 34);
        }
      });
    }

    if (kind === 'expressway') {
      return this._makeTexture('road-expressway', 512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#1c2028';
        ctx.fillRect(0, 0, w, h);
        this._addAsphaltNoise(ctx, w, h, 202, 20, 18, 5500);

        // Crisp highway edge lines
        ctx.fillStyle = 'rgba(244, 247, 252, 0.8)';
        ctx.fillRect(18, 0, 6, h);
        ctx.fillRect(w - 24, 0, 6, h);

        // Double yellow median
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(w * 0.5 - 9, 0, 6, h);
        ctx.fillRect(w * 0.5 + 3, 0, 6, h);

        // Dashed lane dividers
        ctx.fillStyle = 'rgba(244, 247, 252, 0.72)';
        for (let y = 12; y < h; y += 64) {
          ctx.fillRect(w * 0.26 - 2, y, 4, 36);
          ctx.fillRect(w * 0.74 - 2, y, 4, 36);
        }
      });
    }

    if (kind === 'intersection') {
      return this._makeTexture('road-intersection', 256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#20242c';
        ctx.fillRect(0, 0, w, h);
        this._addAsphaltNoise(ctx, w, h, 303, 24, 16, 2200);
      });
    }

    if (kind === 'crosswalk') {
      return this._makeTexture('road-crosswalk', 256, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(236, 242, 248, 0.86)';
        const stripes = 7;
        const step = w / (stripes * 2);
        for (let i = 0; i < stripes; i += 1) {
          ctx.fillRect(step * (i * 2 + 0.45), 14, step * 1.05, h - 28);
        }
      });
    }

    // Standard 2-lane street
    return this._makeTexture('road-street', 256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#242932';
      ctx.fillRect(0, 0, w, h);
      this._addAsphaltNoise(ctx, w, h, 404, 28, 18, 2800);

      // Subtle edge lines
      ctx.fillStyle = 'rgba(220, 228, 238, 0.45)';
      ctx.fillRect(10, 0, 3, h);
      ctx.fillRect(w - 13, 0, 3, h);

      // Center dashed line
      ctx.fillStyle = '#f5c242';
      for (let y = 10; y < h; y += 64) {
        ctx.fillRect(w * 0.5 - 3, y, 6, 34);
      }
    });
  }

  getSidewalkTexture() {
    return this._makeTexture(
      'sidewalk',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#8b93a0';
        ctx.fillRect(0, 0, w, h);

        const rand = seededRandom(505);
        for (let i = 0; i < 2400; i += 1) {
          const v = 122 + Math.floor(rand() * 28);
          ctx.fillStyle = `rgb(${v}, ${v + 3}, ${v + 8})`;
          ctx.fillRect(rand() * w, rand() * h, 2, 2);
        }

        // Paver grid seams
        ctx.strokeStyle = 'rgba(55, 62, 74, 0.36)';
        ctx.lineWidth = 2;
        const step = 64;
        for (let p = 0; p <= w; p += step) {
          ctx.beginPath();
          ctx.moveTo(p, 0);
          ctx.lineTo(p, h);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, p);
          ctx.lineTo(w, p);
          ctx.stroke();
        }
      },
      { repeat: [4, 4] },
    );
  }

  getParkGrassTexture() {
    return this._makeTexture(
      'park-grass',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#2f6d3d';
        ctx.fillRect(0, 0, w, h);

        const rand = seededRandom(606);
        for (let i = 0; i < 4200; i += 1) {
          const g = 88 + Math.floor(rand() * 44);
          const r = 36 + Math.floor(rand() * 22);
          const b = 46 + Math.floor(rand() * 20);
          ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
          ctx.fillRect(rand() * w, rand() * h, 2, 3);
        }
      },
      { repeat: [6, 6] },
    );
  }

  getParkPathTexture() {
    return this._makeTexture(
      'park-path',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#a8a293';
        ctx.fillRect(0, 0, w, h);
        const rand = seededRandom(656);
        for (let i = 0; i < 2000; i += 1) {
          const v = 148 + Math.floor(rand() * 32);
          ctx.fillStyle = `rgb(${v}, ${v - 4}, ${v - 14})`;
          ctx.fillRect(rand() * w, rand() * h, 2, 2);
        }
      },
      { repeat: [4, 4] },
    );
  }

  getDockyardTexture() {
    return this._makeTexture(
      'dockyard-tarmac',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#2d323b';
        ctx.fillRect(0, 0, w, h);
        this._addAsphaltNoise(ctx, w, h, 707, 36, 20, 3200);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
        ctx.lineWidth = 2;
        ctx.strokeRect(2, 2, w - 4, h - 4);
      },
      { repeat: [6, 6] },
    );
  }

  getRampTexture() {
    return this._makeTexture('stunt-ramp', 256, 512, (ctx, w, h) => {
      ctx.fillStyle = '#2b323d';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#f59e0b';
      for (let y = 24; y < h - 20; y += 64) {
        ctx.beginPath();
        ctx.moveTo(28, y + 26);
        ctx.lineTo(w * 0.5, y);
        ctx.lineTo(w - 28, y + 26);
        ctx.lineTo(w - 28, y + 42);
        ctx.lineTo(w * 0.5, y + 16);
        ctx.lineTo(28, y + 42);
        ctx.closePath();
        ctx.fill();
      }

      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(0, 0, 12, h);
      ctx.fillRect(w - 12, 0, 12, h);
    });
  }

  getHelipadTexture() {
    return this._makeTexture('helipad', 256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#333b48';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 94, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#facc15';
      ctx.fillRect(84, 70, 20, 116);
      ctx.fillRect(152, 70, 20, 116);
      ctx.fillRect(84, 118, 88, 20);
    });
  }

  getContainerTexture() {
    return this._makeTexture('container-rib', 256, 128, (ctx, w, h) => {
      ctx.fillStyle = '#d8dee6';
      ctx.fillRect(0, 0, w, h);

      for (let x = 0; x < w; x += 16) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
        ctx.fillRect(x, 6, 6, h - 12);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
        ctx.fillRect(x + 6, 6, 4, h - 12);
      }

      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(0, 0, w, 7);
      ctx.fillRect(0, h - 7, w, 7);
    });
  }

  getOceanTexture() {
    return this._makeTexture(
      'ocean-surface',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#0d567c';
        ctx.fillRect(0, 0, w, h);

        const rand = seededRandom(808);
        for (let i = 0; i < 420; i += 1) {
          const x = rand() * w;
          const y = rand() * h;
          const rw = 14 + rand() * 34;
          const rh = 3 + rand() * 6;
          ctx.fillStyle = rand() > 0.45 ? 'rgba(56, 189, 248, 0.16)' : 'rgba(6, 42, 66, 0.22)';
          ctx.fillRect(x, y, rw, rh);
        }
      },
      { repeat: [26, 26] },
    );
  }

  /**
   * Returns { map, emissiveMap } for one of 4 architectural facade archetypes:
   * 'skyscraper' | 'midtown' | 'residential' | 'warehouse'
   */
  getFacadeTextures(kind) {
    const cacheKey = `facade-${kind}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const colorCanvas = document.createElement('canvas');
    const emissiveCanvas = document.createElement('canvas');
    colorCanvas.width = 256;
    colorCanvas.height = 512;
    emissiveCanvas.width = 256;
    emissiveCanvas.height = 512;

    const cCtx = colorCanvas.getContext('2d');
    const eCtx = emissiveCanvas.getContext('2d');
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, 256, 512);

    const rand = seededRandom(kind.length * 917 + kind.charCodeAt(0) * 31);

    if (kind === 'skyscraper') {
      // Glass curtain wall with steel mullions
      cCtx.fillStyle = '#1b2c42';
      cCtx.fillRect(0, 0, 256, 512);

      const cols = 8;
      const rows = 16;
      const cellW = 256 / cols;
      const cellH = 512 / rows;

      for (let r = 0; r < rows; r += 1) {
        const floorLitRatio = 0.25 + rand() * 0.55;
        for (let c = 0; c < cols; c += 1) {
          const x = c * cellW + 3;
          const y = r * cellH + 4;
          const w = cellW - 6;
          const h = cellH - 8;

          const skyTint = Math.floor(rand() * 25);
          cCtx.fillStyle = `rgb(${44 + skyTint}, ${82 + skyTint}, ${122 + skyTint})`;
          cCtx.fillRect(x, y, w, h);

          // Subtle diagonal glass highlight
          cCtx.fillStyle = 'rgba(186, 230, 253, 0.16)';
          cCtx.fillRect(x, y, w, h * 0.35);

          if (rand() < floorLitRatio) {
            eCtx.fillStyle = rand() > 0.3 ? '#dbeafe' : '#fef3c7';
            eCtx.fillRect(x + 1, y + 1, w - 2, h - 2);
          }
        }
        // Spandrel floor slab band
        cCtx.fillStyle = '#121d2d';
        cCtx.fillRect(0, r * cellH, 256, 4);
      }
    } else if (kind === 'midtown') {
      // Midtown commercial brick/stone with warm rectangular windows
      cCtx.fillStyle = '#685e58';
      cCtx.fillRect(0, 0, 256, 512);

      const cols = 6;
      const rows = 12;
      const cellW = 256 / cols;
      const cellH = 512 / rows;

      for (let r = 0; r < rows; r += 1) {
        cCtx.fillStyle = '#4e4743';
        cCtx.fillRect(0, r * cellH, 256, 5);
        for (let c = 0; c < cols; c += 1) {
          const x = c * cellW + 7;
          const y = r * cellH + 10;
          const w = cellW - 14;
          const h = cellH - 16;

          cCtx.fillStyle = '#2b394a';
          cCtx.fillRect(x, y, w, h);
          cCtx.strokeStyle = '#9b9188';
          cCtx.lineWidth = 2;
          cCtx.strokeRect(x, y, w, h);

          if (rand() < 0.56) {
            eCtx.fillStyle = rand() > 0.25 ? '#fde68a' : '#bae6fd';
            eCtx.fillRect(x + 2, y + 2, w - 4, h - 4);
          }
        }
      }
    } else if (kind === 'residential') {
      // Modern coastal apartment facade with white/sandstone balcony ledges
      cCtx.fillStyle = '#cfd7e0';
      cCtx.fillRect(0, 0, 256, 512);

      const cols = 4;
      const rows = 10;
      const cellW = 256 / cols;
      const cellH = 512 / rows;

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const x = c * cellW + 8;
          const y = r * cellH + 8;
          const w = cellW - 16;
          const h = cellH - 18;

          cCtx.fillStyle = '#2d455c';
          cCtx.fillRect(x, y, w, h);

          if (rand() < 0.5) {
            eCtx.fillStyle = '#fed7aa';
            eCtx.fillRect(x + 2, y + 2, w - 4, h - 4);
          }
        }
        // Horizontal architectural balcony band
        cCtx.fillStyle = '#9aa5b4';
        cCtx.fillRect(0, (r + 1) * cellH - 8, 256, 8);
      }
    } else {
      // Industrial corrugated warehouse with high clerestory windows
      cCtx.fillStyle = '#535d68';
      cCtx.fillRect(0, 0, 256, 512);

      for (let x = 0; x < 256; x += 12) {
        cCtx.fillStyle = 'rgba(0, 0, 0, 0.14)';
        cCtx.fillRect(x, 0, 4, 512);
      }

      // Structural girts & hazard lower band
      cCtx.fillStyle = '#363d46';
      cCtx.fillRect(0, 170, 256, 12);
      cCtx.fillRect(0, 340, 256, 12);

      cCtx.fillStyle = '#d97706';
      cCtx.fillRect(0, 488, 256, 24);

      // Upper clerestory factory windows
      for (let c = 0; c < 6; c += 1) {
        const wx = c * 42 + 8;
        cCtx.fillStyle = '#253545';
        cCtx.fillRect(wx, 48, 28, 34);
        if (rand() < 0.72) {
          eCtx.fillStyle = '#fef08a';
          eCtx.fillRect(wx + 2, 50, 24, 30);
        }
      }
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = this.maxAnisotropy;
    map.colorSpace = THREE.SRGBColorSpace;

    const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.anisotropy = this.maxAnisotropy;
    emissiveMap.colorSpace = THREE.SRGBColorSpace;

    const bundle = { map, emissiveMap };
    this.cache.set(cacheKey, bundle);
    return bundle;
  }
}
