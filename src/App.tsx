import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CameraMode,
  EnvironmentMode,
  LightingMode,
  ProcessedRoute,
  QualityMode,
  RawRouteData,
  TelemetrySnapshot,
} from './types/route';
import { ROUTES } from './data/routes';
import { buildTelemetry, processRoute } from './engine/routeProcessor';
import { CesiumViewer } from './components/CesiumViewer';
import { HudOverlay } from './components/HudOverlay';

export default function App() {
  const [activeRouteId, setActiveRouteId] = useState<string>(ROUTES[0].id);
  const [rawRoute, setRawRoute] = useState<RawRouteData | null>(null);
  const [processedRoute, setProcessedRoute] = useState<ProcessedRoute | null>(null);
  const [bakedHeightsByRoute, setBakedHeightsByRoute] = useState<Record<string, number[]>>({});

  const timeRef = useRef<number>(0);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(1);
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [envMode, setEnvMode] = useState<EnvironmentMode>('mesh');
  const [lightingMode, setLightingMode] = useState<LightingMode>('day');
  const [qualityMode, setQualityMode] = useState<QualityMode>('balanced');
  const [apiKey, setApiKey] = useState<string>('');
  const [leftLaneOffsetM, setLeftLaneOffsetM] = useState<number>(0);
  const [headingOffsetDeg, setHeadingOffsetDeg] = useState<number>(0);
  const [recalibrateNonce, setRecalibrateNonce] = useState<number>(0);
  const [calibrationStatus, setCalibrationStatus] = useState<string | null>(null);
  const [calibrationPct, setCalibrationPct] = useState<number>(0);
  const [meshReady, setMeshReady] = useState<boolean>(false);
  const [pendingTiles, setPendingTiles] = useState<number>(0);
  const [preloadDone, setPreloadDone] = useState<boolean>(false);
  const [preloadStage, setPreloadStage] = useState<string>('Loading KMB 8P route & baked mesh heights…');
  const [routePreloadPct, setRoutePreloadPct] = useState<number>(8);
  const [tileError, setTileError] = useState<string | null>(null);
  const [flyToStopRequest, setFlyToStopRequest] = useState<{
    stopIndex: number;
    nonce: number;
  } | null>(null);
  const initialStartAppliedRef = useRef<string>('');

  // Load raw route JSON when activeRouteId changes
  useEffect(() => {
    const meta = ROUTES.find((r) => r.id === activeRouteId);
    if (!meta) return;

    let cancelled = false;
    Promise.all([
      fetch(meta.file).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<RawRouteData>;
      }),
      fetch(meta.file.replace(/\.json$/, '_heights.json'))
        .then((res) => (res.ok ? (res.json() as Promise<number[]>) : null))
        .catch(() => null),
    ])
      .then(([data, staticHeights]) => {
        if (cancelled) return;
        if (Array.isArray(staticHeights) && staticHeights.length > 0) {
          setBakedHeightsByRoute((prev) => ({
            ...prev,
            [`${meta.id}_mesh`]: staticHeights,
          }));
        }
        setRawRoute(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setTileError(`Failed to load route ${meta.label}: ${err.message}`);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeRouteId]);

  // Process route geometry & kinematics whenever rawRoute / lane offset / baked heights change
  useEffect(() => {
    if (!rawRoute) return;
    const meta = ROUTES.find((r) => r.id === activeRouteId) ?? ROUTES[0];
    const bakedKey = `${meta.id}_${envMode}`;
    const bakedHeights = bakedHeightsByRoute[bakedKey];

    const proc = processRoute(meta, rawRoute, {
      leftLaneOffsetM,
      cruiseSpeedKmh: 38,
      dwellSeconds: 8,
      // Safe TST waterfront ellipsoid fallback (~3.8m) while live/baked heights load
      baseHeightM: envMode === 'buildings' ? 0.1 : 3.8,
      bakedHeights,
    });
    setProcessedRoute(proc);

    // Start KMB 8P at 03:50 (230s) right on the Hung Hom Bypass approaching Tsim Sha Tsui
    if (initialStartAppliedRef.current !== meta.id) {
      initialStartAppliedRef.current = meta.id;
      if (meta.id === 'kmb-8p') {
        timeRef.current = Math.min(230, proc.totalDurationSec);
      } else {
        timeRef.current = 0;
      }
    } else {
      timeRef.current = Math.min(timeRef.current, proc.totalDurationSec);
    }

    setTelemetry(buildTelemetry(proc, timeRef.current));
  }, [rawRoute, activeRouteId, leftLaneOffsetM, bakedHeightsByRoute, envMode]);

  const handleTickTime = useCallback(
    (nextTimeSec: number) => {
      if (!processedRoute) return;
      setTelemetry(buildTelemetry(processedRoute, nextTimeSec));
    },
    [processedRoute]
  );

  const handleHeightsCalibrated = useCallback(
    (routeId: string, heights: number[]) => {
      const key = `${routeId}_${envMode}`;
      setBakedHeightsByRoute((prev) => ({ ...prev, [key]: heights }));
    },
    [envMode]
  );

  const handleMeshLoadState = useCallback(
    (pending: number, initialLoaded: boolean) => {
      setPendingTiles(pending);
      if (initialLoaded) setMeshReady(true);
    },
    []
  );

  const handleRoutePreloadProgress = useCallback(
    (pct: number, label: string, done: boolean) => {
      setRoutePreloadPct(pct);
      setPreloadStage(label);
      if (done) {
        window.setTimeout(() => setPreloadDone(true), 350);
      }
    },
    []
  );

  // Safety timeout: auto-dismiss preloader after 24s max even on slow/throttled connections
  useEffect(() => {
    if (preloadDone) return;
    const safety = window.setTimeout(() => setPreloadDone(true), 24000);
    return () => window.clearTimeout(safety);
  }, [preloadDone]);

  const handleScrub = useCallback(
    (t: number) => {
      if (!processedRoute) return;
      const clamped = Math.max(0, Math.min(processedRoute.totalDurationSec, t));
      timeRef.current = clamped;
      setTelemetry(buildTelemetry(processedRoute, clamped));
    },
    [processedRoute]
  );

  const handleRestart = useCallback(() => {
    handleScrub(0);
    setIsPlaying(true);
  }, [handleScrub]);

  const handleJumpStop = useCallback(
    (stopIndex: number) => {
      if (!processedRoute) return;
      const stop = processedRoute.stops[stopIndex];
      if (!stop) return;
      timeRef.current = stop.arrivalTimeSec;
      setTelemetry(buildTelemetry(processedRoute, stop.arrivalTimeSec));
      if (cameraMode === 'free') {
        setFlyToStopRequest((prev) => ({
          stopIndex,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      }
    },
    [processedRoute, cameraMode]
  );

  const handlePrevStop = useCallback(() => {
    if (!processedRoute || !telemetry) return;
    const t = telemetry.timeSec;
    let target = 0;
    for (let i = processedRoute.stops.length - 1; i >= 0; i--) {
      if (processedRoute.stops[i].arrivalTimeSec < t - 1.5) {
        target = i;
        break;
      }
    }
    handleJumpStop(target);
  }, [processedRoute, telemetry, handleJumpStop]);

  const handleNextStop = useCallback(() => {
    if (!processedRoute || !telemetry) return;
    const t = telemetry.timeSec;
    let target = processedRoute.stops.length - 1;
    for (let i = 0; i < processedRoute.stops.length; i++) {
      if (processedRoute.stops[i].arrivalTimeSec > t + 1.5) {
        target = i;
        break;
      }
    }
    handleJumpStop(target);
  }, [processedRoute, telemetry, handleJumpStop]);

  const handleSelectRoute = useCallback((routeId: string) => {
    if (routeId === activeRouteId) return;
    setActiveRouteId(routeId);
    setCalibrationStatus(null);
  }, [activeRouteId]);

  // Keyboard shortcuts (Space = play/pause, 1-4 = camera modes)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === '1') setCameraMode('chase');
      else if (e.key === '2') setCameraMode('upper-deck');
      else if (e.key === '3') setCameraMode('birdseye');
      else if (e.key === '4') setCameraMode('free');
      else if (e.code === 'ArrowLeft') handlePrevStop();
      else if (e.code === 'ArrowRight') handleNextStop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePrevStop, handleNextStop]);

  const preloadProgressPct = Math.min(100, Math.max(8, Math.round(routePreloadPct)));

  return (
    <div className="app-root">
      <CesiumViewer
        route={processedRoute}
        timeRef={timeRef}
        isPlaying={isPlaying && preloadDone}
        isPreloading={!preloadDone}
        speedMultiplier={speedMultiplier}
        cameraMode={cameraMode}
        envMode={envMode}
        lightingMode={lightingMode}
        qualityMode={qualityMode}
        apiKey={apiKey}
        headingOffsetDeg={headingOffsetDeg}
        wheelOffsetM={0.02}
        recalibrateNonce={recalibrateNonce}
        flyToStopRequest={flyToStopRequest}
        onTickTime={handleTickTime}
        onHeightsCalibrated={handleHeightsCalibrated}
        onCalibrationStatus={setCalibrationStatus}
        onCalibrationProgress={setCalibrationPct}
        onMeshLoadState={handleMeshLoadState}
        onRoutePreloadProgress={handleRoutePreloadProgress}
        onTileError={setTileError}
        onStopClicked={handleJumpStop}
      />

      {!preloadDone && (
        <div className="preload-overlay" role="status" aria-live="polite">
          <div className="preload-card glass-panel">
            <div className="preload-brand">
              <div className="kmb-pill" style={{ fontSize: 22, padding: '9px 14px' }}>
                8P
              </div>
              <div>
                <h1 className="preload-title">Tsim Sha Tsui 3D Bus Simulator</h1>
                <p className="preload-subtitle">
                  尖沙咀 3D 巴士模擬 · LandsD Open3Dhk Mesh
                </p>
              </div>
            </div>

            <div className="preload-bar-track">
              <div
                className="preload-bar-fill"
                style={{ width: `${preloadProgressPct}%` }}
              />
            </div>

            <div className="preload-meta">
              <span className="preload-stage">
                <span className="spinner" />
                {preloadStage}
              </span>
              <span className="preload-pct">{preloadProgressPct}%</span>
            </div>

            <div className="preload-footer">
              <span className="preload-tip">
                Caching Open3Dhk 3D mesh along KMB 8P before starting at <strong>03:50</strong>
              </span>
              <button
                className="chip-btn"
                onClick={() => setPreloadDone(true)}
              >
                Skip &amp; Start
              </button>
            </div>
          </div>
        </div>
      )}

      <HudOverlay
        activeRouteId={activeRouteId}
        route={processedRoute}
        telemetry={telemetry}
        isPlaying={isPlaying}
        speedMultiplier={speedMultiplier}
        cameraMode={cameraMode}
        envMode={envMode}
        lightingMode={lightingMode}
        qualityMode={qualityMode}
        apiKey={apiKey}
        leftLaneOffsetM={leftLaneOffsetM}
        headingOffsetDeg={headingOffsetDeg}
        calibrationStatus={calibrationStatus}
        tileError={tileError}
        onSelectRoute={handleSelectRoute}
        onTogglePlay={() => setIsPlaying((p) => !p)}
        onRestart={handleRestart}
        onScrub={handleScrub}
        onJumpStop={handleJumpStop}
        onPrevStop={handlePrevStop}
        onNextStop={handleNextStop}
        onChangeSpeed={setSpeedMultiplier}
        onChangeCamera={setCameraMode}
        onChangeEnv={setEnvMode}
        onChangeLighting={setLightingMode}
        onChangeQuality={setQualityMode}
        onChangeApiKey={setApiKey}
        onChangeLeftLaneOffset={setLeftLaneOffsetM}
        onChangeHeadingOffset={setHeadingOffsetDeg}
        onRecalibrate={() => setRecalibrateNonce((n) => n + 1)}
      />
    </div>
  );
}
