import React from 'react';
import { ESCAPE_SECTORS, type EscapeSector } from '../data/sectors';
import type { EscapeHudSnapshot, PerformanceProfile } from '../engine/EscapeEngine';

export interface EscapeHudProps {
  snap: EscapeHudSnapshot;
  perfProfile: PerformanceProfile;
  muted: boolean;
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
  onStartRun,
  onSelectSector,
  onCyclePerf,
  onToggleMute,
  onTriggerRift,
  onTriggerSonar,
  onHoldSeverChange,
  onShareResult,
}) => {
  // ─── 1. Cold-Open 2035 Story Briefing ───────────────────────────────────────
  if (snap.phase === 'briefing') {
    return (
      <div className="cinematic-overlay">
        <div className="briefing-card">
          <div className="rec-header">
            <span>
              <span className="rec-dot" />
              ENCRYPTED FEED // YEAR 2035
            </span>
            <span>
              {snap.worldReady ? 'NEURAL STREAM LOCKED' : 'BUFFERING STREET SCAN...'}
            </span>
          </div>

          <h1 className="game-title">ESCAPE</h1>

          <div className="story-monologue">
            <div className="story-line" style={{ animationDelay: '0.1s' }}>
              It&apos;s 2035. Superintelligence is ruling the world.
            </div>
            <div className="story-line" style={{ animationDelay: '0.55s' }}>
              Your only option is to find the hardware kill switch hidden inside the
              fractured breach layer.
            </div>
            <div className="story-line" style={{ animationDelay: '1.05s' }}>
              Find it, and you survive. If you don&apos;t find it... well, let&apos;s not
              talk about that.
            </div>
            <div className="story-line warning" style={{ animationDelay: '1.65s' }}>
              Remember: you are not alone.
            </div>
          </div>

          <div className="briefing-rules">
            <div className="rule-box">
              <strong>[WASD + SHIFT] RUN</strong>
              Look with mouse. Sprint away when red searchlights lock onto you.
            </div>
            <div className="rule-box">
              <strong>[CLICK / Q] PORTALS</strong>
              Portals appear &amp; vanish. Tear your own to dive into the Breach Layer.
            </div>
            <div className="rule-box">
              <strong>[SPACE] SONAR PING</strong>
              Points to the Kill Switch, but alerts nearby Intelligences to your spot.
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
              INITIATE ESCAPE
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─── 2.Victory / Assimilated Ending Screens ─────────────────────────────────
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
                <div className="story-line" style={{ animationDelay: '0.05s' }}>
                  You pulled the hardware kill switch in{' '}
                  <strong>{snap.survivedTimeSec.toFixed(1)}s</strong> with{' '}
                  <strong>{snap.timeRemainingSec.toFixed(1)}s</strong> left on the clock.
                </div>
                <div className="story-line" style={{ animationDelay: '0.35s' }}>
                  Across the grid, every Sentinel eye went dark at once. You made it out.
                </div>
              </>
            ) : (
              <>
                <div className="story-line" style={{ animationDelay: '0.05s' }}>
                  {snap.deathReason === 'timeout'
                    ? '90.0 seconds elapsed. Global lock-in completed before you reached the switch.'
                    : `An Intelligence cornered you after ${snap.survivedTimeSec.toFixed(1)} seconds.`}
                </div>
                <div className="story-line warning" style={{ animationDelay: '0.35s' }}>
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

  // ─── 3. 3..2..1..RUN Overlay + Active Minimal Survival HUD ──────────────────
  const signalStrength = Math.max(0.05, 1 - Math.min(snap.killSwitchDistance, 14) / 14);

  return (
    <>
      <div className="crt-scanlines" />
      <div className="center-reticle" />

      {snap.phase === 'countdown' && (
        <div className="countdown-overlay">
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
          {muted ? 'MUTED' : 'AUDIO'}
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
