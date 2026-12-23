import { RouteMeta } from '../types/route';

const BASE_URL = import.meta.env.BASE_URL;

export const ROUTES: RouteMeta[] = [
  {
    id: 'kmb-8p',
    label: '8P',
    titleEn: 'Laguna Verde ↻ Tsim Sha Tsui',
    titleTc: '海逸豪園 ↻ 尖沙咀 (循環線)',
    badge: 'Circular · TST',
    note: 'KMB 8A was discontinued on 8 Nov 2026. Route 8P is its official circular replacement serving Whampoa & Tsim Sha Tsui.',
    file: `${BASE_URL}data/routes/kmb_8p.json`,
    isCircular: true,
    defaultHeadingDeg: 210,
  },
  {
    id: 'kmb-8-out',
    label: '8',
    titleEn: 'Star Ferry → Kowloon Station',
    titleTc: '尖沙咀碼頭 → 九龍站',
    badge: 'TST → West Kowloon',
    note: 'Also serves the Hung Hom ↔ Tsim Sha Tsui corridor formerly covered by KMB 8A.',
    file: `${BASE_URL}data/routes/kmb_8_out.json`,
    isCircular: false,
    defaultHeadingDeg: 85,
  },
];

// Official CSDI documented public key for LandsD 3D Tiles API (free open data)
export const DEFAULT_LANDSD_API_KEY = '3967f8f365694e0798af3e7678509421';

export const LANDSD_ENDPOINTS = {
  // Tile block 11 covers all of Kowloon (TST, Hung Hom, Whampoa, West Kowloon) + Victoria Harbour
  // & HK Island north shore (114.116°E–114.262°E, 22.247°N–22.355°N), avoiding 16 irrelevant far-away
  // New Territories / Lantau sub-tilesets that otherwise waste quota and trigger HTTP 429 when facing west.
  meshTileset: (key: string) =>
    `https://data.map.gov.hk/api/3d-data/meshmodel/WGS84/11/tileset.json?key=${encodeURIComponent(key)}`,
  buildingTileset: (key: string) =>
    `https://data.map.gov.hk/api/3d-data/3dsd/WGS84/building/tileset.json?key=${encodeURIComponent(key)}`,
  infrastructureTileset: (key: string) =>
    `https://data.map.gov.hk/api/3d-data/3dsd/WGS84/infrastructure/tileset.json?key=${encodeURIComponent(key)}`,
  imageryXyz:
    'https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/imagery/WGS84/{z}/{x}/{y}.png',
  basemapXyz:
    'https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png',
  labelEnXyz:
    'https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/label/hk/en/WGS84/{z}/{x}/{y}.png',
  labelTcXyz:
    'https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/label/hk/tc/WGS84/{z}/{x}/{y}.png',
};

export const BUS_MODEL_URL = `${BASE_URL}models/london-bus.glb`;
export const BUS_DIMENSIONS = {
  length: 11.23,
  width: 2.52,
  height: 4.3,
  upperDeckEyeHeight: 3.65,
};
