import type { ColorAdjustments } from '@useblurry/sdk';

export interface EscapeSector {
  index: 0 | 1 | 2;
  id: string;
  code: string;
  name: string;
  location: string;
  placeId: string;
  modelId: string;
  /** Signature portal hue (0..1) and CSS accent when portals lead to this map */
  portalHue: number;
  accentHex: string;
  /** Distinct visual atmosphere so each map feels immediately recognizable */
  grade: Partial<ColorAdjustments>;
  /** Optional known local street center override before alignment to (0, 2, 0) */
  calibratedCenter?: [number, number, number];
}

export const ESCAPE_SECTORS: readonly EscapeSector[] = [
  {
    index: 0,
    id: 'seven-dials',
    code: 'MAP 01',
    name: 'SEVEN DIALS',
    location: 'WEST END JUNCTION',
    placeId: 'h8oatg1xurke9ifl6yik99io',
    modelId: 'b7r11yeeky4vg5fb3yzrbev2',
    portalHue: 0.11, // Warm Amber-Gold portal rim
    accentHex: '#ffab00',
    calibratedCenter: [2.0, 2.0, 0.2],
    grade: {
      exposure: -0.22,
      contrast: 0.34,
      saturation: -0.45,
      gamma: 2.02,
      shadows: -0.12,
      highlights: -0.04,
    },
  },
  {
    index: 1,
    id: 'brick-lane',
    code: 'MAP 02',
    name: 'BRICK LANE',
    location: 'EAST CORRIDOR',
    placeId: 'b0c2fupbuh7b1q3m0vh1zyoh',
    modelId: 'ahuqxzt6r0o9jezizo9lrn4x',
    portalHue: 0.5, // Electric Cyan-Teal portal rim
    accentHex: '#00f5d4',
    grade: {
      exposure: -0.32,
      contrast: 0.42,
      saturation: -0.2,
      gamma: 1.88,
      shadows: -0.18,
      highlights: 0.08,
    },
  },
  {
    index: 2,
    id: 'shoreditch',
    code: 'MAP 03',
    name: 'SHOREDITCH',
    location: 'NORTH ARTERIAL',
    placeId: 'szeyfu2x6yup4ym5p12rs35p',
    modelId: 'e4ef0n32ajqwuail1ljty7m4',
    portalHue: 0.94, // Crimson-Magenta portal rim
    accentHex: '#ff2a6d',
    grade: {
      exposure: -0.45,
      contrast: 0.48,
      saturation: -0.28,
      gamma: 1.75,
      shadows: -0.24,
      highlights: 0.14,
    },
  },
] as const;
