# Tsim Sha Tsui 3D Bus Simulator (尖沙咀 3D 巴士模擬)

An interactive 3D web simulation of real Hong Kong **KMB** double-decker bus routes (**8P** & **8**) driving through **Tsim Sha Tsui** and **Hung Hom**, rendered on the **Hong Kong Lands Department (LandsD) Open3Dhk 3D Visualisation Map** using **CesiumJS**, **React**, **TypeScript**, and **Vite**.

**Live Demo:** [https://simonleung829.github.io/HK_BUS_Simulator/](https://simonleung829.github.io/HK_BUS_Simulator/)

## Features

- **Real Hong Kong 3D Environment:** Streams LandsD's photorealistic oblique-aerial **Open3Dhk 3D Mesh** (`meshmodel`) and **3D Spatial Data Buildings & Infrastructure** (`3dsd`) alongside LandsD 2D imagery and street labels.
- **Real KMB Bus Routes & Stops:**
  - **KMB 8P (Circular):** *Laguna Verde ↻ Tsim Sha Tsui* (official circular replacement for KMB 8A, covering Whampoa Garden, Hung Hom Bypass, Wing On Plaza / Avenue of Stars, East TST / K11 Musea, HK Cultural Centre, and Star Ferry / Harbour City).
  - **KMB 8:** *Star Ferry → Kowloon Station*.
- **Baked Road & Flyover Elevation Profile:** Pre-calibrated against LandsD's 3D mesh so the bus climbs elevated viaducts (Hung Hom Bypass) while passing cleanly beneath overhead canopies (Star Ferry Bus Terminus) and pedestrian footbridges.
- **Time-Scrubbable Trip Simulation:** Play/Pause, timeline scrubber with clickable stop markers, speed multipliers (`0.5×`–`8×`), live telemetry (`km/h`, heading, altitude, ETA), and collapsible bilingual (`EN / 繁體中文`) route stop drawer.
- **4 Camera Modes & Lighting Presets:** Chase, Double-Decker Upper-Deck Front-Row POV, Aerial, and Free Roam; Day, Golden Hour Dusk, and Night lighting.

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `1` / `2` / `3` / `4` | Chase / Upper Deck / Aerial / Free camera |
| `←` / `→` | Previous / Next bus stop |

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Credits & Attribution

- **3D City Mesh, 3D Buildings & Basemap Imagery:** © Map & 3D Models from Lands Department, The Government of the Hong Kong Special Administrative Region ([Open3Dhk](https://3d.map.gov.hk/) / [CSDI Portal](https://portal.csdi.gov.hk/)).
- **Bus Route & Stop Data:** Kowloon Motor Bus (KMB) Open Data API ([data.etabus.gov.hk](https://data.etabus.gov.hk/)) & OpenStreetMap / OSRM road geometry.
- **3D Double-Decker Bus Model:** ["London Bus 3D"](https://github.com/vasyl-pavlyuchok/london-bus-3d) by Vasyl Pavlyuchok ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
