import React, { useRef, useState } from 'react';
import type { SplatQualityPreset } from '@useblurry/sdk';
import {
  BLURRY_DEMO_MODELS,
  COLOR_GRADES,
  MULTIVERSE_PRESETS,
  type ColorGradeId,
  type MultiversePreset,
} from '../data/presets';
import type { PerformanceProfile, RiftTelemetry } from '../engine/RiftEngine';

export interface TacticalHudProps {
  telemetry: RiftTelemetry;
  perfProfile: PerformanceProfile;
  activePresetId: string;
  worldAId: string;
  worldBId: string;
  gradeA: ColorGradeId;
  gradeB: ColorGradeId;
  portalHue: number;
  qualityPreset: SplatQualityPreset | 'auto';
  muted: boolean;
  handActive: boolean;
  handStatus: string;
  hudHidden: boolean;
  onToggleHudHidden: () => void;
  onSelectPreset: (preset: MultiversePreset) => void;
  onChangeWorlds: (worldAId: string, worldBId: string) => void;
  onChangeGrades: (gradeA: ColorGradeId, gradeB: ColorGradeId) => void;
  onChangeHue: (hue: number) => void;
  onChangeQuality: (preset: SplatQualityPreset | 'auto') => void;
  onCyclePerfProfile: () => void;
  onSpawnFrontPortal: () => void;
  onShockwave: () => void;
  onToggleShape: () => void;
  onToggleInvert: () => void;
  onCycleVision: () => void;
  onToggleAutopilot: () => void;
  onUndoPortal: () => void;
  onClearPortals: () => void;
  onToggleMute: () => void;
  onToggleHand: (canvas: HTMLCanvasElement | null) => void;
  onUploadPly: (file: File, slot: 'A' | 'B') => void;
  onShareLink: () => void;
}

function formatSplats(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

const VISION_LABELS = ['PHOTOREAL', 'LIDAR NORMALS', 'REALITY X-RAY'] as const;

export const TacticalHud: React.FC<TacticalHudProps> = ({
  telemetry,
  perfProfile,
  activePresetId,
  worldAId,
  worldBId,
  gradeA,
  gradeB,
  portalHue,
  qualityPreset,
  muted,
  handActive,
  handStatus,
  hudHidden,
  onToggleHudHidden,
  onSelectPreset,
  onChangeWorlds,
  onChangeGrades,
  onChangeHue,
  onChangeQuality,
  onCyclePerfProfile,
  onSpawnFrontPortal,
  onShockwave,
  onToggleShape,
  onToggleInvert,
  onCycleVision,
  onToggleAutopilot,
  onUndoPortal,
  onClearPortals,
  onToggleMute,
  onToggleHand,
  onUploadPly,
  onShareLink,
}) => {
  const [matrixOpen, setMatrixOpen] = useState(false);
  const handCanvasRef = useRef<HTMLCanvasElement | null>(null);

  if (hudHidden) {
    return (
      <div className="hud-restore-pill">
        <button className="tac-btn" onClick={onToggleHudHidden}>
          SHOW HUD <span className="kbd">H</span>
        </button>
      </div>
    );
  }

  const primaryLabel = telemetry.realityInverted
    ? telemetry.worldBName
    : telemetry.worldAName;
  const breachLabel = telemetry.realityInverted
    ? telemetry.worldAName
    : telemetry.worldBName;

  return (
    <>
      <div className="hud-frame-vignette" />
      <div className="hud-boresight" />

      {/* Top Aerospace Telemetry Bar */}
      <header className="hud-topbar">
        <div className="hud-brand">
          <div className="brand-mark">
            <div className="brand-title">
              <span
                className={`status-led ${telemetry.realityInverted ? 'inverted' : ''}`}
              />
              RIFTWALKER
            </div>
            <div className="brand-sub">BLURRY 3DGS MULTIVERSE INSTRUMENT</div>
          </div>

          <div className="polarity-pill">
            <span>ANCHOR:</span>
            <span className="world-tag">{primaryLabel}</span>
            <span style={{ opacity: 0.45 }}>//</span>
            <span>BREACH:</span>
            <span className="world-tag breach">{breachLabel}</span>
          </div>
        </div>

        <div className="hud-metrics">
          <div className="metric-cell">
            <span className="metric-label">SPLATS DRAWN</span>
            <span className="metric-val accent">
              {formatSplats(telemetry.renderedSplats)} / {formatSplats(telemetry.residentSplats)}
            </span>
          </div>

          <div className="metric-cell">
            <span className="metric-label">LASER RANGE</span>
            <span className="metric-val">
              {telemetry.rangefinderMeters !== null
                ? `${telemetry.rangefinderMeters.toFixed(2)} m`
                : '--.-- m'}
            </span>
          </div>

          <div className="metric-cell">
            <span className="metric-label">RIFTS</span>
            <span className="metric-val">{telemetry.portalCount} / 6</span>
          </div>

          <div className="metric-cell">
            <span className="metric-label">FPS // TIER</span>
            <span className="metric-val">
              {telemetry.fps} // {telemetry.effectivePreset.toUpperCase()}
            </span>
          </div>

          <button
            className={`tac-btn ${perfProfile === 'turbo' ? 'active' : ''}`}
            onClick={onCyclePerfProfile}
            title="Switch GPU performance mode (Laptop Turbo / Balanced / Ultra)"
          >
            GPU: {perfProfile.toUpperCase()}
          </button>

          <button className="tac-btn" onClick={onToggleMute} title="Toggle spatial synth">
            {muted ? 'AUDIO OFF' : 'SYNTH ON'}
          </button>

          <button className="tac-btn active" onClick={onShareLink} title="Copy URL with your exact portals & worlds">
            SHARE RIFT
          </button>

          <button className="tac-btn" onClick={onToggleHudHidden} title="Cinema clean view (H)">
            <span className="kbd">H</span>
          </button>
        </div>
      </header>

      {/* Left Scenario & Hand Telekinesis Rail */}
      <aside className="hud-left-rail">
        <section className="hud-panel">
          <div className="panel-header">
            <span>BREACH SCENARIOS</span>
            <span style={{ color: 'var(--cyan)', fontSize: '9px' }}>ZERO-KEY LIVE</span>
          </div>
          <div className="preset-list">
            {MULTIVERSE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                className={`preset-card ${activePresetId === preset.id ? 'active' : ''}`}
                onClick={() => onSelectPreset(preset)}
              >
                <div className="preset-top">
                  <span>{preset.title}</span>
                  <span className="preset-code">{preset.code}</span>
                </div>
                <div className="preset-desc">{preset.tagline}</div>
              </button>
            ))}
          </div>
        </section>

        <section className="hud-panel">
          <div className="panel-header">
            <span>HAND TELEKINESIS</span>
            <span style={{ fontSize: '9px' }}>WEBCAM AI</span>
          </div>
          <button
            className={`tac-btn ${handActive ? 'crimson active' : ''}`}
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => onToggleHand(handCanvasRef.current)}
          >
            {handActive ? 'DISABLE HAND RIG' : 'ENABLE HAND PINCH RIG'}
          </button>

          <div
            className="hand-preview-wrap"
            style={{ display: handActive ? 'block' : 'none' }}
          >
            <canvas
              ref={handCanvasRef}
              width={240}
              height={160}
              className="hand-preview-canvas"
            />
            <div className="hand-status-bar">{handStatus}</div>
          </div>

          {!handActive && (
            <div className="preset-desc" style={{ marginTop: 6 }}>
              Pinch thumb + index in mid-air to tear rifts, spread two hands to stretch them,
              snap open palm for LiDAR wave.
            </div>
          )}
        </section>

        <section className="hud-panel" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
          <div className="panel-header" style={{ marginBottom: 4 }}>
            <span>STREAM TELEMETRY</span>
            <span>
              [{telemetry.cameraCoords[0]}, {telemetry.cameraCoords[1]},{' '}
              {telemetry.cameraCoords[2]}]
            </span>
          </div>
          <div>WORLD A: {telemetry.worldAStatus.toUpperCase()}</div>
          <div>WORLD B: {telemetry.worldBStatus.toUpperCase()}</div>
        </section>
      </aside>

      {/* Bottom Deck & Expandable Multiverse Matrix */}
      <footer className="hud-bottom-deck">
        {matrixOpen && (
          <div className="matrix-drawer">
            <div className="world-column">
              <div className="col-title">ANCHOR REALITY [WORLD A]</div>
              <select
                className="hud-select"
                value={worldAId}
                onChange={(e) => onChangeWorlds(e.target.value, worldBId)}
              >
                {BLURRY_DEMO_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} — {m.subtitle}
                  </option>
                ))}
              </select>
              <select
                className="hud-select"
                value={gradeA}
                onChange={(e) => onChangeGrades(e.target.value as ColorGradeId, gradeB)}
              >
                {Object.values(COLOR_GRADES).map((g) => (
                  <option key={g.id} value={g.id}>
                    GRADE: {g.label}
                  </option>
                ))}
              </select>
              <label className="hud-file-label">
                + LOAD LOCAL .PLY INTO A
                <input
                  type="file"
                  accept=".ply"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadPly(f, 'A');
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>

            <div className="world-column">
              <div className="col-title breach">BREACH REALITY [WORLD B]</div>
              <select
                className="hud-select"
                value={worldBId}
                onChange={(e) => onChangeWorlds(worldAId, e.target.value)}
              >
                {BLURRY_DEMO_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} — {m.subtitle}
                  </option>
                ))}
              </select>
              <select
                className="hud-select"
                value={gradeB}
                onChange={(e) => onChangeGrades(gradeA, e.target.value as ColorGradeId)}
              >
                {Object.values(COLOR_GRADES).map((g) => (
                  <option key={g.id} value={g.id}>
                    GRADE: {g.label}
                  </option>
                ))}
              </select>
              <label className="hud-file-label">
                + LOAD LOCAL .PLY INTO B
                <input
                  type="file"
                  accept=".ply"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadPly(f, 'B');
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>

            <div className="world-column">
              <div className="col-title" style={{ color: 'var(--amber)' }}>
                OPTICS & STREAM BUDGET
              </div>
              <label style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                PORTAL PLASMA HUE ({Math.round(portalHue * 360)} deg)
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={portalHue}
                  onChange={(e) => onChangeHue( parseFloat(e.target.value) )}
                  style={{ width: '100%', accentColor: 'var(--cyan)', marginTop: 4 }}
                />
              </label>
              <select
                className="hud-select"
                value={qualityPreset}
                onChange={(e) =>
                  onChangeQuality(e.target.value as SplatQualityPreset | 'auto')
                }
              >
                <option value="auto">QUALITY: AUTO ADAPTIVE</option>
                <option value="low">QUALITY: LOW</option>
                <option value="medium">QUALITY: MEDIUM</option>
                <option value="high">QUALITY: HIGH</option>
                <option value="ultra">QUALITY: ULTRA</option>
              </select>
              <div style={{ fontSize: '9px', color: 'var(--text-muted)', lineHeight: 1.35 }}>
                Drop any Gaussian Splat .ply onto the window to validate via inspectSplatPly.
              </div>
            </div>
          </div>
        )}

        <div className="action-bar">
          <button
            className={`tac-btn ${matrixOpen ? 'active' : ''}`}
            onClick={() => setMatrixOpen((v) => !v)}
          >
            {matrixOpen ? 'CLOSE LAB MATRIX' : 'MIX 15 CITIES / .PLY'}
          </button>

          <button className="tac-btn" onClick={onSpawnFrontPortal}>
            SPAWN RIFT
          </button>

          <button className="tac-btn" onClick={onShockwave}>
            LIDAR PULSE <span className="kbd">SPACE</span>
          </button>

          <button className="tac-btn" onClick={onToggleShape}>
            SHAPE: {telemetry.activeShape.toUpperCase()} <span className="kbd">R</span>
          </button>

          <button
            className={`tac-btn crimson ${telemetry.realityInverted ? 'active' : ''}`}
            onClick={onToggleInvert}
          >
            {telemetry.realityInverted ? 'INVERTED' : 'FLIP REALITY'}{' '}
            <span className="kbd">F</span>
          </button>

          <button
            className={`tac-btn ${telemetry.visionMode > 0 ? 'active' : ''}`}
            onClick={onCycleVision}
          >
            {VISION_LABELS[telemetry.visionMode]} <span className="kbd">T</span>
          </button>

          <button
            className={`tac-btn ${telemetry.autopilot ? 'active' : ''}`}
            onClick={onToggleAutopilot}
          >
            AUTOPILOT <span className="kbd">G</span>
          </button>

          <button className="tac-btn" onClick={onUndoPortal}>
            UNDO <span className="kbd">Z</span>
          </button>

          <button className="tac-btn" onClick={onClearPortals}>
            CLEAR <span className="kbd">X</span>
          </button>
        </div>

        <div className="controls-hint">
          CLICK ANY SURFACE = TEAR RIFT // SHIFT+DRAG = SCULPT SIZE // DRAG = LOOK // WASD + SCROLL = FLY THROUGH PORTALS // ALT+SCROLL = RESIZE
        </div>
      </footer>
    </>
  );
};
