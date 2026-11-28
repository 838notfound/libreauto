# LibreAuto

**LibreAuto** is a browser-based 3D open-world city driving game built with **Three.js**, **Rapier3D (WASM)**, and **Vite**. Every car mesh, city texture, and sound effect is generated procedurally in vanilla JavaScript ES modules with zero external media assets.

---

## Features

- **4-Wheel Raycast Vehicle Physics** (`@dimforge/rapier3d-compat`)
  - Fixed `1/60s` physics stepping with spring/damper suspension, anti-roll stabilization, aerodynamic drag/downforce, and speed-sensitive steering.
  - Controllable handbrake drifting, rechargeable nitro boost, and simulated 6-speed ICE / single-speed EV drivetrains.
- **6 Distinct Playable Vehicles** — Instant in-place switching (`1`–`6` or HUD dock), each with custom sculpted geometry, lighting signatures, suspension tuning, and audio profiles.
- **Designed Finite Island City (~624m × 624m)** — A `12 × 12` block island surrounded by coastal seawalls and animated ocean water across 7 named zones:
  - **Coastal Ring Expressway** — High-speed perimeter loop with rounded corners and highway guardrails.
  - **Downtown Core & Central Plaza** — Glass skyscrapers, stepped setbacks, rooftop details, and a central roundabout monument.
  - **Midtown Commercial** — Storefronts and tight street grids suited for drifting.
  - **Central Park** — Open green parklands, walkways, and trees.
  - **Waterfront Promenade** — Coastal walkways and low-rise residential buildings.
  - **Dockyard Stunt Zone** — Open tarmac yard with shipping containers and angled stunt ramps.
- **On-Foot Exploration & Camera Modes** — Exit/enter vehicles (`F`) as an articulated low-poly driver character with walking, sprinting, and jumping, or cycle between **Chase**, **Far Chase**, and **Hood** cameras (`C`) with mouse orbit and scroll zoom.
- **AI Traffic System** — 16 pooled AI vehicles cruising right-hand lanes, turning at intersections, navigating the Central Plaza roundabout, looping the Coastal Ring Expressway, and braking for obstacles ahead.
- **Dynamic Day/Night Cycle** — Smooth transitions across Dawn, Day, Sunset, and Night (3-minute full cycle, or hold `T` to fast-forward), illuminating building window masks, streetlamps, and vehicle headlights.
- **Procedural Web Audio** — RPM-reactive multi-oscillator engine synthesis (unique profiles for V10, V8, I6, Hot-4, and EV), lateral-slip tire screech, and a dual-tone horn.
- **Live HUD & Radar Minimap** — Real-time digital speedometer (`KM/H`), gear indicator, RPM/stamina bar, nitro gauge, status pills, district/clock/FPS readouts, and an offscreen-cached 2D top-down radar minimap showing player heading and live traffic blips.

---

## Vehicle Roster

| Slot | Vehicle | Category | Drivetrain | Top Speed |
| :---: | :--- | :--- | :---: | :---: |
| **1** | **Vortex GT-R** | Mid-Engine Supercar | AWD | 318 km/h |
| **2** | **Aether S-Plaid** | Electric Fastback Sedan | AWD (EV) | 285 km/h |
| **3** | **Titan G-Apex** | Performance Luxury SUV | AWD | 235 km/h |
| **4** | **Kuro-Z Coupe** | Widebody Sports Coupe (JDM Drift) | RWD | 274 km/h |
| **5** | **Volt-X Trail** | Angular Electric Pickup | AWD (EV) | 215 km/h |
| **6** | **Sprint RS-4** | Hot Hatch | AWD | 256 km/h |

---

## Controls

| Action | Key / Input |
| :--- | :--- |
| Drive / Walk | `W` `A` `S` `D` or `Arrow Keys` |
| Handbrake Drift / Jump (On Foot) | `Space` |
| Nitro Boost / Sprint (On Foot) | `Shift` |
| Switch Vehicle | `1` – `6` (or click HUD switcher) |
| Exit / Enter Vehicle | `F` |
| Cycle Camera Mode (`Chase` / `Far Chase` / `Hood`) | `C` |
| Orbit / Zoom Camera | `Mouse Drag` / `Scroll` |
| Toggle Headlights | `L` |
| Horn | `G` |
| Fast-Forward Time of Day | `T` |
| Mute / Unmute Audio | `M` |
| Reset Vehicle Upright | `R` |
| Toggle Controls Overlay | `H` |

---

## Getting Started

### Prerequisites

- **Node.js** (v18+ recommended) and **npm**

### Installation & Running Locally

```bash
# Clone the repository
git clone https://github.com/838notfound/libreauto.git
cd libreauto

# Install dependencies
npm install

# Start the Vite development server
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`) in a WebGL-capable browser.

### Production Build

```bash
# Bundle into dist/
npm run build

# Preview the production build locally
npm run preview
```

---

## Tech Stack

- **[Three.js](https://threejs.org/)** (`^0.187.0`) — WebGL rendering (`PCFSoftShadowMap`, `ACESFilmicToneMapping`), `InstancedMesh` city props, procedural geometry, and lighting.
- **[Rapier3D Compat](https://rapier.rs/)** (`@dimforge/rapier3d-compat` `^0.21.0`) — WebAssembly rigid-body physics, raycast vehicle suspension, and static world colliders.
- **[Vite](https://vite.dev/)** (`^8.4.0`) — Dev server and ES module bundler.
- **Web Audio API & HTML5 Canvas** — Procedural sound synthesis, procedural architectural/road textures, and the 2D radar minimap.

---

## Project Structure

```text
LibreAuto/
├── index.html                      # Canvas + HUD markup
├── package.json                    # Scripts and dependencies
├── Instructions.md                 # Architecture & phased design spec
├── LICENSE                         # GNU General Public License v3.0
├── README.md
└── src/
    ├── main.js                     # Bootstrap, renderer, game loop, HUD & input wiring
    ├── style.css                   # HUD & overlay styling
    ├── physics/
    │   └── PhysicsWorld.js         # Rapier WASM init, fixed 1/60s stepper, raycast helpers
    ├── player/
    │   └── PlayerController.js     # Driving/on-foot mode switching, driver mesh, camera rig
    ├── systems/
    │   ├── AudioEngine.js          # Procedural ICE/EV engine, tire screech, and horn synth
    │   ├── DayNightCycle.js        # Dawn/Day/Sunset/Night lighting, fog, and window masks
    │   └── TrafficManager.js       # 16-agent road-graph AI traffic & collision avoidance
    ├── ui/
    │   └── Minimap.js              # Pre-rendered city radar with player & traffic blips
    ├── vehicles/
    │   ├── CarCatalog.js           # Data-driven specs for all 6 vehicle archetypes
    │   ├── VehicleController.js    # 4-wheel raycast suspension, drift, boost, and gearbox
    │   └── VehicleFactory.js       # Procedural multi-part vehicle meshes & lighting rigs
    └── world/
        ├── CityBuilder.js          # 12x12 city geometry, instanced props, colliders, ocean
        ├── MapLayout.js            # Deterministic road graph, districts, and spawn points
        └── TextureFactory.js       # Cached procedural asphalt, sidewalk, and facade textures
```

---

## License

Licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE) for details.
