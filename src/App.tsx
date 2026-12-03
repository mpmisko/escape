import React, { useEffect, useRef, useState } from 'react';
import type { SplatQualityPreset } from '@useblurry/sdk';
import { RiftSynth } from './audio/RiftSynth';
import {
  MULTIVERSE_PRESETS,
  decodeRiftStateFromHash,
  encodeRiftStateToHash,
  type ColorGradeId,
  type MultiversePreset,
} from './data/presets';
import {
  RiftEngine,
  type PerformanceProfile,
  type RiftTelemetry,
} from './engine/RiftEngine';
import { HandTelekinesis } from './hand/HandTelekinesis';
import { TacticalHud } from './ui/TacticalHud';

const INITIAL_TELEMETRY: RiftTelemetry = {
  fps: 60,
  residentSplats: 0,
  renderedSplats: 0,
  effectivePreset: 'auto',
  worldAStatus: 'booting',
  worldBStatus: 'booting',
  worldAName: 'Seven Dials',
  worldBName: 'Lesnes Abbey',
  portalCount: 1,
  rangefinderMeters: null,
  realityInverted: false,
  autopilot: false,
  visionMode: 0,
  activeShape: 'sphere',
  cameraCoords: [2, 2, 4.2],
};

export const App: React.FC = () => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<RiftEngine | null>(null);
  const synthRef = useRef<RiftSynth | null>(null);
  const handRef = useRef<HandTelekinesis | null>(null);

  const [telemetry, setTelemetry] = useState<RiftTelemetry>(INITIAL_TELEMETRY);
  const [activePresetId, setActivePresetId] = useState<string>(MULTIVERSE_PRESETS[0].id);
  const [worldAId, setWorldAId] = useState<string>(MULTIVERSE_PRESETS[0].worldAId);
  const [worldBId, setWorldBId] = useState<string>(MULTIVERSE_PRESETS[0].worldBId);
  const [gradeA, setGradeA] = useState<ColorGradeId>(MULTIVERSE_PRESETS[0].gradeA);
  const [gradeB, setGradeB] = useState<ColorGradeId>(MULTIVERSE_PRESETS[0].gradeB);
  const [portalHue, setPortalHue] = useState<number>(MULTIVERSE_PRESETS[0].portalHue);
  const [qualityPreset, setQualityPreset] = useState<SplatQualityPreset | 'auto'>('auto');
  const [perfProfile, setPerfProfile] = useState<PerformanceProfile>('turbo');

  const [muted, setMuted] = useState(false);
  const [handActive, setHandActive] = useState(false);
  const [handStatus, setHandStatus] = useState('TELEKINESIS STANDBY');
  const [hudHidden, setHudHidden] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const synth = new RiftSynth();
    synthRef.current = synth;

    const engine = new RiftEngine(container, setTelemetry, {
      onPortalSpawn: (r) => synth.playPortalSpawn(r),
      onPortalResize: (r) => synth.playPortalResize(r),
      onShockwave: () => synth.playShockwave(),
      onRealityInvert: (inv) => synth.playRealityInvert(inv),
      onProximityUpdate: (dist, count) => synth.updateProximity(dist, count),
    });
    engineRef.current = engine;

    const shared = decodeRiftStateFromHash(window.location.hash);
    if (shared) {
      engine.loadFromSharedState(shared);
      setActivePresetId('custom');
      setWorldAId(shared.a);
      setWorldBId(shared.b);
      setGradeA(shared.ga);
      setGradeB(shared.gb);
      setPortalHue(shared.hue);
      showToast('SHARED MULTIVERSE RIFT LOADED');
    } else {
      engine.applyPreset(MULTIVERSE_PRESETS[0]);
    }

    const hand = new HandTelekinesis({
      onMoveCursor: (nx, ny) => {
        void engine.updateHandCursor(nx, ny);
      },
      onPinchStart: (nx, ny) => {
        void engine.beginHandPortal(nx, ny);
      },
      onPinchScale: (radius) => {
        engine.scaleHandPortal(radius);
      },
      onPinchEnd: () => {
        engine.endHandPortal();
      },
      onPalmShockwave: () => {
        engine.triggerShockwave();
      },
      onStatusChange: (status) => {
        setHandStatus(status);
      },
    });
    handRef.current = hand;

    const onKeyH = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyH') {
        setHudHidden((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyH);

    return () => {
      window.removeEventListener('keydown', onKeyH);
      hand.stop();
      engine.dispose();
      synth.dispose();
      engineRef.current = null;
      synthRef.current = null;
      handRef.current = null;
    };
  }, []);

  const handleSelectPreset = (preset: MultiversePreset) => {
    const engine = engineRef.current;
    if (!engine) return;
    setActivePresetId(preset.id);
    setWorldAId(preset.worldAId);
    setWorldBId(preset.worldBId);
    setGradeA(preset.gradeA);
    setGradeB(preset.gradeB);
    setPortalHue(preset.portalHue);
    engine.applyPreset(preset);
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  const handleChangeWorlds = (nextA: string, nextB: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    setActivePresetId('custom');
    setWorldAId(nextA);
    setWorldBId(nextB);
    engine.setWorlds(nextA, nextB, nextA !== worldAId);
  };

  const handleChangeGrades = (nextGA: ColorGradeId, nextGB: ColorGradeId) => {
    setGradeA(nextGA);
    setGradeB(nextGB);
    engineRef.current?.setGrades(nextGA, nextGB);
  };

  const handleChangeHue = (hue: number) => {
    setPortalHue(hue);
    engineRef.current?.setPortalHue(hue);
  };

  const handleChangeQuality = (preset: SplatQualityPreset | 'auto') => {
    setQualityPreset(preset);
    engineRef.current?.setQualityPreset(preset);
  };

  const handleCyclePerfProfile = () => {
    const order: PerformanceProfile[] = ['turbo', 'balanced', 'ultra'];
    const next = order[(order.indexOf(perfProfile) + 1) % order.length];
    setPerfProfile(next);
    engineRef.current?.setPerformanceProfile(next);
    showToast(`GPU PROFILE: ${next.toUpperCase()}`);
  };

  const handleToggleHand = async (canvas: HTMLCanvasElement | null) => {
    const hand = handRef.current;
    if (!hand) return;
    if (hand.isRunning) {
      hand.stop();
      setHandActive(false);
      return;
    }
    if (!canvas) return;
    setHandActive(true);
    try {
      await hand.start(canvas);
    } catch (err) {
      setHandActive(false);
      showToast(
        `HAND RIG ERROR: ${err instanceof Error ? err.message : 'Camera unavailable'}`
      );
    }
  };

  const handleUploadPly = async (file: File, slot: 'A' | 'B') => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      showToast(`INSPECTING ${file.name.toUpperCase()}...`);
      await engine.loadLocalPlyFile(file, slot);
      setActivePresetId('custom');
      showToast(`LOADED ${file.name.toUpperCase()} INTO WORLD ${slot}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load .ply');
    }
  };

  const handleShareLink = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const hash = encodeRiftStateToHash(engine.exportShareableState());
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    history.replaceState(null, '', hash);
    try {
      await navigator.clipboard.writeText(url);
      showToast('CHALLENGE LINK COPIED TO CLIPBOARD');
    } catch {
      showToast('URL UPDATED IN ADDRESS BAR — COPY TO SHARE');
    }
  };

  return (
    <div
      className="rift-app"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFile) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file && file.name.toLowerCase().endsWith('.ply')) {
          void handleUploadPly(file, 'B');
        } else if (file) {
          showToast('DROP A .PLY GAUSSIAN SPLAT FILE');
        }
      }}
    >
      <div ref={viewportRef} className="rift-viewport" />

      <TacticalHud
        telemetry={telemetry}
        perfProfile={perfProfile}
        activePresetId={activePresetId}
        worldAId={worldAId}
        worldBId={worldBId}
        gradeA={gradeA}
        gradeB={gradeB}
        portalHue={portalHue}
        qualityPreset={qualityPreset}
        muted={muted}
        handActive={handActive}
        handStatus={handStatus}
        hudHidden={hudHidden}
        onToggleHudHidden={() => setHudHidden((v) => !v)}
        onSelectPreset={handleSelectPreset}
        onChangeWorlds={handleChangeWorlds}
        onChangeGrades={handleChangeGrades}
        onChangeHue={handleChangeHue}
        onChangeQuality={handleChangeQuality}
        onCyclePerfProfile={handleCyclePerfProfile}
        onSpawnFrontPortal={() => engineRef.current?.spawnPortalInFront(1.4)}
        onShockwave={() => engineRef.current?.triggerShockwave()}
        onToggleShape={() => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.setPortalShape(telemetry.activeShape === 'sphere' ? 'cube' : 'sphere');
        }}
        onToggleInvert={() => engineRef.current?.toggleRealityInversion()}
        onCycleVision={() => engineRef.current?.cycleVisionMode()}
        onToggleAutopilot={() => engineRef.current?.toggleAutopilot()}
        onUndoPortal={() => engineRef.current?.undoLastPortal()}
        onClearPortals={() => engineRef.current?.clearPortals()}
        onToggleMute={() => {
          const next = synthRef.current?.toggleMute() ?? false;
          setMuted(next);
        }}
        onToggleHand={handleToggleHand}
        onUploadPly={handleUploadPly}
        onShareLink={handleShareLink}
      />

      {isDraggingFile && (
        <div className="ply-drop-overlay">
          <div className="ply-drop-title">INJECT .PLY INTO BREACH REALITY</div>
          <div style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
            Header validated client-side via @useblurry/sdk inspectSplatPly()
          </div>
        </div>
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
};
