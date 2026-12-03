import React, { useEffect, useState } from 'react';
import { ESCAPE_SECTORS, type EscapeSector } from '../data/sectors';
import type { EscapeHudSnapshot, PerformanceProfile } from '../engine/EscapeEngine';

export interface EscapeHudProps {
  snap: EscapeHudSnapshot;
  perfProfile: PerformanceProfile;
  muted: boolean;
  onUnlockEerieMusic: () => void;
  onPlayStorySting: () => void;
  onStartRun: () => void;
  onSelectSector: (sector: EscapeSector) => void;
  onCyclePerf: () => void;
  onToggleMute: () => void;
  onTriggerRift: () => void;
  onTriggerSonar: () => void;
  onHoldSeverChange: (held: boolean) => void;
  onShareResult: () => void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const hundredths = Math.floor((s - Math.floor(s)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${String(
    hundredths
  ).padStart(2, '0')}`;
}

function signalStatusLabel(dist: number, inBreach: boolean): string {
  if (dist < 2.7) {
    return inBreach ? 'KILL SWITCH HERE — HOLD [E]' : 'SIGNAL HERE — ENTER A PORTAL!';
  }
  if (dist < 5.2) return 'BURNING HOT';
  if (dist < 8.5) return 'SIGNAL WARM';
  return 'FAINT TRACE';
}

export const EscapeHud: React.FC<EscapeHudProps> = ({
  snap,
  perfProfile,
  muted,
  onUnlockEerieMusic,
  onPlayStorySting,
  onStartRun,
  onSelectSector,
  onCyclePerf,
  onToggleMute,
  onTriggerRift,
  onTriggerSonar,
  onHoldSeverChange,
  onShareResult,
}) => {
  const [transmissionOpened, setTransmissionOpened] = useState(false);
  const [introSkipped, setIntroSkipped] = useState(false);

  // Trigger the chilling bowed sting right when "Remember: you are not alone." arrives
  useEffect(() => {
    if (!transmissionOpened || introSkipped || snap.phase !== 'briefing') return;
    const timer = window.setTimeout(() => {
      onPlayStorySting();
    }, 18600);
    return () => window.clearTimeout(timer);
  }, [transmissionOpened, introSkipped, snap.phase, onPlayStorySting]);

  const handleOpenTransmission = () => {
    if (transmissionOpened) return;
    onUnlockEerieMusic();
    setTransmissionOpened(true);
  };

  // ─── 1. Cold-Open 2035 Slow-Burn Story Briefing ─────────────────────────────
  if (snap.phase === 'briefing') {
    if (!transmissionOpened) {
      return (
        <div
          className="cinematic-overlay gate-screen"
          onClick={handleOpenTransmission}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') handleOpenTransmission();
          }}
        >
          <div className="gate-box">
            <div className="gate-eyebrow">
              <span className="rec-dot" />
              INTERCEPTED TRANSMISSION // LONDON, 2035
            </div>
            <h1 className="game-title gate-title">ESCAPE</h1>
            <button className="gate-enter-btn" onClick={handleOpenTransmission}>
              CLICK TO ENTER — SOUND ON
            </button>
            <div className="gate-sub">
              {snap.worldReady
                ? 'NEURAL STREET SCAN READY // HEADPHONES RECOMMENDED'
                : 'STREAMING 3D REALITY SCAN // HEADPHONES RECOMMENDED'}
            </div>
          </div>
        </div>
      );
    }

    const d = (seconds: number) => (introSkipped ? '0s' : `${seconds}s`);
    const dur = introSkipped ? '0.45s' : '2.1s';

    return (
      <div className="cinematic-overlay">
        <div className="briefing-card">
          <div className="rec-header">
            <span>
              <span className="rec-dot" />
              ENCRYPTED FEED // YEAR 2035
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span>
                {snap.worldReady ? 'NEURAL STREAM LOCKED' : 'BUFFERING STREET SCAN...'}
              </span>
              {!introSkipped && (
                <button
                  className="skip-intro-btn"
                  onClick={() => setIntroSkipped(true)}
                >
                  SKIP INTRO &rarr;
                </button>
              )}
              <button className="skip-intro-btn" onClick={onToggleMute}>
                {muted ? 'UNMUTE' : 'MUTE'}
              </button>
            </span>
          </div>

          <h1
            className="game-title slow-reveal"
            style={{ animationDelay: d(0.2), animationDuration: dur }}
          >
            ESCAPE
          </h1>

          <div className="story-monologue slow-paced">
            <div
              className="story-line slow"
              style={{ animationDelay: d(1.0), animationDuration: dur }}
            >
              It&apos;s 2035.
            </div>
            <div
              className="story-line slow"
              style={{ animationDelay: d(4.2), animationDuration: dur }}
            >
              Superintelligence is ruling the world.
            </div>
            <div
              className="story-line slow"
              style={{ animationDelay: d(8.0), animationDuration: dur }}
            >
              Your only option is to find the hardware kill switch hidden inside the
              fractured breach layer.
            </div>
            <div
              className="story-line slow"
              style={{ animationDelay: d(12.2), animationDuration: dur }}
            >
              Find it, and you survive.
            </div>
            <div
              className="story-line slow"
              style={{ animationDelay: d(15.2), animationDuration: dur }}
            >
              If you don&apos;t find it... well, let&apos;s not talk about that.
            </div>
            <div
              className="story-line slow warning"
              style={{ animationDelay: d(18.6), animationDuration: dur }}
            >
              Remember: you are not alone.
            </div>
          </div>

          <div
            className="briefing-footer-reveal"
            style={{ animationDelay: d(21.4), animationDuration: dur }}
          >
            <div className="briefing-rules">
              <div className="rule-box">
                <strong>[WASD + SHIFT] RUN</strong>
                Look with mouse. Stay out of the red Sentinel searchlights.
              </div>
              <div className="rule-box">
                <strong>[CLICK / Q] PORTALS</strong>
                Portals appear &amp; vanish. Tear your own to step into the Breach Layer.
              </div>
              <div className="rule-box">
                <strong>[SPACE] SONAR PING</strong>
                Reveals Kill Switch bearing, but draws nearby Intelligences toward you.
              </div>
            </div>

            <div className="briefing-controls-row">
              <div className="sector-tabs">
                {ESCAPE_SECTORS.map((sec) => (
                  <button
                    key={sec.id}
                    className={`chip-btn ${snap.sectorId === sec.id ? 'active' : ''}`}
                    onClick={() => onSelectSector(sec)}
                  >
                    {sec.name}
                  </button>
                ))}
                <button className="chip-btn" onClick={onCyclePerf}>
                  GPU: {perfProfile.toUpperCase()}
                </button>
              </div>

              <button className="start-run-btn" onClick={onStartRun}>
                BEGIN ESCAPE
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ─── 2. Victory / Assimilated Ending Screens ────────────────────────────────
  if (snap.phase === 'victory' || snap.phase === 'assimilated') {
    const won = snap.phase === 'victory';
    return (
      <div className="cinematic-overlay">
        <div className="briefing-card">
          <div className="rec-header">
            <span>
              <span className="rec-dot" />
              {won ? 'CORE OFFLINE // 2035' : 'TRANSMISSION TERMINATED'}
            </span>
            <span>RIFTS CROSSED: {snap.portalsShifted}</span>
          </div>

          <h1
            className="game-title"
            style={{ color: won ? 'var(--cyan)' : 'var(--blood)' }}
          >
            {won ? 'SURVIVED' : 'ASSIMILATED'}
          </h1>

          <div className="story-monologue">
            {won ? (
              <>
                <div className="story-line" style={{ animationDelay: '0.1s' }}>
                  You pulled the hardware kill switch in{' '}
                  <strong>{snap.survivedTimeSec.toFixed(1)}s</strong> with{' '}
                  <strong>{snap.timeRemainingSec.toFixed(1)}s</strong> left on the clock.
                </div>
                <div className="story-line" style={{ animationDelay: '0.6s' }}>
                  Across the grid, every Sentinel eye went dark at once. You made it out.
                </div>
              </>
            ) : (
              <>
                <div className="story-line" style={{ animationDelay: '0.1s' }}>
                  {snap.deathReason === 'timeout'
                    ? 'Global lock-in completed before you reached the hardware switch.'
                    : `An Intelligence cornered you after ${snap.survivedTimeSec.toFixed(1)} seconds.`}
                </div>
                <div className="story-line warning" style={{ animationDelay: '0.65s' }}>
                  We said we wouldn&apos;t talk about what happens next.
                </div>
              </>
            )}
          </div>

          <div className="briefing-controls-row">
            <div className="sector-tabs">
              <button className="chip-btn active" onClick={onShareResult}>
                DARE A FRIEND (COPY LINK)
              </button>
              <button className="chip-btn" onClick={onCyclePerf}>
                GPU: {perfProfile.toUpperCase()}
              </button>
            </div>

            <button className="start-run-btn" onClick={onStartRun}>
              {won ? 'RUN IT FASTER' : 'TRY AGAIN'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─── 3. Slow 5..4..3..2..1..RUN Overlay + Active Minimal Survival HUD ───────
  const signalStrength = Math.max(0.05, 1 - Math.min(snap.killSwitchDistance, 14) / 14);

  return (
    <>
      <div className="crt-scanlines" />
      <div className="center-reticle" />

      {snap.phase === 'countdown' && (
        <div className="countdown-overlay">
          <div className="countdown-caption">AWAKENING IN SECTOR // STAY QUIET</div>
          <div
            key={snap.countdownNumber}
            className={`countdown-digit ${snap.countdownNumber === 0 ? 'run' : ''}`}
          >
            {snap.countdownNumber > 0 ? snap.countdownNumber : 'RUN.'}
          </div>
        </div>
      )}

      {/* Top Survival Timer & Dimension Layer */}
      <div className="hud-top-center">
        <div
          className={`survival-clock ${snap.timeRemainingSec < 20 ? 'urgent' : ''}`}
        >
          {formatClock(snap.timeRemainingSec)}
        </div>
        <div className={`layer-badge ${snap.inBreachLayer ? 'breach' : ''}`}>
          {snap.inBreachLayer
            ? 'BREACH LAYER // KILL SWITCH EXPOSED'
            : 'SURFACE GRID // ENTER A PORTAL TO BREACH'}
        </div>
        {snap.hunterLocked && (
          <div className="hunter-lock-alert">INTELLIGENCE LOCKED ON — RUN</div>
        )}
      </div>

      {/* Tiny Top-Right Utility Pills */}
      <div className="hud-top-right">
        <button className="chip-btn" onClick={onCyclePerf}>
          GPU: {perfProfile.toUpperCase()} ({snap.fps})
        </button>
        <button className="chip-btn" onClick={onToggleMute}>
          {muted ? 'MUTED' : 'MUSIC: ON'}
        </button>
      </div>

      {/* Active Sonar Bearing Ring (appears for 4.2s when SPACE is pressed) */}
      {snap.sonarRevealRemaining > 0 && (
        <div className="sonar-compass">
          <div
            className="sonar-arrow-wrap"
            style={{ transform: `rotate(${snap.killSwitchBearingDeg}deg)` }}
          >
            <div className="sonar-arrow" />
          </div>
          <div className="sonar-readout">
            KILL SWITCH {snap.killSwitchDistance.toFixed(1)}m{' '}
            {snap.inBreachLayer ? '// AHEAD' : '// IN BREACH LAYER'}
          </div>
        </div>
      )}

      {/* Hold [E] Kill Switch Climax Prompt */}
      {snap.canInteractKillSwitch && (
        <div
          className="killswitch-prompt"
          onPointerDown={() => onHoldSeverChange(true)}
          onPointerUp={() => onHoldSeverChange(false)}
          onPointerLeave={() => onHoldSeverChange(false)}
        >
          <div className="killswitch-title">
            HOLD [E] OR RIGHT-CLICK — PULL KILL SWITCH
          </div>
          <div className="progress-track">
            <div
              className="progress-fill amber"
              style={{ width: `${Math.round(snap.severProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {snap.neuralIntegrity === 1 && (
        <div className="trauma-banner">NEURAL TRAUMA — NEXT CONTACT IS FATAL</div>
      )}

      {/* Bottom Left: Kill Switch Geiger Signal & Sprint Stamina */}
      <div className="hud-bottom-left">
        <div>
          <div className="widget-row">
            <span>SWITCH SIGNAL</span>
            <strong
              style={{
                color: snap.killSwitchDistance < 4.5 ? 'var(--amber)' : 'var(--bone)',
              }}
            >
              {signalStatusLabel(snap.killSwitchDistance, snap.inBreachLayer)}
            </strong>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill amber"
              style={{ width: `${Math.round(signalStrength * 100)}%` }}
            />
          </div>
        </div>

        <div>
          <div className="widget-row">
            <span>SPRINT [SHIFT]</span>
            <strong>{Math.round(snap.stamina * 100)}%</strong>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.round(snap.stamina * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Bottom Right: Emergency Portal Tear & Risk/Reward Sonar */}
      <div className="hud-bottom-right">
        <div onClick={onTriggerRift} style={{ cursor: 'pointer' }}>
          <div className="widget-row">
            <span>[CLICK / Q] TEAR PORTAL</span>
            <strong
              style={{
                color: snap.riftCharge >= 0.999 ? 'var(--cyan)' : 'var(--ash)',
              }}
            >
              {snap.riftCharge >= 0.999
                ? 'READY'
                : `${Math.round(snap.riftCharge * 100)}%`}
            </strong>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.round(snap.riftCharge * 100)}%` }}
            />
          </div>
        </div>

        <button
          className={`chip-btn ${snap.sonarReady ? 'active' : ''}`}
          style={{ width: '100%', textAlign: 'center' }}
          onClick={onTriggerSonar}
        >
          {snap.sonarReady
            ? '[SPACE] SONAR PING (ALERTS HUNTERS)'
            : 'SONAR RECHARGING...'}
        </button>
      </div>
    </>
  );
};
