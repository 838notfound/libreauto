import * as THREE from 'three';

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const KEYFRAMES = [
  { t: 0.0, sky: 0x091122, fog: 0x0b1529, hemiSky: 0x243b66, hemiGround: 0x101722, hemiInt: 0.44, sunCol: 0x8bb4f8, sunInt: 0.56, fogDens: 0.0019, exp: 1.15 },
  { t: 0.21, sky: 0x121d38, fog: 0x182542, hemiSky: 0x354d7a, hemiGround: 0x181f2c, hemiInt: 0.48, sunCol: 0xa5b4fc, sunInt: 0.52, fogDens: 0.00185, exp: 1.12 },
  { t: 0.27, sky: 0xe28d9e, fog: 0xefb096, hemiSky: 0xffc6aa, hemiGround: 0x4b3b4e, hemiInt: 0.72, sunCol: 0xff9a52, sunInt: 1.45, fogDens: 0.00165, exp: 1.08 },
  { t: 0.35, sky: 0x7bc2f5, fog: 0x97ccf2, hemiSky: 0xdff2ff, hemiGround: 0x526176, hemiInt: 0.9, sunCol: 0xfff0d6, sunInt: 2.2, fogDens: 0.00145, exp: 1.06 },
  { t: 0.5, sky: 0x88c4f4, fog: 0x98c9ef, hemiSky: 0xe6f6ff, hemiGround: 0x566478, hemiInt: 0.95, sunCol: 0xfff7ea, sunInt: 2.4, fogDens: 0.0014, exp: 1.05 },
  { t: 0.67, sky: 0x7cb8ec, fog: 0xa4c8e8, hemiSky: 0xffe9d2, hemiGround: 0x535c6e, hemiInt: 0.88, sunCol: 0xffe4bd, sunInt: 2.1, fogDens: 0.00145, exp: 1.06 },
  { t: 0.75, sky: 0xe07655, fog: 0xea9868, hemiSky: 0xffb380, hemiGround: 0x453244, hemiInt: 0.68, sunCol: 0xff7b36, sunInt: 1.4, fogDens: 0.0017, exp: 1.09 },
  { t: 0.82, sky: 0x1f2848, fog: 0x262e4d, hemiSky: 0x445382, hemiGround: 0x191d2b, hemiInt: 0.48, sunCol: 0x8faef2, sunInt: 0.58, fogDens: 0.00188, exp: 1.14 },
  { t: 1.0, sky: 0x091122, fog: 0x0b1529, hemiSky: 0x243b66, hemiGround: 0x101722, hemiInt: 0.44, sunCol: 0x8bb4f8, sunInt: 0.56, fogDens: 0.0019, exp: 1.15 },
];

/**
 * Cycles Dawn, Day, Sunset, and Night lighting, sky/fog atmosphere,
 * sun/moon shadow vector, building window masks, and streetlamp glow.
 */
export class DayNightCycle {
  constructor(scene, renderer, sunLight, hemiLight, cityBuilder) {
    this.scene = scene;
    this.renderer = renderer;
    this.sunLight = sunLight;
    this.hemiLight = hemiLight;
    this.city = cityBuilder;

    this.timeOfDay = 0.42; // ~10:05 AM crisp morning light on startup
    this.naturalSpeed = 1 / 180; // Full 24h cycle in 3 minutes
    this.fastForwardSpeed = 0.2; // Full cycle in 5s while holding T

    this.sunOffset = new THREE.Vector3(78, 128, 56);
    this.nightFactor = 0;
    this.isNight = false;
    this.phaseLabel = 'DAY';

    this._lastFastForward = false;
    this._colA = new THREE.Color();
    this._colB = new THREE.Color();
    this._skyCol = new THREE.Color();
    this._fogCol = new THREE.Color();
    this._hemiSkyCol = new THREE.Color();
    this._hemiGndCol = new THREE.Color();
    this._sunCol = new THREE.Color();

    this.applyAtmosphere();
  }

  _lerpHexColor(out, hexA, hexB, t) {
    this._colA.setHex(hexA);
    this._colB.setHex(hexB);
    out.copy(this._colA).lerp(this._colB, t);
  }

  update(dt, fastForwardHeld) {
    // Rising-edge tap boost so single quick T presses visibly advance time (~90 min)
    if (fastForwardHeld && !this._lastFastForward) {
      this.timeOfDay = (this.timeOfDay + 0.06) % 1;
    } else {
      const rate = fastForwardHeld ? this.fastForwardSpeed : this.naturalSpeed;
      this.timeOfDay = (this.timeOfDay + dt * rate) % 1;
    }
    this._lastFastForward = Boolean(fastForwardHeld);

    this.applyAtmosphere();
  }

  applyAtmosphere() {
    const t = this.timeOfDay;

    // Locate bracketing keyframes
    let k0 = KEYFRAMES[0];
    let k1 = KEYFRAMES[KEYFRAMES.length - 1];
    for (let i = 0; i < KEYFRAMES.length - 1; i += 1) {
      if (t >= KEYFRAMES[i].t && t <= KEYFRAMES[i + 1].t) {
        k0 = KEYFRAMES[i];
        k1 = KEYFRAMES[i + 1];
        break;
      }
    }

    const span = Math.max(1e-5, k1.t - k0.t);
    const alpha = (t - k0.t) / span;

    this._lerpHexColor(this._skyCol, k0.sky, k1.sky, alpha);
    this._lerpHexColor(this._fogCol, k0.fog, k1.fog, alpha);
    this._lerpHexColor(this._hemiSkyCol, k0.hemiSky, k1.hemiSky, alpha);
    this._lerpHexColor(this._hemiGndCol, k0.hemiGround, k1.hemiGround, alpha);
    this._lerpHexColor(this._sunCol, k0.sunCol, k1.sunCol, alpha);

    this.scene.background.copy(this._skyCol);
    this.scene.fog.color.copy(this._fogCol);
    this.scene.fog.density = lerp(k0.fogDens, k1.fogDens, alpha);

    this.hemiLight.color.copy(this._hemiSkyCol);
    this.hemiLight.groundColor.copy(this._hemiGndCol);
    this.hemiLight.intensity = lerp(k0.hemiInt, k1.hemiInt, alpha);

    this.sunLight.color.copy(this._sunCol);
    this.sunLight.intensity = lerp(k0.sunInt, k1.sunInt, alpha);
    this.renderer.toneMappingExposure = lerp(k0.exp, k1.exp, alpha);

    // Sun/Moon orbital arc (peaks at t = 0.5 noon, rises at 0.25, sets at 0.75)
    const dayAngle = (t - 0.25) * Math.PI * 2;
    const sunElev = Math.sin(dayAngle);
    const isDay = sunElev >= 0.04;

    if (isDay) {
      const clampedElev = Math.max(0.24, sunElev);
      const horiz = Math.cos(dayAngle);
      this.sunOffset.set(horiz * 130, clampedElev * 155, 58).normalize().multiplyScalar(162);
    } else {
      // Cool silver moonlight arc high enough to cast crisp nighttime shadows
      const moonAngle = dayAngle + Math.PI;
      const moonElev = Math.max(0.38, Math.sin(moonAngle));
      const moonHoriz = Math.cos(moonAngle);
      this.sunOffset.set(moonHoriz * 110, moonElev * 145, -52).normalize().multiplyScalar(155);
    }

    // Night intensity factor: 0 in full day, ramps smoothly to 1 during dusk/night
    const duskRamp = smoothstep(0.7, 0.81, t);
    const dawnFade = 1 - smoothstep(0.21, 0.31, t);
    this.nightFactor = t < 0.5 ? dawnFade : duskRamp;
    this.isNight = this.nightFactor > 0.52;

    if (t >= 0.22 && t < 0.33) {
      this.phaseLabel = 'DAWN';
    } else if (t >= 0.33 && t < 0.7) {
      this.phaseLabel = 'DAY';
    } else if (t >= 0.7 && t < 0.81) {
      this.phaseLabel = 'SUNSET';
    } else {
      this.phaseLabel = 'NIGHT';
    }

    // Drive architectural window masks, streetlamps, and neon billboards
    if (this.city) {
      const winEmissive = lerp(0.06, 1.45, this.nightFactor);
      for (let i = 0; i < this.city.nightWindowMaterials.length; i += 1) {
        this.city.nightWindowMaterials[i].emissiveIntensity = winEmissive;
      }
      if (this.city.lampGlowMaterial) {
        this.city.lampGlowMaterial.emissiveIntensity = lerp(0.25, 3.0, this.nightFactor);
      }
      const neonInt = lerp(1.05, 2.55, this.nightFactor);
      for (let i = 0; i < this.city.neonMaterials.length; i += 1) {
        this.city.neonMaterials[i].emissiveIntensity = neonInt;
      }
    }
  }

  getStatus() {
    const totalMinutes = Math.floor(this.timeOfDay * 24 * 60);
    const hours = Math.floor(totalMinutes / 60) % 24;
    const mins = totalMinutes % 60;
    const clockStr = `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
    return {
      timeOfDay: this.timeOfDay,
      phaseLabel: this.phaseLabel,
      clockStr,
      isNight: this.isNight,
      nightFactor: this.nightFactor,
      sunOffset: this.sunOffset,
    };
  }
}
