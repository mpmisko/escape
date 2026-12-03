import React, { useEffect, useRef, useState } from 'react';
import { EscapeAudio } from './audio/EscapeAudio';
import type { EscapeSector } from './data/sectors';
import {
  EscapeEngine,
  type EscapeHudSnapshot,
  type PerformanceProfile,
} from './engine/EscapeEngine';
import { EscapeHud } from './ui/EscapeHud';

const INITIAL_SNAP: EscapeHudSnapshot = {
  phase: 'briefing',
  countdownNumber: 5,
  timeRemainingSec: 105,
  survivedTimeSec: 0,
  inBreachLayer: false,
  stamina: 1,
  riftCharge: 1,
  sonarReady: true,
  sonarRevealRemaining: 0,
  killSwitchDistance: 9.5,
  killSwitchBearingDeg: 0,
  canInteractKillSwitch: false,
  severProgress: 0,
  hunterNearestDist: 10,
  hunterLocked: false,
  neuralIntegrity: 2,
  portalsShifted: 0,
  worldReady: false,
  fps: 60,
  sectorId: 'seven-dials',
  deathReason: null,
};

export const App: React.FC = () => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EscapeEngine | null>(null);
  const audioRef = useRef<EscapeAudio | null>(null);

  const [snap, setSnap] = useState<EscapeHudSnapshot>(INITIAL_SNAP);
  const [perfProfile, setPerfProfile] = useState<PerformanceProfile>('turbo');
  const [muted, setMuted] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const audio = new EscapeAudio();
    audioRef.current = audio;

    const engine = new EscapeEngine(container, audio, setSnap);
    engineRef.current = engine;

    return () => {
      engine.dispose();
      audio.dispose();
      engineRef.current = null;
      audioRef.current = null;
    };
  }, []);

  const handleCyclePerf = () => {
    const order: PerformanceProfile[] = ['turbo', 'balanced', 'ultra'];
    const next = order[(order.indexOf(perfProfile) + 1) % order.length];
    setPerfProfile(next);
    engineRef.current?.setPerformanceProfile(next);
    showToast(`GPU MODE: ${next.toUpperCase()}`);
  };

  const handleSelectSector = (sector: EscapeSector) => {
    engineRef.current?.loadSector(sector);
    showToast(`LOADING SECTOR: ${sector.name}`);
  };

  const handleShareResult = async () => {
    const url = window.location.origin + window.location.pathname;
    const text =
      snap.phase === 'victory'
        ? `It's 2035. I pulled the Kill Switch and escaped in ${snap.survivedTimeSec.toFixed(
            1
          )}s. Think you can survive? ${url}`
        : `It's 2035. The Superintelligence got me after ${snap.survivedTimeSec.toFixed(
            1
          )}s. Find the Kill Switch: ${url}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('CHALLENGE COPIED TO CLIPBOARD');
    } catch {
      showToast(url);
    }
  };

  return (
    <div className="escape-root">
      <div ref={viewportRef} className="escape-viewport" />

      <EscapeHud
        snap={snap}
        perfProfile={perfProfile}
        muted={muted}
        onUnlockEerieMusic={() => audioRef.current?.startEerieMusic()}
        onPlayStorySting={() => audioRef.current?.playStorySting()}
        onStartRun={() => engineRef.current?.initiateCountdown()}
        onSelectSector={handleSelectSector}
        onCyclePerf={handleCyclePerf}
        onToggleMute={() => {
          const next = audioRef.current?.toggleMute() ?? false;
          setMuted(next);
        }}
        onTriggerRift={() => engineRef.current?.tryPlayerTearPortal()}
        onTriggerSonar={() => engineRef.current?.trySonarPing()}
        onHoldSeverChange={(held) => engineRef.current?.setManualInteractHeld(held)}
        onShareResult={handleShareResult}
      />

      {toast && <div className="toast-msg">{toast}</div>}
    </div>
  );
};
