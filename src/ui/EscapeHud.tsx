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
  onRandomSector: () => void;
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

function signalStatusLabel(dist: number, breachOnCurrentMap: boolean): string {
  if (!breachOnCurrentMap) {
    return 'NOT ON THIS MAP — ENTER A PORTAL';
  }
  if (dist < 2.8) {
    return 'SWITCH RIGHT HERE — HOLD [E]!';
  }
  if (dist < 5.2) return 'BURNING HOT';
  if (dist < 8.5) return 'SIGNAL WARM';
  return 'SIGNAL DETECTED HERE';
}

export const EscapeHud: React.FC<EscapeHudProps> = ({
  snap,
  perfProfile,
  muted,
  onUnlockEerieMusic,
  onPlayStorySting,
  onStartRun,
  onSelectSector,
  onRandomSector,
  onCyclePerf,
  onToggleMute,
  onTriggerRift,
  onTriggerSonar,
  onHoldSeverChange,
  onShareResult,
}) => {
  const [transmissionOpened, setTransmissionOpened] = useState(false);
  const [introSkipped, setIntroSkipped] = useState(false);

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

  // ─── 1. Cold-Open 2035 Slow-Burn Story Briefing + All 15 Maps Picker ────────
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
              INTERCEPTED TRANSMISSION // YEAR 2035
            </div>
            <h1 className="game-title gate-title">ESCAPE</h1>
            <button className="gate-enter-btn" onClick={handleOpenTransmission}>
              CLICK TO ENTER — SOUND ON
            </button>
            <div className="gate-sub">
              {snap.worldReady
                ? '15 REAL-WORLD LOCATIONS LINKED // HEADPHONES RECOMMENDED'
                : 'STREAMING 3D REALITY SCANS // HEADPHONES RECOMMENDED'}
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
              ENCRYPTED FEED // 15 SECTORS LINKED
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span>
                {snap.worldReady ? `PREVIEW: ${snap.activeMapName}` : 'STREAMING...'}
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
              Your only option is to find the hardware breach switch — hidden across a
              shifting network of 15 real-world locations.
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
                <strong>1. PORTALS TELEPORT MAPS</strong>
                Walk into glowing portals (or press <b>[Q / CLICK]</b>) to travel between
                streets, abbey ruins, reservoirs &amp; halls.
              </div>
              <div className="rule-box">
                <strong>2. SCAN THE 5-MAP NETWORK</strong>
                Each run links 5 maps from all 15 locations. Watch the top scanner or
                press <b>[SPACE] Sonar</b> to find the switch&apos;s map.
              </div>
              <div className="rule-box">
                <strong>3. EVADE &amp; HOLD [E]</strong>
                Sprint with <b>[WASD + SHIFT]</b> to dodge Sentinel beams. Hold{' '}
                <b>[E]</b> at the golden switch to win.
              </div>
            </div>

            {/* All 15 Official Blurry Maps Selector */}
            <div className="all-maps-picker">
              <div className="picker-header">
                <span>SELECT STARTING LOCATION ({ESCAPE_SECTORS.length} MAPS):</span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button className="chip-btn" onClick={onRandomSector}>
                    RANDOM START
                  </button>
                  <button className="chip-btn" onClick={onCyclePerf}>
                    GPU: {perfProfile.toUpperCase()}
                  </button>
                </div>
              </div>
              <div className="maps-grid">
                {ESCAPE_SECTORS.map((sec) => {
                  const selected = snap.startingSectorId === sec.id;
                  return (
                    <button
                      key={sec.id}
                      className={`map-choice-btn ${selected ? 'active' : ''}`}
                      style={
                        selected ? { borderColor: sec.accentHex } : undefined
                      }
                      onClick={() => onSelectSector(sec)}
                    >
                      <span
                        className="map-choice-dot"
                        style={{ background: sec.accentHex }}
                      />
                      <span className="map-choice-name">{sec.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="briefing-action-bar">
              <span className="selected-map-meta">
                STARTING IN <b>{snap.activeMapName}</b> ({snap.activeMapLocation}) + 4
                LINKED PORTAL MAPS
              </span>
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
            <span>PORTALS CROSSED: {snap.portalsShifted}</span>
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
                  You tracked the Breach Switch to <strong>{snap.breachMapName}</strong>{' '}
                  and pulled it in <strong>{snap.survivedTimeSec.toFixed(1)}s</strong>.
                </div>
                <div className="story-line" style={{ animationDelay: '0.6s' }}>
                  Across every connected sector, all Sentinel eyes went dark at once.
                </div>
              </>
            ) : (
              <>
                <div className="story-line" style={{ animationDelay: '0.1s' }}>
                  {snap.deathReason === 'timeout'
                    ? `Time ran out. The Breach Switch was hidden in ${snap.breachMapName}.`
                    : `An Intelligence caught you in ${snap.activeMapName} after ${snap.survivedTimeSec.toFixed(
                        1
                      )}s (Switch was in ${snap.breachMapName}).`}
                </div>
                <div className="story-line warning" style={{ animationDelay: '0.65s' }}>
                  We said we wouldn&apos;t talk about what happens next.
                </div>
              </>
            )}
          </div>

          <div className="briefing-action-bar">
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button className="chip-btn active" onClick={onShareResult}>
                DARE A FRIEND (COPY LINK)
              </button>
              <button className="chip-btn" onClick={onRandomSector}>
                NEW RANDOM START MAP
              </button>
              <button className="chip-btn" onClick={onCyclePerf}>
                GPU: {perfProfile.toUpperCase()}
              </button>
            </div>

            <button className="start-run-btn" onClick={onStartRun}>
              {won ? 'NEW 5-MAP RUN' : 'TRY AGAIN'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─── 3. Active Survival HUD + Sleek Translucent Pill Portal Labels ──────────
  const signalStrength = snap.breachOnCurrentMap
    ? Math.max(0.12, 1 - Math.min(snap.killSwitchDistance, 14) / 14)
    : 0;

  const visitedLookup = new Map(snap.runMaps.map((m) => [m.index, m.visited]));

  return (
    <>
      <div className="crt-scanlines" />
      <div className="center-reticle" />

      {/* Sleek Glass Capsule Labels Floating Above Visible Portals */}
      <div className="portal-markers-layer">
        {snap.portalMarkers.map((m) => {
          const isKnownSwitchMap =
            snap.breachMapDiscovered && m.targetMapIndex === snap.breachMapIndex;
          const isVisited = visitedLookup.get(m.targetMapIndex) ?? false;

          return (
            <div
              key={m.id}
              className={`portal-pill ${isKnownSwitchMap ? 'priority' : ''} ${
                m.collapsing ? 'collapsing' : ''
              }`}
              style={{
                left: `${(m.screenX * 100).toFixed(2)}%`,
                top: `${(m.screenY * 100).toFixed(2)}%`,
                borderColor: isKnownSwitchMap ? '#ffbe0b' : `${m.accentHex}88`,
              }}
            >
              <span
                className="portal-pill-dot"
                style={{
                  background: isKnownSwitchMap ? '#ffbe0b' : m.accentHex,
                  boxShadow: `0 0 8px ${isKnownSwitchMap ? '#ffbe0b' : m.accentHex}`,
                }}
              />
              <span className="portal-pill-dest">&rarr; {m.targetMapName}</span>
              <span className="portal-pill-meta">
                {isKnownSwitchMap
                  ? '⚡ SWITCH'
                  : !isVisited
                  ? `NEW · ${m.distance.toFixed(0)}m`
                  : `${m.distance.toFixed(0)}m`}
              </span>
            </div>
          );
        })}
      </div>

      {snap.phase === 'countdown' && (
        <div className="countdown-overlay">
          <div className="countdown-caption">
            {snap.activeMapName} ({snap.activeMapLocation}) // WALK INTO PORTALS TO
            TRAVEL MAPS
          </div>
          <div
            key={snap.countdownNumber}
            className={`countdown-digit ${snap.countdownNumber === 0 ? 'run' : ''}`}
          >
            {snap.countdownNumber > 0 ? snap.countdownNumber : 'RUN.'}
          </div>
        </div>
      )}

      {/* Top Center: Clock + 5-Map Run Network + Objective Guidance */}
      <div className="hud-top-center">
        <div
          className={`survival-clock ${snap.timeRemainingSec < 20 ? 'urgent' : ''}`}
        >
          {formatClock(snap.timeRemainingSec)}
        </div>

        <div className="map-network-bar">
          {snap.runMaps.map((node) => {
            const isHere = snap.activeMapIndex === node.index;
            const knownSwitch =
              snap.breachMapDiscovered && snap.breachMapIndex === node.index;
            const cleared = node.visited && snap.breachMapIndex !== node.index;

            return (
              <div
                key={node.id}
                className={`map-node-pill ${isHere ? 'current' : ''} ${
                  knownSwitch ? 'has-switch' : ''
                } ${cleared && !isHere ? 'cleared' : ''}`}
                style={isHere ? { borderColor: node.accentHex } : undefined}
              >
                <span className="map-node-name">{node.name}</span>
                <span className="map-node-tag">
                  {knownSwitch
                    ? '⚡ SWITCH'
                    : cleared
                    ? isHere
                      ? '● HERE (CLEAR)'
                      : '✗ CLEAR'
                    : isHere
                    ? '● HERE'
                    : '? UNSEARCHED'}
                </span>
              </div>
            );
          })}
        </div>

        <div
          className={`layer-badge ${
            snap.breachOnCurrentMap ? 'breach-found' : 'need-portal'
          }`}
        >
          {snap.breachOnCurrentMap
            ? `⚡ BREACH SWITCH IS IN ${snap.activeMapName}! FOLLOW SIGNAL OR PRESS [SPACE] SONAR`
            : snap.breachMapDiscovered
            ? `✗ NOT HERE — ENTER A ${snap.breachMapName} PORTAL (OR PRESS [Q] TO OPEN ONE)`
            : `✗ NO SWITCH IN ${snap.activeMapName} — WALK INTO A PORTAL TO SEARCH ANOTHER MAP`}
        </div>

        {snap.hunterLocked && (
          <div className="hunter-lock-alert">
            SENTINEL LOCKED ON — SPRINT OR DIVE INTO A PORTAL!
          </div>
        )}
      </div>

      {snap.arrivalBanner && snap.phase === 'playing' && (
        <div
          className={`arrival-banner ${
            snap.arrivalBanner.isBreachHere ? 'breach' : ''
          }`}
        >
          <div className="arrival-title">{snap.arrivalBanner.title}</div>
          <div className="arrival-sub">{snap.arrivalBanner.subtitle}</div>
        </div>
      )}

      <div className="hud-top-right">
        <button className="chip-btn" onClick={onCyclePerf}>
          GPU: {perfProfile.toUpperCase()} ({snap.fps})
        </button>
        <button className="chip-btn" onClick={onToggleMute}>
          {muted ? 'MUTED' : 'MUSIC: ON'}
        </button>
      </div>

      {snap.sonarRevealRemaining > 0 && (
        <div className="sonar-compass">
          <div
            className="sonar-arrow-wrap"
            style={{ transform: `rotate(${snap.sonarBearingDeg}deg)` }}
          >
            <div className="sonar-arrow" />
          </div>
          <div className="sonar-readout">{snap.sonarReadoutText}</div>
        </div>
      )}

      {snap.canInteractKillSwitch && (
        <div
          className="killswitch-prompt"
          onPointerDown={() => onHoldSeverChange(true)}
          onPointerUp={() => onHoldSeverChange(false)}
          onPointerLeave={() => onHoldSeverChange(false)}
        >
          <div className="killswitch-title">
            HOLD [E] OR RIGHT-CLICK — PULL BREACH SWITCH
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

      <div className="hud-bottom-left">
        <div>
          <div className="widget-row">
            <span>BREACH SWITCH</span>
            <strong
              style={{
                color: snap.breachOnCurrentMap ? 'var(--amber)' : 'var(--cyan)',
              }}
            >
              {signalStatusLabel(snap.killSwitchDistance, snap.breachOnCurrentMap)}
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

      <div className="hud-bottom-right">
        <div onClick={onTriggerRift} style={{ cursor: 'pointer' }}>
          <div className="widget-row">
            <span>[CLICK / Q] &rarr; {snap.nextPortalTargetName}</span>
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
            ? '[SPACE] SONAR (LOCATES SWITCH MAP)'
            : 'SONAR RECHARGING...'}
        </button>
      </div>
    </>
  );
};
