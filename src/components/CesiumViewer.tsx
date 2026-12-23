import { useEffect, useRef } from 'react';
import * as Cesium from 'cesium';
import {
  CameraMode,
  EnvironmentMode,
  LightingMode,
  ProcessedRoute,
  QualityMode,
} from '../types/route';
import {
  BUS_DIMENSIONS,
  BUS_MODEL_URL,
  DEFAULT_LANDSD_API_KEY,
  LANDSD_ENDPOINTS,
} from '../data/routes';
import { sampleFrameAtTime } from '../engine/routeProcessor';
import {
  calibrateRouteHeights,
  clearCachedHeights,
  loadCachedHeights,
  saveCachedHeights,
} from '../engine/heightCalibrator';

interface CesiumViewerProps {
  route: ProcessedRoute | null;
  timeRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  speedMultiplier: number;
  cameraMode: CameraMode;
  envMode: EnvironmentMode;
  lightingMode: LightingMode;
  qualityMode: QualityMode;
  apiKey: string;
  headingOffsetDeg: number;
  wheelOffsetM: number;
  recalibrateNonce: number;
  isPreloading?: boolean;
  flyToStopRequest: { stopIndex: number; nonce: number } | null;
  onTickTime: (nextTimeSec: number) => void;
  onHeightsCalibrated: (routeId: string, heights: number[]) => void;
  onCalibrationStatus: (status: string | null) => void;
  onCalibrationProgress?: (pct: number) => void;
  onMeshLoadState?: (pendingTiles: number, initialLoaded: boolean) => void;
  onRoutePreloadProgress?: (pct: number, label: string, done: boolean) => void;
  onTileError: (message: string | null) => void;
  onStopClicked: (stopIndex: number) => void;
}

const QUALITY_SSE: Record<QualityMode, number> = {
  low: 20,
  balanced: 10,
  high: 3,
};

function createLandsDRetryResource(url: string, retryAttempts = 6): Cesium.Resource {
  const attemptsByUrl = new Map<string, number>();
  return new Cesium.Resource({
    url,
    retryAttempts,
    retryCallback: (resource, error) => {
      const code = error?.statusCode;
      const retryable =
        code === 429 || code === 502 || code === 503 || code === 504 || !code;
      if (!retryable) return Promise.resolve(false);
      const key = resource?.url ?? url;
      const count = (attemptsByUrl.get(key) ?? 0) + 1;
      attemptsByUrl.set(key, count);
      // True jittered exponential backoff so HTTP 429 buckets actually reset
      const delayMs = Math.min(3500, 650 * count + Math.random() * 450);
      return new Promise<boolean>((resolve) => {
        window.setTimeout(() => resolve(true), delayMs);
      });
    },
  });
}

function createMeshShader(lightingMode: LightingMode): Cesium.CustomShader {
  // Oblique aerial photogrammetry already has real-world Hong Kong sunlight baked into textures.
  // Rendering it UNLIT matches Open3Dhk (3d.map.gov.hk) instead of double-shading facades dark!
  const tint =
    lightingMode === 'dusk'
      ? 'vec3(1.06, 0.88, 0.72)'
      : lightingMode === 'night'
        ? 'vec3(0.32, 0.40, 0.58)'
        : 'vec3(1.02, 1.02, 1.03)';
  return new Cesium.CustomShader({
    lightingModel: Cesium.LightingModel.UNLIT,
    fragmentShaderText: `
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        material.diffuse = material.diffuse * ${tint};
      }
    `,
  });
}

function makeStopPinDataUrl(seq: number, isTerminus: boolean): string {
  const fill = isTerminus ? '#f59e0b' : '#e02424';
  const textFill = isTerminus ? '#0f172a' : '#ffffff';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="46" viewBox="0 0 38 46">
    <path d="M19 45 C19 45 34 30 34 17 A15 15 0 1 0 4 17 C4 30 19 45 19 45 Z" fill="${fill}" stroke="#ffffff" stroke-width="2.5"/>
    <text x="19" y="22" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" fill="${textFill}" text-anchor="middle">${seq}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function CesiumViewer({
  route,
  timeRef,
  isPlaying,
  speedMultiplier,
  cameraMode,
  envMode,
  lightingMode,
  qualityMode,
  apiKey,
  headingOffsetDeg,
  wheelOffsetM,
  recalibrateNonce,
  isPreloading = false,
  flyToStopRequest,
  onTickTime,
  onHeightsCalibrated,
  onCalibrationStatus,
  onCalibrationProgress,
  onMeshLoadState,
  onRoutePreloadProgress,
  onTileError,
  onStopClicked,
}: CesiumViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const tilesetsRef = useRef<Cesium.Cesium3DTileset[]>([]);
  const busEntityRef = useRef<Cesium.Entity | null>(null);
  const headlightEntityRef = useRef<Cesium.Entity | null>(null);
  const routeEntitiesRef = useRef<Cesium.Entity[]>([]);
  const stopEntitiesRef = useRef<Cesium.Entity[]>([]);
  const calibratedKeysRef = useRef<Set<string>>(new Set());
  const pendingTilesRef = useRef<number>(99);
  const meshPreloadStartedRef = useRef<boolean>(false);

  // Keep latest props in refs for the 60 FPS Cesium preRender loop
  const propsRef = useRef({
    route,
    isPlaying,
    isPreloading,
    speedMultiplier,
    cameraMode,
    lightingMode,
    headingOffsetDeg,
    wheelOffsetM,
    onTickTime,
    onStopClicked,
  });
  propsRef.current = {
    route,
    isPlaying,
    isPreloading,
    speedMultiplier,
    cameraMode,
    lightingMode,
    headingOffsetDeg,
    wheelOffsetM,
    onTickTime,
    onStopClicked,
  };

  // Smooth chase camera state
  const camStateRef = useRef({
    initialized: false,
    smoothedHeading: 0,
    smoothedPos: new Cesium.Cartesian3(),
    lastCameraMode: 'chase' as CameraMode,
    lastRealMs: performance.now(),
    lastHudPushMs: 0,
  });

  // 1. Initialize Cesium Viewer ONCE
  useEffect(() => {
    if (!containerRef.current) return;

    // Disable Ion default token prompts since we use Hong Kong LandsD open APIs
    Cesium.Ion.defaultAccessToken = '';
    Cesium.RequestScheduler.maximumRequestsPerServer = 6;

    const imageryProvider = new Cesium.UrlTemplateImageryProvider({
      url: LANDSD_ENDPOINTS.imageryXyz,
      maximumLevel: 19,
      credit: '© Map from Lands Department',
    });

    const labelProvider = new Cesium.UrlTemplateImageryProvider({
      url: LANDSD_ENDPOINTS.labelEnXyz,
      maximumLevel: 19,
      credit: '© Map from Lands Department',
    });

    const viewer = new Cesium.Viewer(containerRef.current, {
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      baseLayer: new Cesium.ImageryLayer(imageryProvider),
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      infoBox: false,
      sceneModePicker: false,
      selectionIndicator: false,
      timeline: false,
      animation: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      shadows: true,
      shouldAnimate: true,
      msaaSamples: 4,
    });

    viewer.imageryLayers.addImageryProvider(labelProvider);
    viewer.scene.globe.depthTestAgainstTerrain = false;
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0b1220');
    viewer.scene.fog.enabled = true;
    viewer.scene.fog.density = 0.00018;
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show = true;
    }

    // Start aimed near Hung Hom Bypass (03:50) immediately so no tiles are wasted on an unused overview
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(114.1835, 22.3018, 420),
      orientation: {
        heading: Cesium.Math.toRadians(221),
        pitch: Cesium.Math.toRadians(-38),
        roll: 0,
      },
    });

    // Click handler for 3D stop markers
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const picked = viewer.scene.pick(click.position);
      if (Cesium.defined(picked) && picked.id?.properties?.stopIndex !== undefined) {
        const idx = picked.id.properties.stopIndex.getValue();
        if (typeof idx === 'number') {
          propsRef.current.onStopClicked(idx);
        }
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Pre-render simulation & camera loop
    const scratchPosition = new Cesium.Cartesian3();
    const scratchForward = new Cesium.Cartesian3();
    const scratchUp = new Cesium.Cartesian3();
    const scratchRight = new Cesium.Cartesian3();
    const scratchCamPos = new Cesium.Cartesian3();
    const scratchLookAt = new Cesium.Cartesian3();
    const scratchDir = new Cesium.Cartesian3();
    const scratchEnu = new Cesium.Matrix4();

    const onPreRender = () => {
      const now = performance.now();
      const dtReal = Math.min(0.1, Math.max(0, (now - camStateRef.current.lastRealMs) / 1000));
      camStateRef.current.lastRealMs = now;

      const {
        route: activeRoute,
        isPlaying: playing,
        speedMultiplier: mult,
        cameraMode: camMode,
        lightingMode: lightMode,
        headingOffsetDeg: hOffDeg,
        wheelOffsetM: wOff,
        onTickTime: pushTime,
      } = propsRef.current;

      if (!activeRoute) return;

      let t = timeRef.current;
      if (playing && dtReal > 0) {
        t += dtReal * mult;
        if (t >= activeRoute.totalDurationSec) {
          t = activeRoute.meta.isCircular ? 0 : activeRoute.totalDurationSec;
        }
        timeRef.current = t;
      }

      if (now - camStateRef.current.lastHudPushMs > 65) {
        camStateRef.current.lastHudPushMs = now;
        pushTime(timeRef.current);
      }

      const frame = sampleFrameAtTime(activeRoute, timeRef.current);
      const busHeight = frame.height + wOff;
      Cesium.Cartesian3.fromDegrees(frame.lon, frame.lat, busHeight, Cesium.Ellipsoid.WGS84, scratchPosition);

      // Update bus pitch & ensure the wheel-base hugs the road/flyover accurately
      const hprHeading = frame.headingRad - Math.PI / 2 + Cesium.Math.toRadians(hOffDeg);
      const hpr = new Cesium.HeadingPitchRoll(hprHeading, frame.pitchRad, 0);
      const orientation = Cesium.Transforms.headingPitchRollQuaternion(scratchPosition, hpr);

      if (busEntityRef.current) {
        busEntityRef.current.position = new Cesium.ConstantPositionProperty(
          scratchPosition.clone()
        );
        busEntityRef.current.orientation = new Cesium.ConstantProperty(orientation);
      }

      // Update headlight beam cone at dusk / night
      if (headlightEntityRef.current) {
        const showLights = lightMode !== 'day';
        headlightEntityRef.current.show = showLights;
        if (showLights) {
          const beamForwardM = 18;
          const beamH = frame.height + wOff + 1.1;
          const enu = Cesium.Transforms.eastNorthUpToFixedFrame(
            Cesium.Cartesian3.fromDegrees(frame.lon, frame.lat, beamH),
            Cesium.Ellipsoid.WGS84,
            scratchEnu
          );
          const dE = Math.sin(frame.headingRad) * beamForwardM;
          const dN = Math.cos(frame.headingRad) * beamForwardM;
          const beamPos = Cesium.Matrix4.multiplyByPoint(
            enu,
            new Cesium.Cartesian3(dE, dN, 0),
            new Cesium.Cartesian3()
          );
          // Rotate cylinder so its axis points forward along the road
          const coneHpr = new Cesium.HeadingPitchRoll(
            frame.headingRad - Math.PI / 2,
            Math.PI / 2 + 0.06,
            0
          );
          headlightEntityRef.current.position = new Cesium.ConstantPositionProperty(beamPos);
          headlightEntityRef.current.orientation = new Cesium.ConstantProperty(
            Cesium.Transforms.headingPitchRollQuaternion(beamPos, coneHpr)
          );
        }
      }

      // During route-corridor preloading, let the preload effect position the camera
      // across the bus route so Cesium caches nearby Open3Dhk mesh tiles first.
      if (propsRef.current.isPreloading) {
        return;
      }

      // Camera controller
      if (camMode === 'free') {
        if (camStateRef.current.lastCameraMode !== 'free') {
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          camStateRef.current.lastCameraMode = 'free';
        }
        return;
      }

      // Compute smooth heading for camera (prevents snappy turns)
      if (
        !camStateRef.current.initialized ||
        camStateRef.current.lastCameraMode !== camMode
      ) {
        camStateRef.current.smoothedHeading = frame.headingRad;
        Cesium.Cartesian3.clone(scratchPosition, camStateRef.current.smoothedPos);
        camStateRef.current.initialized = true;
        camStateRef.current.lastCameraMode = camMode;
      } else {
        let diff = frame.headingRad - camStateRef.current.smoothedHeading;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        const alpha = camMode === 'upper-deck' ? Math.min(1, dtReal * 8) : Math.min(1, dtReal * 3.8);
        camStateRef.current.smoothedHeading += diff * alpha;
        Cesium.Cartesian3.lerp(
          camStateRef.current.smoothedPos,
          scratchPosition,
          Math.min(1, dtReal * 8),
          camStateRef.current.smoothedPos
        );
      }

      const camHdg = camStateRef.current.smoothedHeading;
      const basePos = camStateRef.current.smoothedPos;
      Cesium.Transforms.eastNorthUpToFixedFrame(basePos, Cesium.Ellipsoid.WGS84, scratchEnu);

      // Local ENU forward & up vectors in ECEF
      Cesium.Matrix4.multiplyByPointAsVector(
        scratchEnu,
        new Cesium.Cartesian3(Math.sin(camHdg), Math.cos(camHdg), 0),
        scratchForward
      );
      Cesium.Cartesian3.normalize(scratchForward, scratchForward);
      Cesium.Matrix4.multiplyByPointAsVector(
        scratchEnu,
        Cesium.Cartesian3.UNIT_Z,
        scratchUp
      );
      Cesium.Cartesian3.normalize(scratchUp, scratchUp);
      Cesium.Cartesian3.cross(scratchForward, scratchUp, scratchRight);
      Cesium.Cartesian3.normalize(scratchRight, scratchRight);

      if (camMode === 'upper-deck') {
        // Iconic HK Double-Decker Front-Row Upper-Deck POV
        // Bus half-length is 5.62m (+Z forward); place eye just ahead of windshield to avoid glass clipping
        Cesium.Cartesian3.multiplyByScalar(scratchForward, 6.2, scratchDir);
        Cesium.Cartesian3.add(scratchPosition, scratchDir, scratchCamPos);
        Cesium.Cartesian3.multiplyByScalar(scratchUp, BUS_DIMENSIONS.upperDeckEyeHeight, scratchDir);
        Cesium.Cartesian3.add(scratchCamPos, scratchDir, scratchCamPos);

        Cesium.Cartesian3.multiplyByScalar(scratchForward, 60, scratchDir);
        Cesium.Cartesian3.add(scratchCamPos, scratchDir, scratchLookAt);
        Cesium.Cartesian3.multiplyByScalar(scratchUp, -4.5, scratchDir);
        Cesium.Cartesian3.add(scratchLookAt, scratchDir, scratchLookAt);
      } else if (camMode === 'chase') {
        // Elevated street-corridor Chase Cam (clear skyline + zero foreground LOD occlusion)
        Cesium.Cartesian3.multiplyByScalar(scratchForward, -28, scratchDir);
        Cesium.Cartesian3.add(basePos, scratchDir, scratchCamPos);
        Cesium.Cartesian3.multiplyByScalar(scratchUp, 13.5, scratchDir);
        Cesium.Cartesian3.add(scratchCamPos, scratchDir, scratchCamPos);
        Cesium.Cartesian3.multiplyByScalar(scratchRight, 2.2, scratchDir);
        Cesium.Cartesian3.add(scratchCamPos, scratchDir, scratchCamPos);

        Cesium.Cartesian3.multiplyByScalar(scratchForward, 18, scratchDir);
        Cesium.Cartesian3.add(basePos, scratchDir, scratchLookAt);
        Cesium.Cartesian3.multiplyByScalar(scratchUp, 2.4, scratchDir);
        Cesium.Cartesian3.add(scratchLookAt, scratchDir, scratchLookAt);
      } else {
        // Bird's-Eye elevated tracking view
        Cesium.Cartesian3.multiplyByScalar(scratchForward, -165, scratchDir);
        Cesium.Cartesian3.add(basePos, scratchDir, scratchCamPos);
        Cesium.Cartesian3.multiplyByScalar(scratchUp, 260, scratchDir);
        Cesium.Cartesian3.add(scratchCamPos, scratchDir, scratchCamPos);

        Cesium.Cartesian3.clone(basePos, scratchLookAt);
      }

      Cesium.Cartesian3.subtract(scratchLookAt, scratchCamPos, scratchDir);
      Cesium.Cartesian3.normalize(scratchDir, scratchDir);

      viewer.camera.setView({
        destination: scratchCamPos,
        orientation: {
          direction: scratchDir,
          up: scratchUp,
        },
      });
    };

    viewer.scene.preRender.addEventListener(onPreRender);
    viewerRef.current = viewer;

    return () => {
      handler.destroy();
      viewer.scene.preRender.removeEventListener(onPreRender);
      viewer.destroy();
      viewerRef.current = null;
      tilesetsRef.current = [];
      busEntityRef.current = null;
      headlightEntityRef.current = null;
    };
  }, [timeRef]);

  // 2. Load / Switch LandsD 3D Tiles Environment
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    let cancelled = false;
    const effectiveKey = apiKey.trim() || DEFAULT_LANDSD_API_KEY;

    // Remove existing 3D tilesets cleanly
    for (const ts of tilesetsRef.current) {
      viewer.scene.primitives.remove(ts);
    }
    tilesetsRef.current = [];
    onTileError(null);

    const loadTiles = async () => {
      try {
        const sse = QUALITY_SSE[qualityMode];
        if (envMode === 'mesh') {
          // Derived child tile Resources inherit retryAttempts & async 429 backoff
          // so any throttled Open3Dhk tile recovers instead of leaving missing holes.
          const meshResource = createLandsDRetryResource(
            LANDSD_ENDPOINTS.meshTileset(effectiveKey),
            8
          );
          const mesh = await Cesium.Cesium3DTileset.fromUrl(
            meshResource,
            {
              maximumScreenSpaceError: sse,
              // Keep dynamicScreenSpaceError gentle (2.4x instead of 8x) so buildings
              // 180–450m ahead down Salisbury Rd (e.g. 06:51 HK Cultural Centre & Star Ferry)
              // stay detailed instead of dropping to ultra-coarse L3/L4 blocks.
              dynamicScreenSpaceError: true,
              dynamicScreenSpaceErrorDensity: 0.0012,
              dynamicScreenSpaceErrorFactor: 2.4,
              foveatedScreenSpaceError: true,
              foveatedConeSize: 0.4,
              foveatedTimeDelay: 0.2,
              // CRITICAL: keep immediatelyLoadDesiredLevelOfDetail = false so Cesium ALWAYS
              // loads solid intermediate/base fallback mesh tiles first (zero empty water holes
              // when turning west onto Salisbury Rd toward 06:51 Cultural Centre / Star Ferry),
              // while skipLevelOfDetail still jumps quickly to crisp street-level leaves.
              skipLevelOfDetail: true,
              baseScreenSpaceError: 512,
              skipScreenSpaceErrorFactor: 8,
              skipLevels: 1,
              immediatelyLoadDesiredLevelOfDetail: false,
              loadSiblings: true,
              cullWithChildrenBounds: true,
              // Cancel stale behind-the-bus requests during continuous driving (03:50 -> 06:51)
              cullRequestsWhileMoving: true,
              cullRequestsWhileMovingMultiplier: 24.0,
              preloadWhenHidden: false,
              cacheBytes: 1536 * 1024 * 1024,
              maximumCacheOverflowBytes: 512 * 1024 * 1024,
            }
          );
          if (cancelled || viewer.isDestroyed()) return;
          mesh.customShader = createMeshShader(propsRef.current.lightingMode);
          mesh.shadows = Cesium.ShadowMode.DISABLED;
          if (onMeshLoadState) {
            let initialDone = false;
            let lastPushMs = 0;
            const onProgress = (numberOfPendingRequests: number, numberOfTilesProcessing: number) => {
              const now = performance.now();
              const total = numberOfPendingRequests + numberOfTilesProcessing;
              pendingTilesRef.current = total;
              if (cancelled) return;
              if (total === 0 || now - lastPushMs > 280) {
                lastPushMs = now;
                onMeshLoadState(total, initialDone || total === 0);
              }
            };
            const onInitial = () => {
              initialDone = true;
              pendingTilesRef.current = 0;
              if (!cancelled) onMeshLoadState(0, true);
            };
            mesh.loadProgress.addEventListener(onProgress);
            mesh.initialTilesLoaded.addEventListener(onInitial);
          }
          viewer.scene.primitives.add(mesh);
          tilesetsRef.current = [mesh];
        } else {
          const buildingsResource = createLandsDRetryResource(
            LANDSD_ENDPOINTS.buildingTileset(effectiveKey),
            5
          );
          const infraResource = createLandsDRetryResource(
            LANDSD_ENDPOINTS.infrastructureTileset(effectiveKey),
            5
          );
          const [buildings, infra] = await Promise.all([
            Cesium.Cesium3DTileset.fromUrl(
              buildingsResource,
              {
                maximumScreenSpaceError: sse,
                dynamicScreenSpaceError: false,
                cacheBytes: 768 * 1024 * 1024,
              }
            ),
            Cesium.Cesium3DTileset.fromUrl(
              infraResource,
              {
                maximumScreenSpaceError: sse,
                dynamicScreenSpaceError: false,
                cacheBytes: 512 * 1024 * 1024,
              }
            ),
          ]);
          if (cancelled || viewer.isDestroyed()) return;

          // Clean bright architectural Hong Kong style
          buildings.style = new Cesium.Cesium3DTileStyle({
            color: "color('#f1f5f9', 0.90)",
          });
          infra.style = new Cesium.Cesium3DTileStyle({
            color: "color('#cbd5e1', 0.92)",
          });

          viewer.scene.primitives.add(buildings);
          viewer.scene.primitives.add(infra);
          tilesetsRef.current = [buildings, infra];
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Failed to load LandsD 3D Tiles';
        onTileError(`LandsD 3D Tiles error: ${msg}`);
      }
    };

    loadTiles();
    return () => {
      cancelled = true;
    };
  }, [envMode, apiKey, qualityMode, onTileError]);

  // 3. Apply Quality SSE dynamically when already loaded
  useEffect(() => {
    const sse = QUALITY_SSE[qualityMode];
    for (const ts of tilesetsRef.current) {
      ts.maximumScreenSpaceError = sse;
    }
  }, [qualityMode]);

  // 4. Lighting Preset (Day / Golden Hour Dusk / Night) in LOCAL HK ENU frame!
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    // Update Open3Dhk mesh shader tint immediately when lighting preset changes
    if (envMode === 'mesh' && tilesetsRef.current.length > 0) {
      tilesetsRef.current[0].customShader = createMeshShader(lightingMode);
    }

    const tstCenter = Cesium.Cartesian3.fromDegrees(114.1726, 22.295, 10);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(tstCenter);
    const localToEcefDir = (east: number, north: number, up: number) => {
      const v = Cesium.Matrix4.multiplyByPointAsVector(
        enu,
        new Cesium.Cartesian3(east, north, up),
        new Cesium.Cartesian3()
      );
      return Cesium.Cartesian3.normalize(v, v);
    };

    if (lightingMode === 'day') {
      viewer.clock.currentTime = Cesium.JulianDate.fromIso8601('2026-10-15T06:30:00Z'); // 14:30 HKT bright afternoon
      viewer.scene.globe.enableLighting = false;
      viewer.shadows = false;
      // Overhead soft daylight keeps all building facades and the bus rear brightly readable
      viewer.scene.light = new Cesium.DirectionalLight({
        direction: localToEcefDir(-0.25, -0.25, -0.94),
        color: Cesium.Color.fromCssColorString('#ffffff'),
        intensity: 2.6,
      });
      viewer.scene.fog.density = 0.0001;
      if (viewer.scene.imageryLayers.length > 0) {
        viewer.scene.imageryLayers.get(0).brightness = 1.12;
      }
    } else if (lightingMode === 'dusk') {
      viewer.clock.currentTime = Cesium.JulianDate.fromIso8601('2026-10-15T09:50:00Z'); // 17:50 HKT golden hour
      viewer.scene.globe.enableLighting = true;
      viewer.shadows = true;
      // Low warm sun shining from Victoria Harbour west
      viewer.scene.light = new Cesium.DirectionalLight({
        direction: localToEcefDir(0.88, 0.18, -0.28),
        color: Cesium.Color.fromCssColorString('#ffb76b'),
        intensity: 2.4,
      });
      viewer.scene.fog.density = 0.00018;
      if (viewer.scene.imageryLayers.length > 0) {
        viewer.scene.imageryLayers.get(0).brightness = 0.78;
      }
    } else {
      viewer.clock.currentTime = Cesium.JulianDate.fromIso8601('2026-10-15T13:30:00Z'); // 21:30 HKT night
      viewer.scene.globe.enableLighting = true;
      viewer.shadows = false;
      viewer.scene.light = new Cesium.DirectionalLight({
        direction: localToEcefDir(0.3, -0.2, -0.9),
        color: Cesium.Color.fromCssColorString('#7aa2f7'),
        intensity: 0.9,
      });
      viewer.scene.fog.density = 0.00022;
      if (viewer.scene.imageryLayers.length > 0) {
        viewer.scene.imageryLayers.get(0).brightness = 0.35;
      }
    }
  }, [lightingMode, envMode]);

  // 5. Render Route Polyline, Bus Stop Beacons, and 3D Bus Entity
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !route) return;

    // Clean old route & stop entities
    for (const e of routeEntitiesRef.current) viewer.entities.remove(e);
    for (const e of stopEntitiesRef.current) viewer.entities.remove(e);
    routeEntitiesRef.current = [];
    stopEntitiesRef.current = [];

    // Clean single draped route ribbon riding flush on the calibrated Open3Dhk mesh
    const routePositions = route.points.map((p) =>
      Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.height + 0.22)
    );

    const routeLine = viewer.entities.add({
      name: `Route ${route.meta.label}`,
      polyline: {
        positions: routePositions,
        width: 8,
        material: new Cesium.PolylineOutlineMaterialProperty({
          color: Cesium.Color.fromCssColorString('#ef4444').withAlpha(0.42),
          outlineWidth: 1.5,
          outlineColor: Cesium.Color.fromCssColorString('#fde047').withAlpha(0.45),
        }),
        depthFailMaterial: new Cesium.PolylineOutlineMaterialProperty({
          color: Cesium.Color.fromCssColorString('#ef4444').withAlpha(0.16),
          outlineWidth: 1,
          outlineColor: Cesium.Color.fromCssColorString('#fde047').withAlpha(0.18),
        }),
        clampToGround: envMode === 'buildings',
        classificationType: Cesium.ClassificationType.TERRAIN,
      },
    });
    routeEntitiesRef.current.push(routeLine);

    // Stop beacons + non-cluttering bilingual labels (show full label only when close)
    route.stops.forEach((s, idx) => {
      const isTerminus = idx === 0 || idx === route.stops.length - 1;
      const entity = viewer.entities.add({
        name: s.nameEn,
        position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat, s.height + 5.5),
        properties: { stopIndex: idx },
        billboard: {
          image: makeStopPinDataUrl(s.seq, isTerminus),
          width: 30,
          height: 36,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          scaleByDistance: new Cesium.NearFarScalar(120, 1.1, 2600, 0.52),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${s.nameTc}\n${s.nameEn}`,
          font: '600 11px Inter, "Noto Sans TC", sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.fromCssColorString('#0a0e16'),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -40),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#0f172a').withAlpha(0.8),
          backgroundPadding: new Cesium.Cartesian2(7, 4),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 290),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      stopEntitiesRef.current.push(entity);
    });

    // Create 3D double-decker bus entity once
    if (!busEntityRef.current) {
      const f0 = sampleFrameAtTime(route, timeRef.current);
      const startPos = Cesium.Cartesian3.fromDegrees(f0.lon, f0.lat, f0.height + wheelOffsetM);
      busEntityRef.current = viewer.entities.add({
        name: 'KMB Double-Decker Bus',
        position: startPos,
        model: {
          uri: BUS_MODEL_URL,
          scale: 1.0,
          minimumPixelSize: 0,
          maximumScale: 1.0,
          shadows: Cesium.ShadowMode.ENABLED,
        },
      });

      headlightEntityRef.current = viewer.entities.add({
        name: 'Bus Headlights',
        show: false,
        cylinder: {
          length: 28,
          topRadius: 0.4,
          bottomRadius: 4.5,
          material: Cesium.Color.fromCssColorString('#fef08a').withAlpha(0.22),
          outline: false,
        },
      });
    }

    camStateRef.current.initialized = false;
  }, [route, timeRef, wheelOffsetM, envMode]);

  // 6. Height Calibration against LandsD 3D Mesh (skip for flat satellite 'buildings' mode)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !route) return;

    if (envMode === 'buildings') {
      onCalibrationStatus(null);
      return;
    }

    const cacheKey = `${route.meta.id}_${envMode}`;
    if (recalibrateNonce > 0) {
      clearCachedHeights(cacheKey);
      calibratedKeysRef.current.delete(cacheKey);
    }

    // Prefer baked static heights shipped with the app (instant, zero HTTP 429!)
    if (route.heightsCalibrated && recalibrateNonce === 0) {
      calibratedKeysRef.current.add(cacheKey);
      onCalibrationProgress?.(100);
      onCalibrationStatus(null);
      return;
    }

    // Try cached calibrated heights immediately
    if (!route.heightsCalibrated) {
      const cached = loadCachedHeights(cacheKey, route.points.length);
      if (cached) {
        calibratedKeysRef.current.add(cacheKey);
        onHeightsCalibrated(route.meta.id, cached);
        onCalibrationProgress?.(100);
        return;
      }
    }

    if (calibratedKeysRef.current.has(cacheKey)) {
      onCalibrationProgress?.(100);
      return;
    }

    let cancelled = false;
    const run = async () => {
      // Wait for initial tiles to settle so sampleHeightMostDetailed never deadlocks
      // or starves the visible camera tiles around the bus
      await new Promise((r) => setTimeout(r, 3500));
      if (cancelled || viewer.isDestroyed()) return;

      onCalibrationStatus('Calibrating road & flyover heights… 0%');
      onCalibrationProgress?.(0);
      const exclude: object[] = [];
      if (busEntityRef.current) exclude.push(busEntityRef.current);
      if (headlightEntityRef.current) exclude.push(headlightEntityRef.current);

      const startFrame = sampleFrameAtTime(route, timeRef.current);
      const baked = await calibrateRouteHeights(
        viewer,
        route.points,
        exclude,
        (pct) => {
          if (!cancelled) {
            onCalibrationStatus(`Calibrating road & flyover heights… ${pct}%`);
            onCalibrationProgress?.(pct);
          }
        },
        3,
        { lon: startFrame.lon, lat: startFrame.lat }
      );

      if (cancelled || viewer.isDestroyed()) return;
      calibratedKeysRef.current.add(cacheKey);
      saveCachedHeights(cacheKey, baked);
      onHeightsCalibrated(route.meta.id, baked);
      onCalibrationProgress?.(100);
      onCalibrationStatus(null);
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [
    route?.meta.id,
    route?.heightsCalibrated,
    envMode,
    recalibrateNonce,
    onHeightsCalibrated,
    onCalibrationStatus,
    onCalibrationProgress,
  ]);

  // 7. Reliable Route-Corridor Mesh Pre-loader (2 non-cancelling views: full corridor → 03:50 close-up)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (
      !viewer ||
      !route ||
      !isPreloading ||
      envMode !== 'mesh' ||
      meshPreloadStartedRef.current ||
      !onRoutePreloadProgress
    ) {
      return;
    }

    meshPreloadStartedRef.current = true;
    let cancelled = false;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const waitForTiles = async (
      minMs: number,
      maxMs: number,
      startPct: number,
      endPct: number,
      label: string
    ) => {
      let elapsed = 0;
      let sawActivity = false;
      while (elapsed < maxMs && !cancelled && !viewer.isDestroyed()) {
        const pending = pendingTilesRef.current;
        if (pending > 0) sawActivity = true;
        const t = Math.min(1, elapsed / maxMs);
        const pct = Math.round(startPct + (endPct - startPct) * t);
        onRoutePreloadProgress(
          pct,
          pending > 0 ? `${label} (${pending} tiles loading)…` : label,
          false
        );
        // Done early once we actually observed tile loading AND the queue drained
        if (elapsed >= minMs && sawActivity && pending === 0) break;
        // Or if root loaded & idle for a while after minMs
        const ts = tilesetsRef.current[0];
        if (elapsed >= minMs && ts && ts.tilesLoaded) break;
        await sleep(250);
        elapsed += 250;
      }
    };

    const runCorridorPreload = async () => {
      onRoutePreloadProgress(10, 'Connecting to LandsD Open3Dhk 3D Mesh…', false);

      let waited = 0;
      while (tilesetsRef.current.length === 0 && waited < 10000 && !cancelled) {
        await sleep(200);
        waited += 200;
      }
      if (cancelled || viewer.isDestroyed()) return;

      // Helper to aim the camera at any simulation timestamp's exact Chase Cam viewpoint
      const aimChaseAtTime = (tSec: number) => {
        const frame = sampleFrameAtTime(route, tSec);
        const headingRad = frame.headingRad;
        const basePos = Cesium.Cartesian3.fromDegrees(
          frame.lon,
          frame.lat,
          frame.height + wheelOffsetM
        );
        const enu = Cesium.Transforms.eastNorthUpToFixedFrame(basePos);
        const fwd = Cesium.Cartesian3.normalize(
          Cesium.Matrix4.multiplyByPointAsVector(
            enu,
            new Cesium.Cartesian3(Math.sin(headingRad), Math.cos(headingRad), 0),
            new Cesium.Cartesian3()
          ),
          new Cesium.Cartesian3()
        );
        const up = Cesium.Cartesian3.normalize(
          Cesium.Matrix4.multiplyByPointAsVector(
            enu,
            Cesium.Cartesian3.UNIT_Z,
            new Cesium.Cartesian3()
          ),
          new Cesium.Cartesian3()
        );
        const camPos = Cesium.Cartesian3.add(
          Cesium.Cartesian3.add(
            basePos,
            Cesium.Cartesian3.multiplyByScalar(fwd, -28, new Cesium.Cartesian3()),
            new Cesium.Cartesian3()
          ),
          Cesium.Cartesian3.multiplyByScalar(up, 13.5, new Cesium.Cartesian3()),
          new Cesium.Cartesian3()
        );
        const lookAt = Cesium.Cartesian3.add(
          Cesium.Cartesian3.add(
            basePos,
            Cesium.Cartesian3.multiplyByScalar(fwd, 18, new Cesium.Cartesian3()),
            new Cesium.Cartesian3()
          ),
          Cesium.Cartesian3.multiplyByScalar(up, 2.4, new Cesium.Cartesian3()),
          new Cesium.Cartesian3()
        );
        const dir = Cesium.Cartesian3.normalize(
          Cesium.Cartesian3.subtract(lookAt, camPos, new Cesium.Cartesian3()),
          new Cesium.Cartesian3()
        );
        viewer.camera.setView({
          destination: camPos,
          orientation: { direction: dir, up },
        });
      };

      // Step 1: Pre-warm Salisbury Rd West / HK Cultural Centre / Star Ferry (06:51)
      // into the 1.5 GB tile cache so driving there has zero missing base tiles.
      if (route.meta.id === 'kmb-8p') {
        aimChaseAtTime(Math.min(411, route.totalDurationSec));
        await waitForTiles(2200, 4500, 15, 42, 'Pre-loading Salisbury Rd & Cultural Centre (06:51)');
        if (cancelled || viewer.isDestroyed()) return;
      }

      // Step 2: Settle on the exact 03:50 Hung Hom Bypass starting Chase Cam view
      aimChaseAtTime(timeRef.current);
      await waitForTiles(3500, 12500, 42, 96, 'Pre-loading Hung Hom Bypass & TST mesh (03:50)');

      if (!cancelled) {
        camStateRef.current.initialized = false;
        onRoutePreloadProgress(100, 'Open3Dhk mesh ready — entering Tsim Sha Tsui…', true);
      }
    };

    runCorridorPreload();
    return () => {
      cancelled = true;
    };
  }, [route, isPreloading, envMode, wheelOffsetM, timeRef, onRoutePreloadProgress]);

  // 8. Handle explicit Fly-to-Stop requests in Free Roam mode
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !route || !flyToStopRequest) return;
    const stop = route.stops[flyToStopRequest.stopIndex];
    if (!stop) return;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        stop.lon,
        stop.lat - 0.0012,
        stop.height + 95
      ),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-35),
        roll: 0,
      },
      duration: 1.0,
    });
  }, [flyToStopRequest, route]);

  return <div ref={containerRef} className="cesium-container" />;
}
