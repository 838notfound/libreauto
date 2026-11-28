import * as THREE from 'three';
import { PhysicsWorld } from './physics/PhysicsWorld.js';
import { CAR_CATALOG, getCarBySlot } from './vehicles/CarCatalog.js';
import { createVehicleVisual } from './vehicles/VehicleFactory.js';
import { VehicleController } from './vehicles/VehicleController.js';
import { PlayerController } from './player/PlayerController.js';
import { getDistrictAt, getSpawnPoint } from './world/MapLayout.js';
import { TextureFactory } from './world/TextureFactory.js';
import { CityBuilder } from './world/CityBuilder.js';
import { TrafficManager } from './systems/TrafficManager.js';
import { DayNightCycle } from './systems/DayNightCycle.js';
import { AudioEngine } from './systems/AudioEngine.js';
import { Minimap } from './ui/Minimap.js';
import './style.css';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

async function bootstrap() {
  const canvas = document.getElementById('game-canvas');

  // 1. Renderer setup (WebGLRenderer + antialiasing + PCFSoftShadowMap + ACESFilmicToneMapping)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  // 2. Scene, atmospheric FogExp2, and dynamic shadow-following sun/moon light
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x88c4f4);
  scene.fog = new THREE.FogExp2(0x98c9ef, 0.00145);

  const hemiLight = new THREE.HemisphereLight(0xdff2ff, 0x566478, 0.92);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 320;
  sunLight.shadow.camera.left = -74;
  sunLight.shadow.camera.right = 74;
  sunLight.shadow.camera.top = 74;
  sunLight.shadow.camera.bottom = -74;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.025;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.15, 1300);

  // 3. Initialize Rapier WASM physics world, finite city, traffic AI, day/night cycle, and audio
  const physicsWorld = await PhysicsWorld.create();
  const textureFactory = new TextureFactory(renderer);
  const city = new CityBuilder(scene, physicsWorld, textureFactory);
  const traffic = new TrafficManager(scene, physicsWorld);
  const dayNight = new DayNightCycle(scene, renderer, sunLight, hemiLight, city);
  const audio = new AudioEngine();

  // 4. Spawn Car #1 (Vortex GT-R) on South Grand Boulevard & initialize PlayerController + Minimap
  const spawn = getSpawnPoint();
  let activeSlot = 1;

  function createControlledVehicle(slot, spawnPos, spawnYaw) {
    const spec = getCarBySlot(slot);
    const visual = createVehicleVisual(spec);
    scene.add(visual.group);
    return new VehicleController(physicsWorld, spec, visual, spawnPos, spawnYaw);
  }

  let activeVehicle = createControlledVehicle(activeSlot, spawn.position, spawn.yaw);
  const player = new PlayerController(scene, physicsWorld, camera, canvas, activeVehicle);
  const minimap = new Minimap(document.getElementById('minimap-canvas'));

  // 5. Build 1-6 Car Switcher Bar in HUD
  const switcherEl = document.getElementById('car-switcher');
  const slotButtons = new Map();

  function updateSwitcherHighlight() {
    for (const [slot, btn] of slotButtons.entries()) {
      btn.classList.toggle('active', slot === activeSlot);
    }
  }

  function switchCar(slot) {
    const spec = getCarBySlot(slot);
    if (!spec || slot === activeSlot) return;

    const oldVehicle = activeVehicle;
    const oldPos = oldVehicle.getWorldPosition(new THREE.Vector3());
    const oldQuat = oldVehicle.getWorldQuaternion(new THREE.Quaternion());
    const oldVel = oldVehicle.getLinearVelocity(new THREE.Vector3());
    const oldLights = oldVehicle.headlightsOn;

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(oldQuat);
    fwd.y = 0;
    const yaw = fwd.lengthSq() > 1e-4 ? Math.atan2(-fwd.x, -fwd.z) : spawn.yaw;

    const newStaticY = spec.rideHeight + spec.chassisCollider.halfHeight;
    const safeY = Math.max(oldPos.y, newStaticY + 0.08);

    scene.remove(oldVehicle.visual.group);
    for (const mat of Object.values(oldVehicle.visual.materials)) {
      mat.dispose();
    }
    physicsWorld.world.removeRigidBody(oldVehicle.body);

    activeSlot = spec.slot;
    activeVehicle = createControlledVehicle(activeSlot, { x: oldPos.x, y: safeY, z: oldPos.z }, yaw);
    activeVehicle.headlightsOn = oldLights;

    if (player.mode === 'driving') {
      activeVehicle.body.setLinvel({ x: oldVel.x, y: Math.max(-2, oldVel.y), z: oldVel.z }, true);
    }

    player.setActiveVehicle(activeVehicle, oldVehicle);
    if (player.mode === 'driving' && player.getCameraMode() === 'hood') {
      player.snapCamera();
    }
    updateSwitcherHighlight();
  }

  for (const car of CAR_CATALOG) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'car-slot-btn';
    btn.dataset.slot = String(car.slot);
    btn.title = `${car.name} (${car.category})`;
    btn.innerHTML = `<span class="car-slot-num">${car.slot}</span><span class="car-slot-label">${car.name}</span>`;
    btn.addEventListener('click', () => {
      switchCar(car.slot);
      btn.blur();
    });
    switcherEl.appendChild(btn);
    slotButtons.set(car.slot, btn);
  }
  updateSwitcherHighlight();

  // 6. Input bindings
  const pressedKeys = new Set();
  const queuedActions = new Set();
  const oneShotKeys = new Set(['KeyF', 'KeyC', 'KeyL', 'KeyR', 'KeyT']);
  const controlsPanel = document.getElementById('controls-panel');
  const toggleBtn = document.getElementById('btn-toggle-controls');
  const audioBtn = document.getElementById('btn-toggle-audio');
  const audioLabel = document.getElementById('hud-audio-label');

  const toggleControls = () => {
    controlsPanel.classList.toggle('collapsed');
  };
  toggleBtn.addEventListener('click', toggleControls);

  const handleMuteToggle = () => {
    audio.unlock();
    const muted = audio.toggleMute();
    audioBtn.classList.toggle('muted', muted);
    audioLabel.textContent = muted ? 'Muted' : 'Audio';
  };
  audioBtn.addEventListener('click', () => {
    handleMuteToggle();
    audioBtn.blur();
  });

  const slotKeyMap = {
    Digit1: 1,
    Digit2: 2,
    Digit3: 3,
    Digit4: 4,
    Digit5: 5,
    Digit6: 6,
    Numpad1: 1,
    Numpad2: 2,
    Numpad3: 3,
    Numpad4: 4,
    Numpad5: 5,
    Numpad6: 6,
  };

  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.code === 'KeyH' && !e.repeat) {
      toggleControls();
    }
    if (e.code === 'KeyM' && !e.repeat) {
      handleMuteToggle();
    }
    if (slotKeyMap[e.code] && !e.repeat) {
      switchCar(slotKeyMap[e.code]);
    }
    if (oneShotKeys.has(e.code) && !e.repeat) {
      queuedActions.add(e.code);
    }
    pressedKeys.add(e.code);
  });

  window.addEventListener('keyup', (e) => {
    pressedKeys.delete(e.code);
  });

  window.addEventListener('blur', () => {
    pressedKeys.clear();
    queuedActions.clear();
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // HUD element cache
  const hud = {
    zone: document.getElementById('hud-zone'),
    time: document.getElementById('hud-time'),
    camMode: document.getElementById('hud-cam-mode'),
    fps: document.getElementById('hud-fps'),
    interactPrompt: document.getElementById('interact-prompt'),
    carName: document.getElementById('hud-car-name'),
    carTag: document.getElementById('hud-car-tag'),
    speed: document.getElementById('hud-speed'),
    gear: document.getElementById('hud-gear'),
    rpmText: document.getElementById('hud-rpm-text'),
    rpmFill: document.getElementById('hud-rpm-fill'),
    nitroText: document.getElementById('hud-nitro-text'),
    nitroFill: document.getElementById('hud-nitro-fill'),
    pillLights: document.getElementById('pill-lights'),
    pillDrift: document.getElementById('pill-drift'),
    pillBoost: document.getElementById('pill-boost'),
    pillHorn: document.getElementById('pill-horn'),
  };

  let lastDistrictId = '';
  let lastCamModeLabel = '';
  let lastTimeLabel = '';
  let wasNight = dayNight.isNight;

  function readInput() {
    const throttle = pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp') ? 1 : 0;
    const brake = pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown') ? 1 : 0;
    const left = pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft') ? 1 : 0;
    const right = pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight') ? 1 : 0;
    return {
      throttle,
      brake,
      steer: left - right,
      handbrake: pressedKeys.has('Space'),
      boost: pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight'),
      reset: pressedKeys.has('KeyR') || queuedActions.has('KeyR'),
      toggleLights: pressedKeys.has('KeyL') || queuedActions.has('KeyL'),
      horn: pressedKeys.has('KeyG'),
      interact: pressedKeys.has('KeyF') || queuedActions.has('KeyF'),
      cycleCamera: pressedKeys.has('KeyC') || queuedActions.has('KeyC'),
      fastForwardTime: pressedKeys.has('KeyT') || queuedActions.has('KeyT'),
    };
  }

  // 7. Main render & fixed-timestep physics loop
  let lastTime = performance.now();
  let fpsFrames = 0;
  let fpsTimer = 0;
  const playerPosScratch = new THREE.Vector3();
  const carPosScratch = new THREE.Vector3();

  function frame(now) {
    requestAnimationFrame(frame);

    const dt = clamp((now - lastTime) / 1000, 0.0001, 0.05);
    lastTime = now;

    const input = readInput();

    // Update Day/Night cycle & auto-headlight dusk/dawn edge transitions
    dayNight.update(dt, input.fastForwardTime);
    queuedActions.delete('KeyT');
    const dayStatus = dayNight.getStatus();
    if (dayStatus.isNight !== wasNight) {
      wasNight = dayStatus.isNight;
      if (activeVehicle) {
        activeVehicle.headlightsOn = dayStatus.isNight;
      }
    }

    physicsWorld.step(dt, (fixedDt) => {
      player.getPlayerPosition(playerPosScratch);
      traffic.updateFixed(fixedDt, playerPosScratch);
      player.updateFixed(fixedDt, input);
      queuedActions.clear();
    });

    player.syncVisuals(dt);
    traffic.syncVisuals(dayStatus.isNight);
    city.update(now * 0.001);

    // Update Web Audio engine, tire screech, and horn
    audio.update({
      mode: player.mode,
      vehicle: activeVehicle,
      throttle: input.throttle,
    });

    // Keep directional sun/moon shadow frustum centered around active player position
    player.getPlayerPosition(playerPosScratch);
    sunLight.target.position.set(playerPosScratch.x, 0, playerPosScratch.z);
    sunLight.position.set(
      playerPosScratch.x + dayStatus.sunOffset.x,
      dayStatus.sunOffset.y,
      playerPosScratch.z + dayStatus.sunOffset.z,
    );

    renderer.render(scene, camera);

    // Update Minimap (with traffic blips!)
    const headingYaw = player.getPlayerHeadingYaw();
    let parkedCarPos = null;
    if (player.mode === 'on-foot' && player.activeVehicle) {
      parkedCarPos = player.activeVehicle.getWorldPosition(carPosScratch);
    }
    minimap.render(playerPosScratch, headingYaw, {
      vehiclePos: parkedCarPos,
      trafficBlips: traffic.getTrafficBlips(),
    });

    // Update HUD District, Time, & Camera Mode
    const district = getDistrictAt(playerPosScratch.x, playerPosScratch.z);
    if (district.id !== lastDistrictId) {
      lastDistrictId = district.id;
      hud.zone.textContent = district.label;
    }

    const timeText = `${dayStatus.clockStr} ${dayStatus.phaseLabel}`;
    if (timeText !== lastTimeLabel) {
      lastTimeLabel = timeText;
      hud.time.textContent = timeText;
    }

    const camLabel = player.getCameraModeLabel();
    if (camLabel !== lastCamModeLabel) {
      lastCamModeLabel = camLabel;
      hud.camMode.textContent = camLabel;
    }

    // Update HUD Telemetry & On-Foot Prompt
    if (player.mode === 'on-foot') {
      const nearby = player.getNearbyVehicle();
      hud.interactPrompt.classList.remove('hidden');
      hud.interactPrompt.textContent = nearby
        ? `Press F to enter ${nearby.spec.name}`
        : `ON FOOT · Walk to ${activeVehicle.spec.name} & press F`;

      hud.carName.textContent = 'Driver (On Foot)';
      hud.carTag.textContent = input.boost ? 'SPRINTING' : 'EXPLORING';
      hud.speed.textContent = String(Math.round(player.onFootSpeed * 3.6));
      hud.gear.textContent = player.onFootGrounded ? (player.onFootSpeed > 0.5 ? 'RUN' : 'STD') : 'AIR';
      hud.rpmText.textContent = 'STAMINA';
      hud.rpmFill.style.width = `${Math.round(clamp((player.onFootSpeed / 11.2) * 100, 0, 100))}%`;
      hud.nitroText.textContent = '100%';
      hud.nitroFill.style.width = '100%';

      hud.pillLights.classList.remove('active-lights');
      hud.pillDrift.classList.remove('active-drift');
      hud.pillBoost.classList.toggle('active-boost', Boolean(input.boost) && player.onFootSpeed > 0.5);
      hud.pillHorn.classList.remove('active-horn');
    } else {
      hud.interactPrompt.classList.add('hidden');
      const telem = activeVehicle.getTelemetry();
      hud.carName.textContent = telem.carName;
      hud.carTag.textContent = telem.carTag;
      hud.speed.textContent = String(telem.speedKmh);
      hud.gear.textContent = telem.gear;
      hud.rpmText.textContent = String(telem.rpm);
      hud.rpmFill.style.width = `${Math.round(telem.rpmNorm * 100)}%`;
      hud.nitroText.textContent = `${Math.round(telem.nitro * 100)}%`;
      hud.nitroFill.style.width = `${Math.round(telem.nitro * 100)}%`;

      hud.pillLights.classList.toggle('active-lights', telem.headlightsOn);
      hud.pillDrift.classList.toggle('active-drift', telem.isDrifting);
      hud.pillBoost.classList.toggle('active-boost', telem.isBoosting);
      hud.pillHorn.classList.toggle('active-horn', telem.hornActive);
    }

    fpsFrames += 1;
    fpsTimer += dt;
    if (fpsTimer >= 0.4) {
      const fps = Math.round(fpsFrames / fpsTimer);
      hud.fps.textContent = `${fps} FPS`;
      fpsFrames = 0;
      fpsTimer = 0;
    }
  }

  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  console.error('LibreAuto failed to initialize:', err);
});
