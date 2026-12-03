import type { ColorAdjustments } from '@useblurry/sdk';

export interface EscapeSector {
  id: string;
  code: string;
  name: string;
  location: string;
  placeId: string;
  modelId: string;
  /** Known street spawn & center if calibrated; otherwise auto-derived from onBounds */
  spawnPos?: [number, number, number];
  arenaCenter?: [number, number, number];
}

export const ESCAPE_SECTORS: readonly EscapeSector[] = [
  {
    id: 'seven-dials',
    code: 'SEC-01',
    name: 'SEVEN DIALS',
    location: 'LONDON // QUADRANT 4',
    placeId: 'h8oatg1xurke9ifl6yik99io',
    modelId: 'b7r11yeeky4vg5fb3yzrbev2',
    spawnPos: [2.0, 2.0, 4.6],
    arenaCenter: [2.0, 2.0, 0.2],
  },
  {
    id: 'brick-lane',
    code: 'SEC-02',
    name: 'BRICK LANE',
    location: 'EAST GRID // CORRIDOR 9',
    placeId: 'b0c2fupbuh7b1q3m0vh1zyoh',
    modelId: 'ahuqxzt6r0o9jezizo9lrn4x',
  },
  {
    id: 'shoreditch',
    code: 'SEC-03',
    name: 'SHOREDITCH',
    location: 'ARTERIAL // NODE 12',
    placeId: 'szeyfu2x6yup4ym5p12rs35p',
    modelId: 'e4ef0n32ajqwuail1ljty7m4',
  },
] as const;

/** Bleak 2035 surveillance-grid overcast grade (Dimension 0) */
export const SURFACE_GRID_GRADE: Partial<ColorAdjustments> = {
  exposure: -0.18,
  contrast: 0.34,
  saturation: -0.48,
  gamma: 2.05,
  shadows: -0.12,
  highlights: -0.05,
};

/** Terrifying fractured sub-reality grade (Dimension 1 — Breach Layer) */
export const BREACH_LAYER_GRADE: Partial<ColorAdjustments> = {
  exposure: -1.12,
  contrast: 0.58,
  saturation: -0.32,
  gamma: 1.48,
  shadows: -0.32,
  highlights: 0.24,
  blackPoint: 0.04,
};
