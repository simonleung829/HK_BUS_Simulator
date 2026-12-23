import { useState } from 'react';
import {
  Building2,
  Bus,
  Compass,
  Eye,
  Info,
  Layers,
  List,
  Moon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  SkipBack,
  SkipForward,
  Sun,
  Sunset,
  Video,
  X,
} from 'lucide-react';
import {
  CameraMode,
  EnvironmentMode,
  LightingMode,
  ProcessedRoute,
  QualityMode,
  TelemetrySnapshot,
} from '../types/route';
import { ROUTES } from '../data/routes';
import { formatTimeMMSS } from '../engine/routeProcessor';

interface HudOverlayProps {
  activeRouteId: string;
  route: ProcessedRoute | null;
  telemetry: TelemetrySnapshot | null;
  isPlaying: boolean;
  speedMultiplier: number;
  cameraMode: CameraMode;
  envMode: EnvironmentMode;
  lightingMode: LightingMode;
  qualityMode: QualityMode;
  apiKey: string;
  leftLaneOffsetM: number;
  headingOffsetDeg: number;
  calibrationStatus: string | null;
  tileError: string | null;
  onSelectRoute: (routeId: string) => void;
  onTogglePlay: () => void;
  onRestart: () => void;
  onScrub: (timeSec: number) => void;
  onJumpStop: (stopIndex: number) => void;
  onPrevStop: () => void;
  onNextStop: () => void;
  onChangeSpeed: (mult: number) => void;
  onChangeCamera: (mode: CameraMode) => void;
  onChangeEnv: (mode: EnvironmentMode) => void;
  onChangeLighting: (mode: LightingMode) => void;
  onChangeQuality: (mode: QualityMode) => void;
  onChangeApiKey: (key: string) => void;
  onChangeLeftLaneOffset: (m: number) => void;
  onChangeHeadingOffset: (deg: number) => void;
  onRecalibrate: () => void;
}

const SPEED_OPTIONS = [0.5, 1, 2, 4, 8];

export function HudOverlay({
  activeRouteId,
  route,
  telemetry,
  isPlaying,
  speedMultiplier,
  cameraMode,
  envMode,
  lightingMode,
  qualityMode,
  apiKey,
  leftLaneOffsetM,
  headingOffsetDeg,
  calibrationStatus,
  tileError,
  onSelectRoute,
  onTogglePlay,
  onRestart,
  onScrub,
  onJumpStop,
  onPrevStop,
  onNextStop,
  onChangeSpeed,
  onChangeCamera,
  onChangeEnv,
  onChangeLighting,
  onChangeQuality,
  onChangeApiKey,
  onChangeLeftLaneOffset,
  onChangeHeadingOffset,
  onRecalibrate,
}: HudOverlayProps) {
  const [stopsOpen, setStopsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showNote, setShowNote] = useState(true);

  const activeMeta = ROUTES.find((r) => r.id === activeRouteId) ?? ROUTES[0];
  const progressPct = telemetry ? telemetry.progress * 100 : 0;

  return (
    <div className="hud-layer">
      {/* TOP ROW */}
      <div className="hud-top-row">
        {/* TOP-LEFT: Route Selector + Live Stop Banner */}
        <div className="hud-top-left">
          <div className="glass-panel brand-card">
            <div className="brand-header">
              <div className="route-badge-group">
                <div className="kmb-pill">{activeMeta.label}</div>
                <div className="route-titles">
                  <div className="route-title-en">{activeMeta.titleEn}</div>
                  <div className="route-title-tc">{activeMeta.titleTc}</div>
                </div>
              </div>
              <button
                className="icon-btn"
                title="Route info"
                onClick={() => setShowNote((v) => !v)}
              >
                <Info size={14} />
              </button>
            </div>

            <div className="route-switcher">
              {ROUTES.map((r) => (
                <button
                  key={r.id}
                  className={`chip-btn ${r.id === activeRouteId ? 'active' : ''}`}
                  onClick={() => onSelectRoute(r.id)}
                >
                  <Bus size={12} />
                  KMB {r.label}
                  <span style={{ opacity: 0.78, fontWeight: 400 }}>
                    {r.isCircular ? 'Loop' : 'TST→KLN'}
                  </span>
                </button>
              ))}
              {route && activeMeta.id === 'kmb-8p' && (
                <button
                  className="chip-btn"
                  title="Jump directly to Star Ferry / Harbour City"
                  onClick={() => onJumpStop(5)}
                >
                  Star Ferry
                </button>
              )}
            </div>

            {showNote && activeMeta.note && (
              <div className="route-note">
                <Info size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{activeMeta.note}</span>
              </div>
            )}
          </div>

          {/* Current / Next Stop Card */}
          {telemetry && (
            <div className="glass-panel stop-banner">
              <div className="stop-banner-label">
                <span>
                  <span
                    className={`status-dot ${
                      telemetry.isStopped ? 'stopped' : 'moving'
                    }`}
                  />
                  {telemetry.isStopped && telemetry.currentStop
                    ? `Boarding · Stop ${telemetry.currentStop.seq}`
                    : telemetry.nextStop
                      ? `Next Stop · #${telemetry.nextStop.seq}`
                      : 'Arrived'}
                </span>
                <span>
                  {telemetry.headingDeg.toFixed(0).padStart(3, '0')}° ·{' '}
                  {telemetry.altitudeM.toFixed(1)}m
                </span>
              </div>

              <div className="stop-banner-name-en">
                {telemetry.isStopped && telemetry.currentStop
                  ? telemetry.currentStop.nameEn
                  : telemetry.nextStop?.nameEn ?? '—'}
              </div>
              <div className="stop-banner-name-tc">
                {telemetry.isStopped && telemetry.currentStop
                  ? telemetry.currentStop.nameTc
                  : telemetry.nextStop?.nameTc ?? ''}
              </div>

              <div className="stop-banner-meta">
                {telemetry.isStopped ? (
                  <span>Dwell stop · Departing soon</span>
                ) : (
                  <>
                    <span>
                      {(telemetry.distToNextStopM / 1000).toFixed(2)} km away
                    </span>
                    <span>ETA {formatTimeMMSS(telemetry.etaToNextStopSec)}</span>
                  </>
                )}
                <span>
                  {(telemetry.distanceMeters / 1000).toFixed(2)} /{' '}
                  {(telemetry.totalDistanceMeters / 1000).toFixed(2)} km
                </span>
              </div>
            </div>
          )}

          {tileError && <div className="error-toast">{tileError}</div>}
        </div>

        {/* TOP-RIGHT: Cameras, Environment, Lighting, Stops, Settings */}
        <div className="hud-top-right">
          <div className="glass-panel control-toolbar">
            {/* Camera Modes */}
            <button
              className={`icon-btn ${cameraMode === 'chase' ? 'active' : ''}`}
              onClick={() => onChangeCamera('chase')}
              title="Chase Camera"
            >
              <Video size={14} /> Chase
            </button>
            <button
              className={`icon-btn ${cameraMode === 'upper-deck' ? 'active' : ''}`}
              onClick={() => onChangeCamera('upper-deck')}
              title="Double-Decker Upper-Deck Front Row POV"
            >
              <Eye size={14} /> Upper Deck
            </button>
            <button
              className={`icon-btn ${cameraMode === 'birdseye' ? 'active' : ''}`}
              onClick={() => onChangeCamera('birdseye')}
              title="Bird's-Eye Follow"
            >
              <Compass size={14} /> Aerial
            </button>
            <button
              className={`icon-btn ${cameraMode === 'free' ? 'active' : ''}`}
              onClick={() => onChangeCamera('free')}
              title="Free Roam Camera"
            >
              Free
            </button>

            <div className="toolbar-divider" />

            {/* LandsD Open3Dhk Layer Mode */}
            <button
              className={`icon-btn ${envMode === 'mesh' ? 'active' : ''}`}
              onClick={() => onChangeEnv('mesh')}
              title="Open3Dhk LandsD 3D Mesh Model (3d.map.gov.hk)"
            >
              <Layers size={14} /> Open3D Mesh
            </button>
            <button
              className={`icon-btn ${envMode === 'buildings' ? 'active' : ''}`}
              onClick={() => onChangeEnv('buildings')}
              title="LandsD 3D Buildings + Infrastructure"
            >
              <Building2 size={14} /> 3D Bldgs
            </button>

            <div className="toolbar-divider" />

            {/* Lighting */}
            <button
              className={`icon-btn ${lightingMode === 'day' ? 'active' : ''}`}
              onClick={() => onChangeLighting('day')}
              title="Daylight"
            >
              <Sun size={14} />
            </button>
            <button
              className={`icon-btn ${lightingMode === 'dusk' ? 'active' : ''}`}
              onClick={() => onChangeLighting('dusk')}
              title="Golden Hour"
            >
              <Sunset size={14} />
            </button>
            <button
              className={`icon-btn ${lightingMode === 'night' ? 'active' : ''}`}
              onClick={() => onChangeLighting('night')}
              title="Night Mode"
            >
              <Moon size={14} />
            </button>

            <div className="toolbar-divider" />

            <button
              className={`icon-btn ${stopsOpen ? 'active' : ''}`}
              onClick={() => {
                setStopsOpen((v) => !v);
                setSettingsOpen(false);
              }}
              title="Route Stops"
            >
              <List size={14} /> Stops
            </button>
            <button
              className={`icon-btn ${settingsOpen ? 'active' : ''}`}
              onClick={() => {
                setSettingsOpen((v) => !v);
                setStopsOpen(false);
              }}
              title="Simulation & API Settings"
            >
              <Settings size={14} />
            </button>
          </div>

          {calibrationStatus && (
            <div className="glass-panel status-pill">
              <div className="spinner" />
              <span>{calibrationStatus}</span>
            </div>
          )}

          {settingsOpen && (
            <div className="glass-panel settings-popover">
              <div className="settings-title">
                <span>Simulation & LandsD Settings</span>
                <button
                  className="icon-btn"
                  style={{ padding: 3 }}
                  onClick={() => setSettingsOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <span>3D Tiles Quality</span>
                  <span style={{ color: '#fff', textTransform: 'capitalize' }}>
                    {qualityMode}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  {(['low', 'balanced', 'high'] as QualityMode[]).map((q) => (
                    <button
                      key={q}
                      className={`chip-btn ${qualityMode === q ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center', textTransform: 'capitalize' }}
                      onClick={() => onChangeQuality(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <span>Lane Center Trim</span>
                  <span style={{ fontFamily: 'JetBrains Mono' }}>
                    {leftLaneOffsetM > 0 ? `+${leftLaneOffsetM.toFixed(1)}` : leftLaneOffsetM.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={-3.0}
                  max={3.0}
                  step={0.3}
                  value={leftLaneOffsetM}
                  onChange={(e) => onChangeLeftLaneOffset(parseFloat(e.target.value))}
                />
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <span>Model Heading Trim</span>
                  <span style={{ fontFamily: 'JetBrains Mono' }}>
                    {headingOffsetDeg > 0 ? `+${headingOffsetDeg}` : headingOffsetDeg}°
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  {[-90, 0, 90, 180].map((deg) => (
                    <button
                      key={deg}
                      className={`chip-btn ${headingOffsetDeg === deg ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => onChangeHeadingOffset(deg)}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <span>Custom LandsD API Key (optional)</span>
                </div>
                <input
                  type="text"
                  className="setting-input"
                  placeholder="Using public CSDI Open3D key"
                  value={apiKey}
                  onChange={(e) => onChangeApiKey(e.target.value)}
                />
                <span style={{ fontSize: 10, color: '#94a3b8', lineHeight: 1.35 }}>
                  Free personal key from 3d.map.gov.hk avoids shared-key HTTP 429 throttling.
                </span>
              </div>

              <button
                className="chip-btn gold-active"
                style={{ justifyContent: 'center', padding: '7px 10px' }}
                onClick={onRecalibrate}
              >
                <RefreshCw size={12} /> Recalibrate Road Heights
              </button>
            </div>
          )}

          {/* COLLAPSIBLE ROUTE STOPS DRAWER — docked cleanly below toolbar */}
          {stopsOpen && route && (
            <div className="glass-panel stops-drawer">
              <div className="stops-drawer-header">
                <span>
                  KMB {route.meta.label} Stops ({route.stops.length})
                </span>
                <button
                  className="icon-btn"
                  style={{ padding: 3 }}
                  onClick={() => setStopsOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="stops-list">
                {route.stops.map((s, idx) => {
                  const lastPassed = telemetry?.lastPassedStopIndex ?? 0;
                  const isCurrent =
                    (telemetry?.isStopped && telemetry?.currentStop?.seq === s.seq) ||
                    idx === lastPassed;
                  const isPassed = idx < lastPassed;
                  const isLast = idx === route.stops.length - 1;
                  return (
                    <button
                      key={`${s.stopId}-${s.seq}`}
                      className={`stop-item ${isCurrent ? 'active' : ''}`}
                      onClick={() => onJumpStop(idx)}
                    >
                      <div className="stop-node-col">
                        <div
                          className={`stop-node ${
                            isCurrent ? 'current' : isPassed ? 'passed' : ''
                          }`}
                        />
                        {!isLast && (
                          <div className={`stop-line ${isPassed ? 'passed' : ''}`} />
                        )}
                      </div>
                      <div className="stop-info">
                        <div className="stop-info-en">
                          {s.seq}. {s.nameEn}
                        </div>
                        <div className="stop-info-tc">{s.nameTc}</div>
                      </div>
                      <div className="stop-time">
                        {formatTimeMMSS(s.arrivalTimeSec)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* BOTTOM PLAYBACK DOCK */}
      <div className="hud-bottom">
        <div className="glass-panel playback-dock">
          {/* Interactive Timeline Scrubber with Stop Ticks */}
          <div className="scrubber-wrap">
            <div className="scrubber-track">
              <div
                className="scrubber-fill"
                style={{ width: `${progressPct}%` }}
              />
              {route &&
                route.totalDurationSec > 0 &&
                route.stops.map((s, idx) => {
                  const pct = (s.arrivalTimeSec / route.totalDurationSec) * 100;
                  return (
                    <div
                      key={`${s.stopId}-tick-${idx}`}
                      className="scrubber-stop-tick"
                      style={{ left: `${pct}%` }}
                      title={`#${s.seq} ${s.nameEn} (${formatTimeMMSS(
                        s.arrivalTimeSec
                      )})`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onJumpStop(idx);
                      }}
                    />
                  );
                })}
              <div
                className="scrubber-thumb-visual"
                style={{ left: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              className="scrubber-input"
              min={0}
              max={route?.totalDurationSec ?? 100}
              step={0.1}
              value={telemetry?.timeSec ?? 0}
              onChange={(e) => onScrub(parseFloat(e.target.value))}
              aria-label="Trip timeline scrubber"
            />
          </div>

          <div className="playback-controls-row">
            <div className="telemetry-strip">
              <div className="speedo-box">
                <span className="speedo-val">
                  {Math.round(telemetry?.speedKmh ?? 0)}
                </span>
                <span className="speedo-unit">km/h</span>
              </div>
              <div className="time-readout">
                {formatTimeMMSS(telemetry?.timeSec ?? 0)}{' '}
                <span>/ {formatTimeMMSS(telemetry?.totalDurationSec ?? 0)}</span>
              </div>
            </div>

            <div className="transport-buttons">
              <button
                className="round-btn"
                onClick={onRestart}
                title="Restart Trip"
              >
                <RotateCcw size={14} />
              </button>
              <button
                className="round-btn"
                onClick={onPrevStop}
                title="Previous Stop"
              >
                <SkipBack size={14} />
              </button>
              <button
                className="play-btn"
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: 2 }} />}
              </button>
              <button
                className="round-btn"
                onClick={onNextStop}
                title="Next Stop"
              >
                <SkipForward size={14} />
              </button>
            </div>

            <div className="speed-pills">
              {SPEED_OPTIONS.map((m) => (
                <button
                  key={m}
                  className={`speed-pill ${speedMultiplier === m ? 'active' : ''}`}
                  onClick={() => onChangeSpeed(m)}
                >
                  {m}×
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="attribution-bar">
          © Map &amp; 3D Models from Lands Department (HKSAR) · Route &amp; Stop Data: KMB Open Data API · Road Polyline: OSRM · 3D Bus: &ldquo;London Bus 3D&rdquo; by Vasyl Pavlyuchok (CC BY 4.0)
        </div>
      </div>
    </div>
  );
}
