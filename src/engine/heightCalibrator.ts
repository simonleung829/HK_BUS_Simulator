import * as Cesium from 'cesium';
import { SamplePoint } from '../types/route';

// v5: carriageway-centered lane geometry (default leftLaneOffsetM = 0)
const CACHE_PREFIX = 'tst_bus_heights_v5_';

export function loadCachedHeights(
  cacheKey: string,
  expectedLength: number
): number[] | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + cacheKey);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.length === expectedLength) {
      return arr;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveCachedHeights(cacheKey: string, heights: number[]): void {
  try {
    localStorage.setItem(CACHE_PREFIX + cacheKey, JSON.stringify(heights));
  } catch {
    // ignore quota errors
  }
}

export function clearCachedHeights(cacheKey: string): void {
  try {
    localStorage.removeItem(CACHE_PREFIX + cacheKey);
  } catch {
    // ignore
  }
}

/**
 * Slope- & width-aware road elevation filter designed specifically for Hong Kong
 * photogrammetric 3D meshes (LandsD Open3Dhk):
 *
 * - PRESERVES road flyovers, ramps, and viaducts (continuous gradual grades <= 13%
 *   or elevated decks sustained for >= ~50 m, like Hung Hom Bypass / Chatham Rd).
 * - REJECTS pedestrian footbridges, highway gantry signs, bus shelters, and banyan
 *   tree canopies (narrow elevated spikes with steep vertical cliffs > 13% grade
 *   that drop quickly back down to road level).
 */
export function filterBridgeAndTreeSpikes(
  rawHeights: (number | null)[],
  distances: number[],
  defaultHeight = 6.5
): number[] {
  const n = rawHeights.length;
  const cleaned: (number | null)[] = rawHeights.map((h) => {
    if (h === null || !Number.isFinite(h)) return null;
    if (h < -12 || h > 120) return null;
    return h;
  });

  const validValues = cleaned.filter((v): v is number => v !== null);
  if (validValues.length < Math.max(5, Math.floor(n * 0.1))) {
    return new Array(n).fill(defaultHeight);
  }

  // Find a sensible initial road height (median of first 6 valid samples)
  const firstValid: number[] = [];
  for (let i = 0; i < n && firstValid.length < 6; i++) {
    if (cleaned[i] !== null) firstValid.push(cleaned[i] as number);
  }
  firstValid.sort((a, b) => a - b);
  const startH =
    firstValid.length > 0
      ? firstValid[Math.floor(firstValid.length / 2)]
      : defaultHeight;

  // Grade-aware spike filter:
  // Real HK urban flyovers/ramps rarely exceed ~8–10% grade; allow up to 13%
  // between adjacent samples so genuine ramps climb smoothly without clipping.
  const MAX_GRADE = 0.13; // m vertical per m horizontal
  const STEP_TOLERANCE_M = 0.9; // tolerate small curb/LOD noise

  const accepted: (number | null)[] = new Array(n).fill(null);
  let lastValidIdx = -1;
  let lastValidH = startH;

  for (let i = 0; i < n; i++) {
    const h = cleaned[i];
    if (h === null) continue;

    if (lastValidIdx === -1) {
      // Only lock onto the first sample if it's close to the opening local median
      if (Math.abs(h - startH) <= 2.5) {
        accepted[i] = h;
        lastValidIdx = i;
        lastValidH = h;
      }
      continue;
    }

    const ds = Math.max(1, distances[i] - distances[lastValidIdx]);
    const dh = h - lastValidH;
    const maxAllowedDelta = Math.max(STEP_TOLERANCE_M, ds * MAX_GRADE);

    if (Math.abs(dh) <= maxAllowedDelta) {
      // Smooth continuous road or flyover ramp — accept!
      accepted[i] = h;
      lastValidIdx = i;
      lastValidH = h;
      continue;
    }

    // Steep jump detected! Check whether this is:
    //  (a) a narrow overhead obstacle (footbridge, gantry sign, tree) OR a flat
    //      bus-terminus canopy roof (e.g. Star Ferry canopy ~6.7m over ~80-130m)
    //      that returns back to ground level, OR
    //  (b) a legitimate sustained elevation change that does not drop back down.
    // Real road flyovers (Hung Hom Bypass) climb via gradual ramps and already pass
    // the MAX_GRADE check above without triggering a cliff jump.
    let returnsToPrevLevelSoon = false;
    const lookAheadDistM = 190;
    let sustainedCount = 0;

    for (let j = i + 1; j < n; j++) {
      const aheadDs = distances[j] - distances[i];
      if (aheadDs > lookAheadDistM) break;
      const hj = cleaned[j];
      if (hj === null) continue;

      if (Math.abs(hj - lastValidH) <= 2.4) {
        // Road returns to the previous level within ~190m → canopy / bridge / tree!
        returnsToPrevLevelSoon = true;
        break;
      }
      if (Math.abs(hj - h) <= 3.5) {
        sustainedCount++;
      }
    }

    if (!returnsToPrevLevelSoon && sustainedCount >= 10) {
      // Truly sustained elevation change with no return to ground → accept!
      accepted[i] = h;
      lastValidIdx = i;
      lastValidH = h;
    }
    // Otherwise leave accepted[i] = null so it is interpolated underneath the canopy/bridge/tree.
  }

  // Also run a narrow median-spike cleanup pass to catch any isolated 1-point bumps
  // (e.g. a streetlight or bridge parapet edge right beside a ramp)
  for (let i = 1; i < n - 1; i++) {
    const h = accepted[i];
    if (h === null) continue;
    let prev = accepted[i - 1];
    let next = accepted[i + 1];
    if (prev !== null && next !== null) {
      const mid = 0.5 * (prev + next);
      if (h > mid + 1.8 && Math.abs(prev - next) < 2.5) {
        accepted[i] = null;
      }
    }
  }

  // Linear interpolation across rejected / missing gaps
  const filled: number[] = new Array(n).fill(startH);
  let lastIdx = -1;
  for (let i = 0; i < n; i++) {
    if (accepted[i] !== null) {
      const val = accepted[i] as number;
      if (lastIdx === -1) {
        for (let k = 0; k <= i; k++) filled[k] = val;
      } else {
        const startVal = filled[lastIdx];
        const dStart = distances[lastIdx];
        const dSpan = Math.max(0.01, distances[i] - dStart);
        for (let k = lastIdx + 1; k <= i; k++) {
          const t = (distances[k] - dStart) / dSpan;
          filled[k] = startVal + (val - startVal) * t;
        }
      }
      lastIdx = i;
    }
  }
  if (lastIdx !== -1 && lastIdx < n - 1) {
    const endVal = filled[lastIdx];
    for (let k = lastIdx + 1; k < n; k++) filled[k] = endVal;
  }

  // Gentle 1-pass triangular smoothing (radius 1 on ~12m spacing) so flyover ramps
  // stay crisp and accurate instead of getting flattened out
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = filled[Math.max(0, i - 1)];
    const cur = filled[i];
    const next = filled[Math.min(n - 1, i + 1)];
    out[i] = 0.2 * prev + 0.6 * cur + 0.2 * next;
  }
  return out;
}

/**
 * Samples LandsD 3D Mesh heights along a route using dense-enough spacing to capture
 * flyover ramps accurately, filters out narrow bridges/gantries/trees, and interpolates
 * back onto every `SamplePoint`.
 */
export async function calibrateRouteHeights(
  viewer: Cesium.Viewer,
  points: SamplePoint[],
  objectsToExclude: object[] = [],
  onProgress?: (pct: number) => void,
  stride = 3,
  priorityOrigin?: { lon: number; lat: number }
): Promise<number[]> {
  if (points.length === 0) return [];

  const sampleIndices: number[] = [];
  for (let i = 0; i < points.length; i += stride) {
    sampleIndices.push(i);
  }
  if (sampleIndices[sampleIndices.length - 1] !== points.length - 1) {
    sampleIndices.push(points.length - 1);
  }

  const cartos = sampleIndices.map((idx) =>
    Cesium.Cartographic.fromDegrees(points[idx].lon, points[idx].lat, 0)
  );
  const sampleDistances = sampleIndices.map((idx) => points[idx].distance);

  // Order height-sampling requests closest-to-farthest from the bus so background
  // calibration never steals bandwidth from the immediate 3D view around the bus.
  const queryOrder = cartos.map((_, idx) => idx);
  if (priorityOrigin) {
    queryOrder.sort((a, b) => {
      const pa = points[sampleIndices[a]];
      const pb = points[sampleIndices[b]];
      const da =
        (pa.lon - priorityOrigin.lon) ** 2 + (pa.lat - priorityOrigin.lat) ** 2;
      const db =
        (pb.lon - priorityOrigin.lon) ** 2 + (pb.lat - priorityOrigin.lat) ** 2;
      return da - db;
    });
  }

  const rawHeights: (number | null)[] = new Array(cartos.length).fill(null);
  const batchSize = 24;
  let doneCount = 0;

  const sampleWithTimeout = (slice: Cesium.Cartographic[], ms: number) =>
    Promise.race([
      viewer.scene.sampleHeightMostDetailed(slice, objectsToExclude),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('sampleHeight timeout')), ms)
      ),
    ]);

  for (let start = 0; start < queryOrder.length; start += batchSize) {
    if (viewer.isDestroyed()) return points.map((p) => p.height);
    const idxs = queryOrder.slice(start, start + batchSize);
    const slice = idxs.map((idx) => cartos[idx]);

    // Retry up to 2 times with a hard per-batch timeout so a stuck tile never freezes at 0%
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const sampled = await sampleWithTimeout(slice, 12000);
        let validInBatch = 0;
        for (let j = 0; j < sampled.length; j++) {
          const h = sampled[j]?.height;
          if (typeof h === 'number' && Number.isFinite(h)) {
            rawHeights[idxs[j]] = h;
            validInBatch++;
          }
        }
        if (validInBatch > 0 || attempt === 1) break;
      } catch {
        // timeout or transient error — fall back to quick currently-loaded sampleHeight
        for (let j = 0; j < slice.length; j++) {
          const h = viewer.scene.sampleHeight(slice[j], objectsToExclude);
          if (typeof h === 'number' && Number.isFinite(h)) {
            rawHeights[idxs[j]] = h;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    doneCount += slice.length;
    if (onProgress) {
      onProgress(Math.min(100, Math.round((doneCount / cartos.length) * 100)));
    }
    await new Promise((r) => setTimeout(r, 80));
  }

  const filteredSparse = filterBridgeAndTreeSpikes(
    rawHeights,
    sampleDistances,
    points[0].height
  );

  // Upsample back onto every point index
  const fullHeights: number[] = new Array(points.length);
  for (let s = 0; s < sampleIndices.length - 1; s++) {
    const i0 = sampleIndices[s];
    const i1 = sampleIndices[s + 1];
    const h0 = filteredSparse[s];
    const h1 = filteredSparse[s + 1];
    const span = Math.max(1, i1 - i0);
    for (let i = i0; i <= i1; i++) {
      fullHeights[i] = h0 + ((h1 - h0) * (i - i0)) / span;
    }
  }

  return fullHeights;
}
