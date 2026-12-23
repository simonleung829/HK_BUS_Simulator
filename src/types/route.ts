export interface RawStop {
  seq: number;
  stopId: string;
  nameEn: string;
  nameTc: string;
  lat: number;
  lon: number;
}

export interface RawRouteData {
  route: string;
  bound: string;
  serviceType: string;
  isCircular: boolean;
  origEn: string;
  origTc: string;
  destEn: string;
  destTc: string;
  distanceMeters: number;
  generatedAt: string;
  source: string;
  stops: RawStop[];
  coordinates: [number, number][]; // [lon, lat]
}

export interface RouteMeta {
  id: string;
  label: string;
  titleEn: string;
  titleTc: string;
  badge: string;
  note?: string;
  file: string;
  isCircular: boolean;
  defaultHeadingDeg: number;
}

export interface SamplePoint {
  distance: number; // meters along route
  lon: number;
  lat: number;
  height: number; // WGS84 ellipsoidal height in meters
  headingRad: number; // radians clockwise from North (0 = N, PI/2 = E)
  curvature: number; // rad/m
  speedLimitMps: number;
}

export interface SnappedStop extends RawStop {
  distance: number; // meters along route
  pointIndex: number;
  arrivalTimeSec: number;
  departureTimeSec: number;
  dwellSec: number;
  height: number;
}

export interface TimelineFrame {
  timeSec: number;
  distance: number;
  lon: number;
  lat: number;
  height: number;
  speedMps: number;
  headingRad: number;
  pitchRad: number;
  stopIndex: number; // >=0 when stopped at that stop
  isStopped: boolean;
}

export interface ProcessedRoute {
  meta: RouteMeta;
  raw: RawRouteData;
  totalDistance: number;
  totalDurationSec: number;
  points: SamplePoint[];
  stops: SnappedStop[];
  frames: TimelineFrame[];
  heightsCalibrated: boolean;
}

export interface TelemetrySnapshot {
  timeSec: number;
  totalDurationSec: number;
  progress: number; // 0..1
  distanceMeters: number;
  totalDistanceMeters: number;
  speedKmh: number;
  headingDeg: number;
  altitudeM: number;
  lon: number;
  lat: number;
  isStopped: boolean;
  currentStop: SnappedStop | null;
  nextStop: SnappedStop | null;
  distToNextStopM: number;
  etaToNextStopSec: number;
  lastPassedStopIndex: number;
}

export type CameraMode = 'chase' | 'upper-deck' | 'birdseye' | 'free';
export type EnvironmentMode = 'mesh' | 'buildings';
export type LightingMode = 'day' | 'dusk' | 'night';
export type QualityMode = 'low' | 'balanced' | 'high';
