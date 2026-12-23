import {
  ProcessedRoute,
  RawRouteData,
  RouteMeta,
  SamplePoint,
  SnappedStop,
  TelemetrySnapshot,
  TimelineFrame,
} from '../types/route';

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function haversineMeters(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Bearing clockwise from True North (0 = North, PI/2 = East, PI = South, 3PI/2 = West)
 */
export function bearingRad(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number
): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const brng = Math.atan2(y, x);
  return (brng + 2 * Math.PI) % (2 * Math.PI);
}

export function normalizeAngleDiff(a: number, b: number): number {
  let diff = a - b;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  return diff;
}

export function lerpAngle(a: number, b: number, t: number): number {
  const diff = normalizeAngleDiff(b, a);
  return (a + diff * t + 2 * Math.PI) % (2 * Math.PI);
}

/**
 * Offset a [lon, lat] coordinate laterally by `offsetMeters` to the LEFT of travel bearing.
 * Hong Kong drives on the left-hand side of the road!
 */
function offsetLeftMeters(
  lon: number,
  lat: number,
  travelBearingRad: number,
  offsetMeters: number
): [number, number] {
  if (Math.abs(offsetMeters) < 1e-4) return [lon, lat];
  const leftBearing = travelBearingRad - Math.PI / 2;
  const dEast = Math.sin(leftBearing) * offsetMeters;
  const dNorth = Math.cos(leftBearing) * offsetMeters;
  const cosLat = Math.cos(lat * DEG_TO_RAD);
  const newLon = lon + (dEast / (EARTH_RADIUS_M * cosLat)) * RAD_TO_DEG;
  const newLat = lat + (dNorth / EARTH_RADIUS_M) * RAD_TO_DEG;
  return [newLon, newLat];
}

/**
 * Resample raw [lon, lat] polyline to uniform spacing (~stepM meters)
 * and smooth sharp vertex kinks so the bus corners smoothly.
 */
function resamplePolyline(
  coords: [number, number][],
  stepM = 4.0
): { coords: [number, number][]; cumDist: number[]; totalDist: number } {
  const rawCum: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    rawCum.push(
      rawCum[i - 1] +
        haversineMeters(
          coords[i - 1][0],
          coords[i - 1][1],
          coords[i][0],
          coords[i][1]
        )
    );
  }
  const totalDist = rawCum[rawCum.length - 1];
  const count = Math.max(2, Math.round(totalDist / stepM));
  const outCoords: [number, number][] = [];
  const outCum: number[] = [];

  let segIdx = 0;
  for (let k = 0; k <= count; k++) {
    const targetD = (k / count) * totalDist;
    while (segIdx < rawCum.length - 2 && rawCum[segIdx + 1] < targetD) {
      segIdx++;
    }
    const d0 = rawCum[segIdx];
    const d1 = rawCum[segIdx + 1];
    const t = d1 > d0 ? (targetD - d0) / (d1 - d0) : 0;
    const lon = coords[segIdx][0] + (coords[segIdx + 1][0] - coords[segIdx][0]) * t;
    const lat = coords[segIdx][1] + (coords[segIdx + 1][1] - coords[segIdx][1]) * t;
    outCoords.push([lon, lat]);
    outCum.push(targetD);
  }

  // Light 3-pass corner smoothing (preserves start/end)
  let smoothed = outCoords;
  for (let pass = 0; pass < 2; pass++) {
    const next: [number, number][] = [smoothed[0]];
    for (let i = 1; i < smoothed.length - 1; i++) {
      next.push([
        0.2 * smoothed[i - 1][0] + 0.6 * smoothed[i][0] + 0.2 * smoothed[i + 1][0],
        0.2 * smoothed[i - 1][1] + 0.6 * smoothed[i][1] + 0.2 * smoothed[i + 1][1],
      ]);
    }
    next.push(smoothed[smoothed.length - 1]);
    smoothed = next;
  }

  // Recompute cumulative distances on smoothed polyline
  const finalCum: number[] = [0];
  for (let i = 1; i < smoothed.length; i++) {
    finalCum.push(
      finalCum[i - 1] +
        haversineMeters(
          smoothed[i - 1][0],
          smoothed[i - 1][1],
          smoothed[i][0],
          smoothed[i][1]
        )
    );
  }
  return {
    coords: smoothed,
    cumDist: finalCum,
    totalDist: finalCum[finalCum.length - 1],
  };
}

export interface ProcessRouteOptions {
  leftLaneOffsetM?: number; // ~1.8m for HK left-hand carriageway
  cruiseSpeedKmh?: number; // 38 km/h typical urban TST cruise
  dwellSeconds?: number; // 8s dwell at intermediate stops
  baseHeightM?: number; // default fallback road height before 3D calibration
  bakedHeights?: number[]; // optional pre-calibrated heights aligned with points
}

export function processRoute(
  meta: RouteMeta,
  raw: RawRouteData,
  options: ProcessRouteOptions = {}
): ProcessedRoute {
  const leftLaneOffsetM = options.leftLaneOffsetM ?? 0;
  const cruiseSpeedMps = (options.cruiseSpeedKmh ?? 38) / 3.6;
  const dwellSeconds = options.dwellSeconds ?? 8;
  const baseHeightM = options.baseHeightM ?? 6.5;

  const { coords, cumDist, totalDist } = resamplePolyline(raw.coordinates, 4.0);

  // Compute smoothed tangent headings & apply HK left-lane offset
  const rawHeadings: number[] = coords.map((_, i) => {
    const i0 = Math.max(0, i - 2);
    const i1 = Math.min(coords.length - 1, i + 2);
    return bearingRad(coords[i0][0], coords[i0][1], coords[i1][0], coords[i1][1]);
  });

  // Apply left-hand offset using smoothed local heading
  const laneCoords: [number, number][] = coords.map((c, i) =>
    offsetLeftMeters(c[0], c[1], rawHeadings[i], leftLaneOffsetM)
  );

  // Recompute sample points with curvature-based speed limits
  const points: SamplePoint[] = laneCoords.map((c, i) => {
    const iPrev = Math.max(0, i - 3);
    const iNext = Math.min(laneCoords.length - 1, i + 3);
    const hPrev = bearingRad(
      laneCoords[iPrev][0],
      laneCoords[iPrev][1],
      c[0],
      c[1]
    );
    const hNext = bearingRad(
      c[0],
      c[1],
      laneCoords[iNext][0],
      laneCoords[iNext][1]
    );
    const segLen = Math.max(1, cumDist[iNext] - cumDist[iPrev]);
    const curvature =
      i === 0 || i === laneCoords.length - 1
        ? 0
        : Math.abs(normalizeAngleDiff(hNext, hPrev)) / segLen;

    // Slow down realistically for sharp TST turns & junctions
    // curvature > 0.04 rad/m (~25m radius turn) -> ~14 km/h
    // curvature > 0.015 rad/m (~65m curve) -> ~24 km/h
    let speedLimitMps = cruiseSpeedMps;
    if (curvature > 0.01) {
      const lateralAccelLimit = 1.6; // m/s^2 comfortable for double-decker bus
      const curveSpeed = Math.sqrt(lateralAccelLimit / curvature);
      speedLimitMps = Math.max(4.0, Math.min(cruiseSpeedMps, curveSpeed));
    }

    const h =
      options.bakedHeights && options.bakedHeights.length === laneCoords.length
        ? options.bakedHeights[i]
        : baseHeightM;

    return {
      distance: cumDist[i],
      lon: c[0],
      lat: c[1],
      height: h,
      headingRad: rawHeadings[i],
      curvature,
      speedLimitMps,
    };
  });

  // Snap stops monotonically along resampled points
  const snappedStops: SnappedStop[] = [];
  let lastPointIdx = 0;

  for (let si = 0; si < raw.stops.length; si++) {
    const s = raw.stops[si];
    let bestIdx = lastPointIdx;
    if (si === 0) {
      bestIdx = 0;
    } else if (si === raw.stops.length - 1) {
      bestIdx = points.length - 1;
    } else {
      let bestDist = Infinity;
      const searchEnd = points.length - 1;
      for (let i = lastPointIdx + 1; i < searchEnd; i++) {
        const d = haversineMeters(points[i].lon, points[i].lat, s.lon, s.lat);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
        // Stop early once we found a very close match and moved past it
        if (bestDist < 30 && d > bestDist + 35) {
          break;
        }
      }
    }
    lastPointIdx = bestIdx;
    snappedStops.push({
      ...s,
      distance: points[bestIdx].distance,
      pointIndex: bestIdx,
      arrivalTimeSec: 0,
      departureTimeSec: 0,
      dwellSec:
        si === 0 ? 3 : si === raw.stops.length - 1 ? 4 : dwellSeconds,
      height: points[bestIdx].height,
    });
  }

  // Forward-backward speed profile pass respecting stops & curvature
  const maxAccel = 1.1; // m/s^2 realistic double-decker departure
  const maxDecel = 1.45; // m/s^2 smooth passenger braking
  const stopIdxSet = new Set(snappedStops.map((s) => s.pointIndex));

  const targetSpeed = points.map((p, i) =>
    stopIdxSet.has(i) ? 0 : p.speedLimitMps
  );

  // Forward pass (acceleration limit)
  for (let i = 1; i < points.length; i++) {
    const ds = Math.max(0.01, points[i].distance - points[i - 1].distance);
    const vMax = Math.sqrt(Math.max(0, targetSpeed[i - 1] ** 2 + 2 * maxAccel * ds));
    targetSpeed[i] = Math.min(targetSpeed[i], vMax);
  }
  // Backward pass (braking limit into stops & curves)
  for (let i = points.length - 2; i >= 0; i--) {
    const ds = Math.max(0.01, points[i + 1].distance - points[i].distance);
    const vMax = Math.sqrt(Math.max(0, targetSpeed[i + 1] ** 2 + 2 * maxDecel * ds));
    targetSpeed[i] = Math.min(targetSpeed[i], vMax);
  }

  // Build time-indexed frames with dwell pauses at every stop
  const frames: TimelineFrame[] = [];
  let t = 0;

  // Map pointIndex -> stop array index
  const pointToStopIdx = new Map<number, number>();
  snappedStops.forEach((s, idx) => pointToStopIdx.set(s.pointIndex, idx));

  const computePitch = (idx: number): number => {
    // Use ~±8m lookahead (matching the 11.2m bus wheelbase) for realistic flyover ramp pitch
    const i0 = Math.max(0, idx - 2);
    const i1 = Math.min(points.length - 1, idx + 2);
    const dRun = Math.max(1, points[i1].distance - points[i0].distance);
    const dRise = points[i1].height - points[i0].height;
    return Math.max(-0.18, Math.min(0.18, Math.atan2(dRise, dRun)));
  };

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const pitch = computePitch(i);

    if (i > 0) {
      const prev = points[i - 1];
      const ds = p.distance - prev.distance;
      // Avoid zero-division near stops using a small effective speed floor for segment transition
      const vAvg = Math.max(1.2, 0.5 * (targetSpeed[i - 1] + targetSpeed[i]));
      t += ds / vAvg;
    }

    const stopIdx = pointToStopIdx.get(i);
    if (stopIdx !== undefined) {
      const stop = snappedStops[stopIdx];
      stop.arrivalTimeSec = t;
      stop.departureTimeSec = t + stop.dwellSec;

      frames.push({
        timeSec: t,
        distance: p.distance,
        lon: p.lon,
        lat: p.lat,
        height: p.height,
        speedMps: 0,
        headingRad: p.headingRad,
        pitchRad: pitch,
        stopIndex: stopIdx,
        isStopped: true,
      });

      t += stop.dwellSec;
      frames.push({
        timeSec: t,
        distance: p.distance,
        lon: p.lon,
        lat: p.lat,
        height: p.height,
        speedMps: 0,
        headingRad: p.headingRad,
        pitchRad: pitch,
        stopIndex: stopIdx,
        isStopped: true,
      });
    } else {
      frames.push({
        timeSec: t,
        distance: p.distance,
        lon: p.lon,
        lat: p.lat,
        height: p.height,
        speedMps: targetSpeed[i],
        headingRad: p.headingRad,
        pitchRad: pitch,
        stopIndex: -1,
        isStopped: false,
      });
    }
  }

  return {
    meta,
    raw,
    totalDistance: totalDist,
    totalDurationSec: t,
    points,
    stops: snappedStops,
    frames,
    heightsCalibrated: Boolean(
      options.bakedHeights && options.bakedHeights.length === points.length
    ),
  };
}

/**
 * Fast O(log n) binary-search interpolation of bus kinematics at simulation time `timeSec`.
 */
export function sampleFrameAtTime(
  route: ProcessedRoute,
  timeSec: number
): TimelineFrame {
  const { frames } = route;
  if (frames.length === 0) {
    throw new Error('Route has no timeline frames');
  }
  if (timeSec <= frames[0].timeSec) return frames[0];
  if (timeSec >= frames[frames.length - 1].timeSec)
    return frames[frames.length - 1];

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timeSec <= timeSec) lo = mid;
    else hi = mid;
  }

  const a = frames[lo];
  const b = frames[hi];
  const span = b.timeSec - a.timeSec;
  const alpha = span > 1e-6 ? (timeSec - a.timeSec) / span : 0;

  // If both endpoints are stopped at the same stop, keep stationary
  if (a.isStopped && b.isStopped && a.stopIndex === b.stopIndex) {
    return { ...a, timeSec };
  }

  return {
    timeSec,
    distance: a.distance + (b.distance - a.distance) * alpha,
    lon: a.lon + (b.lon - a.lon) * alpha,
    lat: a.lat + (b.lat - a.lat) * alpha,
    height: a.height + (b.height - a.height) * alpha,
    speedMps: a.speedMps + (b.speedMps - a.speedMps) * alpha,
    headingRad: lerpAngle(a.headingRad, b.headingRad, alpha),
    pitchRad: a.pitchRad + (b.pitchRad - a.pitchRad) * alpha,
    stopIndex: -1,
    isStopped: false,
  };
}

export function buildTelemetry(
  route: ProcessedRoute,
  timeSec: number
): TelemetrySnapshot {
  const frame = sampleFrameAtTime(route, timeSec);
  const currentStop =
    frame.stopIndex >= 0 ? route.stops[frame.stopIndex] ?? null : null;

  let lastPassedStopIndex = 0;
  let nextStop: SnappedStop | null = null;
  for (let i = 0; i < route.stops.length; i++) {
    const s = route.stops[i];
    if (s.arrivalTimeSec <= timeSec + 0.05) {
      lastPassedStopIndex = i;
    } else {
      nextStop = s;
      break;
    }
  }
  if (!nextStop && route.stops.length > 0) {
    nextStop = route.stops[route.stops.length - 1];
  }

  const distToNextStopM = nextStop
    ? Math.max(0, nextStop.distance - frame.distance)
    : 0;
  const etaToNextStopSec = nextStop
    ? Math.max(0, nextStop.arrivalTimeSec - timeSec)
    : 0;

  return {
    timeSec: frame.timeSec,
    totalDurationSec: route.totalDurationSec,
    progress:
      route.totalDurationSec > 0
        ? Math.min(1, Math.max(0, frame.timeSec / route.totalDurationSec))
        : 0,
    distanceMeters: frame.distance,
    totalDistanceMeters: route.totalDistance,
    speedKmh: frame.speedMps * 3.6,
    headingDeg: ((frame.headingRad * RAD_TO_DEG) % 360 + 360) % 360,
    altitudeM: frame.height,
    lon: frame.lon,
    lat: frame.lat,
    isStopped: frame.isStopped,
    currentStop,
    nextStop,
    distToNextStopM,
    etaToNextStopSec,
    lastPassedStopIndex,
  };
}

export function formatTimeMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}
