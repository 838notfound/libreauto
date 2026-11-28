Build a browser-based 3D open-world city driving game, LibreAuto, using Vite (vanilla JavaScript, ES modules), `three`, and `@dimforge/rapier3d-compat`.

Do NOT put everything in a single file. Build a clean, modular architecture in `src/` with zero external asset URLs (no external `.glb`, `.png`, `.hdr`, or `.mp3` files—all textures, car meshes, and audio must be 100% procedural).

### STRICT EXECUTION PROTOCOL (HARD PHASE GATES)
- **DO NOT SPEEDRUN.** This project is split into **4 Phases**. You MUST implement and verify **ONLY ONE PHASE per response**.
- In your first response, execute **Phase 1 ONLY**. Do NOT write code for Phases 2, 3, or 4 yet.
- Write **complete, full-file implementations** for every file in the active phase—never use `// TODO`, `// ... existing code`, or placeholder stubs.
- At the end of every phase:
  1. Run `npm run build` and check the dev server / console for runtime or WASM errors, fixing any issues found.
  2. Print a concise **Phase Completion Report** (files created/updated, build status, and what to test in the browser).
  3. **STOP IMMEDIATELY** and ask: *"Ready for Phase [N+1]? Reply 'next' or give any tweaks first."* Do NOT proceed until I reply.

---

### Core Engineering Guardrails
- **Renderer:** Use standard `THREE.WebGLRenderer` with antialiasing, `PCFSoftShadowMap`, and `ACESFilmicToneMapping`. Do NOT use `WebGPURenderer`.
- **Physics Stability:** Initialize `@dimforge/rapier3d-compat` asynchronously (`await RAPIER.init()`). Step physics with a fixed `1 / 60`s accumulator and clamp frame `dt` to `<= 0.05`s. Guard all raycast and suspension math against `NaN` and division by zero.
- **Performance on a Large Finite Map:** Use `THREE.InstancedMesh` for repeated props (streetlamps, trees, traffic poles, guardrails, bollards, shipping containers) and share materials/textures via a central cache so draw calls stay low and frame rates stay smooth.
- **Distinct Vehicles:** Every car in the roster must have its own distinct sculpted silhouette, proportions, wheels, and headlight/taillight signature—never reuse one box mesh with different paint colors.

---

### 1. Project Architecture (`src/`)

1. **`index.html` & `src/style.css`**
   - Full-viewport canvas (`100vw`, `100vh`, `overflow: hidden`).
   - Sleek HUD overlay: digital speedometer (km/h), RPM bar, current gear, active car name, 2D top-down canvas minimap (drawn directly from the finite city layout with player heading arrow & traffic blips), FPS counter, car-switcher bar (`1`–`6`), and a collapsible Controls panel (`H`).

2. **`src/main.js`**
   - Bootstraps Rapier WASM, `WebGLRenderer`, scene, resize listener, and game loop.
   - Moves the directional sun shadow camera dynamically to follow the player/vehicle so shadows remain crisp everywhere in the city.

3. **`src/physics/PhysicsWorld.js`**
   - Wraps Rapier world creation, fixed-timestep stepping, static cuboid/ramp collider helpers, and a `castRay` helper that ignores the casting vehicle's own chassis collider.

4. **`src/world/MapLayout.js`**
   - Defines a **large, intentionally designed finite city** on a `12 x 12` block grid (`52m` per block = `~624m x 624m` playable island city), surrounded by coastal seawalls and animated ocean water.
   - Deterministic zone map with distinct, memorable areas:
     - **Coastal Ring Road / Expressway:** Wider perimeter loop wrapping the city edge with highway guardrails and sweeping corners for high-speed runs.
     - **Downtown Core (Center):** Tall glass skyscrapers, a grand central plaza/roundabout monument, and wide boulevards.
     - **Midtown / Commercial District:** Mid-rise storefronts, glowing neon signs/billboards, and tight street grids ideal for drifting.
     - **Central Park & Waterfront Promenade:** Lush green city park with trees, walkways, benches, and low-rise modern apartments overlooking the water.
     - **Dockyard / Stunt & Drift Zone (Corner District):** Open paved tarmac lot with stacked shipping containers, warehouses, and 2–3 smooth angled stunt ramps with accurate Rapier ramp colliders.
   - Exports helper functions (`getRoadGraph()`, `getDistrictAt(x, z)`, `getSpawnPoint()`) used by both the city builder, traffic AI, and minimap.

5. **`src/world/TextureFactory.js`**
   - Generates cached procedural `THREE.CanvasTexture` assets with anisotropy:
     - Asphalt road textures (straight lanes, dashed markings, yellow centerlines, zebra crosswalks, intersections).
     - Concrete sidewalks and curbs.
     - 4 architectural facade textures (glass skyscraper curtain wall, midtown commercial, modern residential, industrial corrugated warehouse) plus matching **emissive night window masks** so the skyline lights up at night.

6. **`src/world/CityBuilder.js`**
   - Reads `MapLayout.js` once on startup to construct the full finite city with real architectural variety (stepped skyscraper setbacks, rooftop HVAC units, helipads, storefront awnings, park trees, waterfront seawalls, dockyard ramps, and perimeter barriers so cars cannot fall off the map).
   - Registers static Rapier colliders for the road plane, curbs/barriers, buildings, containers, and angled stunt ramps.
   - Uses `THREE.InstancedMesh` for all streetlamps, trees, traffic poles, bollards, and guardrails.
   - Adds a subtle animated translucent ocean plane surrounding the island city plus atmospheric distance fog (`FogExp2`).

7. **`src/vehicles/CarCatalog.js`**
   - Data-driven catalog defining **6 distinct modern car archetypes** (fictional names inspired by iconic modern cars), each with tailored dimensions, wheelbase, ride height, engine power, top speed, lateral grip, drift bias, suspension stiffness, and paint finishes:
     1. **Vortex GT-R (Modern Mid-Engine Supercar)** – Low wide wedge body, front splitter, rear diffuser, elevated GT wing, twin sharp LED headlights, aggressive rear light bar.
     2. **Aether S-Plaid (Sleek Electric Fastback Sedan)** – Smooth aero roofline, minimalist nose, full-width front DRL bar, seamless rear light bar, instant EV torque.
     3. **Titan G-Apex (Boxy Performance Luxury SUV)** – Tall upright cabin, squared wheel arches, high suspension travel, round halo LED headlights, roof rails, rear-mounted spare tire box.
     4. **Kuro-Z Coupe (Modern JDM Widebody Sports Coupe)** – Long sculpted hood, sloped fastback, ducktail spoiler, sharp angular LEDs, snappy tail-happy drift tuning.
     5. **Volt-X Trail (Modern Angular Electric Pickup)** – Bold rugged stance, open truck bed with tonneau lip, wide horizontal front lightbar, chunky off-road tires.
     6. **Sprint RS-4 (Modern AWD Hot Hatch)** – Compact wheelbase, flared rear hatch, roof spoiler, razor-sharp cornering and quick launch.

8. **`src/vehicles/VehicleFactory.js`**
   - Constructs multi-part Three.js vehicle groups from `CarCatalog.js` specs using layered sculpted geometries (lower chassis, tapered cabin/greenhouse with tinted glass, hood, wheel arches, spoilers/bumpers, rims with spokes & brake calipers).
   - Exposes `wheels[4]` (suspension compression, front steering pivot, spin), dynamic `brakeLights`/`reverseLights` emissive materials, and toggleable `headlights` (`SpotLight` + DRL meshes).

9. **`src/vehicles/VehicleController.js`**
   - **Custom 4-Wheel Raycast Suspension on a Rapier Dynamic RigidBody:**
     - Casts 4 downward rays from chassis wheel mounts.
     - Applies spring + damper forces (`F = k * compression - c * vel`) at wheel contact points, with lowered center-of-mass offset and gentle anti-roll stabilization so cars feel planted, responsive, and fun to drive.
     - Speed-sensitive steering, forward/reverse drive, lateral tire friction (drops rear lateral grip on `Space` for controllable handbrake drifts), aerodynamic drag, and simulated 6-speed gearbox (1-speed for EVs).
   - Controls: `W/S` throttle/brake-reverse, `A/D` steer, `Space` handbrake drift, `Shift` nitro boost (with dynamic FOV kick), `R` unflip/reset upright, `L` headlights, `G` horn, `1`–`6` instant car swap in place.

10. **`src/player/PlayerController.js`**
    - Supports **driving mode** (spawn inside Car #1 on a main boulevard) AND **on-foot mode** (`F` to exit/enter nearest car).
    - On-foot uses a Rapier dynamic capsule body with camera-relative WASD movement, jump (`Space`), and a stylized low-poly driver character mesh.
    - Smooth spring-damped chase camera while driving (auto-aligns behind velocity, mouse drag/pointer-lock orbit, scroll zoom, and `C` to cycle Chase / Far Chase / Hood cam).

11. **`src/systems/TrafficManager.js`**
    - Pools 14–18 lightweight AI traffic cars using simplified meshes from `VehicleFactory`.
    - Drives them smoothly along right-hand lanes using `MapLayout.js`'s road graph—turning naturally at intersections and cruising the perimeter ring road using kinematic Rapier bodies.
    - Basic forward distance/ray check so traffic slows down before hitting the player or other AI cars.

12. **`src/systems/DayNightCycle.js`**
    - Smoothly cycles Dawn, Day, Sunset, and Night (`T` key fast-forwards time of day for easy testing).
    - Transitions sun/moon angle & lighting, hemisphere ambient light, sky color, `FogExp2`, building emissive windows, streetlamp glow, and car headlights.

13. **`src/systems/AudioEngine.js`**
    - Procedural Web Audio synthesizer unlocked safely on first keypress/click.
    - RPM-reactive engine synth (layered oscillators + low-pass filter for combustion cars; futuristic pitched whine for EVs), lateral-slip tire screech, and a dual-tone horn (`G`). Includes mute toggle (`M`).

---

### 2. Phased Build Plan (Execute ONLY ONE Phase Per Turn)

- **Phase 1 — Foundation & Driving Physics (START HERE):**
  Initialize the Vite project, install `three` and `@dimforge/rapier3d-compat`, and implement `index.html`, `src/style.css`, `src/physics/PhysicsWorld.js`, `src/vehicles/CarCatalog.js` (all 6 car data specs), `src/vehicles/VehicleFactory.js` (full sculpted build for Car #1: Vortex GT-R), `src/vehicles/VehicleController.js`, a basic camera + temporary flat test tarmac with a couple of test ramps in `src/main.js`, and basic speedometer/FPS HUD. Verify `npm run build` + dev server with zero console errors, then **STOP and wait for my reply**.

- **Phase 2 — The Designed Finite City:**
  Implement `src/world/MapLayout.js`, `src/world/TextureFactory.js`, and `src/world/CityBuilder.js` (all districts, coastal ring road, central plaza, park, dockyard stunt ramps, instanced props, animated surrounding ocean, and static colliders). Replace the temporary test ground in `src/main.js` and spawn the car on a main boulevard. Verify build, framerate, and collisions, then **STOP and wait for my reply**.

- **Phase 3 — Full 6-Car Roster, On-Foot Mode & Minimap:**
  Complete all 6 distinct modern car builds in `src/vehicles/VehicleFactory.js`, wire instant car switching (`1`–`6`) with HUD bar, implement `src/player/PlayerController.js` (`F` exit/enter car + `C` camera modes), and implement the live 2D canvas minimap synced to `MapLayout.js`. Verify build and test all 6 cars + exiting/entering, then **STOP and wait for my reply**.

- **Phase 4 — Traffic AI, Day/Night Cycle, Audio & Final Polish:**
  Implement `src/systems/TrafficManager.js` (road-graph traffic), `src/systems/DayNightCycle.js` (with `T` fast-forward and night lighting), and `src/systems/AudioEngine.js` (with `M` mute and `G` horn). Run a full verification pass across driving, traffic collisions, day/night visuals, audio, and console logs.

---

**REMINDER: Execute Phase 1 ONLY right now. Verify it cleanly, print the Phase 1 Completion Report, and STOP until I tell you to continue to Phase 2.**
