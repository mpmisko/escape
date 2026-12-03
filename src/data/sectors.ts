import type { ColorAdjustments } from '@useblurry/sdk';

export type MapIndex = number;

export interface EscapeSector {
  index: MapIndex;
  id: string;
  name: string;
  location: string;
  placeId: string;
  modelId: string;
  portalHue: number;
  accentHex: string;
  /**
   * Column-major 4x4 matrix (`place.transformationMatrix * model.transformationMatrix`)
   * shifted so the map's pedestrian street anchor lands right at canonical `(0, 2.0, 0)`.
   */
  worldMatrix: readonly number[];
  grade: Partial<ColorAdjustments>;
}

const MOODY_STREET_GRADE: Partial<ColorAdjustments> = {
  exposure: -0.22,
  contrast: 0.32,
  saturation: -0.35,
  gamma: 1.98,
  shadows: -0.12,
  highlights: -0.02,
};

const RELIC_GRADE: Partial<ColorAdjustments> = {
  exposure: -0.18,
  contrast: 0.36,
  saturation: -0.28,
  gamma: 1.92,
  shadows: -0.15,
  highlights: 0.06,
};

const BRUTALIST_GRADE: Partial<ColorAdjustments> = {
  exposure: -0.28,
  contrast: 0.4,
  saturation: -0.42,
  gamma: 1.88,
  shadows: -0.18,
  highlights: 0.08,
};

export const ESCAPE_SECTORS: readonly EscapeSector[] = [
  {
    index: 0,
    id: 'seven-dials',
    name: 'SEVEN DIALS',
    location: 'COVENT GARDEN · LONDON',
    placeId: 'h8oatg1xurke9ifl6yik99io',
    modelId: 'b7r11yeeky4vg5fb3yzrbev2',
    portalHue: 0.11,
    accentHex: '#ffab00',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -2, 0, -0.2, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 1,
    id: 'lesnes-abbey',
    name: 'LESNES ABBEY',
    location: '12TH-C RUINS · BEXLEY',
    placeId: 'h9lfw757fdqhlmyjlcf359h1',
    modelId: 'syjjvrueh9h8lh50z7sm8lrm',
    portalHue: 0.39,
    accentHex: '#10b981',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 45.63224, 3.36468, 63.82244, 1],
    grade: RELIC_GRADE,
  },
  {
    index: 2,
    id: 'brick-lane',
    name: 'BRICK LANE',
    location: 'EAST END · LONDON',
    placeId: 'b0c2fupbuh7b1q3m0vh1zyoh',
    modelId: 'ahuqxzt6r0o9jezizo9lrn4x',
    portalHue: 0.5,
    accentHex: '#00f5d4',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -7.79425, 2.38537, -125.48584, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 3,
    id: 'coal-drops-yard',
    name: 'COAL DROPS YARD',
    location: 'KINGS CROSS · LONDON',
    placeId: 'sb4eokldyfyb84ldcya6o0hx',
    modelId: 'ywjqdj75waun4uz9fjovxes0',
    portalHue: 0.07,
    accentHex: '#ff7b00',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -3.05177, -0.30625, 7.22635, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 4,
    id: 'shoreditch-streets',
    name: 'SHOREDITCH',
    location: 'ARTERIAL · LONDON',
    placeId: 'szeyfu2x6yup4ym5p12rs35p',
    modelId: 'e4ef0n32ajqwuail1ljty7m4',
    portalHue: 0.94,
    accentHex: '#ff2a6d',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -49.77087, -0.23326, -2.16979, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 5,
    id: 'nova-trznica',
    name: 'NOVÁ TRŽNICA',
    location: 'BRUTALIST HALL · BRATISLAVA',
    placeId: 'ftsc1vxpdye66j5bzkwpy3ii',
    modelId: 'x6qv7r71tpgkix0rhanboyq7',
    portalHue: 0.58,
    accentHex: '#38bdf8',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 16.02289, -1.45721, -36.41488, 1],
    grade: BRUTALIST_GRADE,
  },
  {
    index: 6,
    id: 'namestie-slobody',
    name: 'NÁMESTIE SLOBODY',
    location: 'CIVIC SQUARE · BRATISLAVA',
    placeId: 'ihsnli9p8sodlwpooz7yqsza',
    modelId: 'yhph8sjvrlekpruq1odrnqgb',
    portalHue: 0.78,
    accentHex: '#c084fc',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -1.1725, 0.13247, -16.54017, 1],
    grade: BRUTALIST_GRADE,
  },
  {
    index: 7,
    id: 'spitalfields',
    name: 'SPITALFIELDS',
    location: 'MARKET · LONDON',
    placeId: 'ngzdubw9qcet8h87ysjxltut',
    modelId: 'qtwijvqa3dcph0am953bu5a9',
    portalHue: 0.14,
    accentHex: '#facc15',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -12.23786, -0.58647, 12.57089, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 8,
    id: 'oxford-1',
    name: 'OXFORD ST WEST',
    location: 'WEST END · LONDON',
    placeId: 'e06tv81e6csib9hu3vxocztq',
    modelId: 'f30flnfz3runcn77xidpn8tu',
    portalHue: 0.85,
    accentHex: '#f472b6',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -29.74549, -0.7434, 51.41994, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 9,
    id: 'oxford-2',
    name: 'OXFORD CROSSING',
    location: 'FLAGSHIP · LONDON',
    placeId: 't91a9ptjcjrm9bl9qcayy84i',
    modelId: 'o0085ipsw6qgi002b2yjeb1q',
    portalHue: 0.62,
    accentHex: '#60a5fa',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -99.28535, -0.13014, -22.58439, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 10,
    id: 'bermondsey-1',
    name: 'BERMONDSEY N.',
    location: 'SOUTHWARK · LONDON',
    placeId: 'ontzyu2s22qvbb3h01lcc3s3',
    modelId: 'g2xq40nhlioyj596n44gbudv',
    portalHue: 0.03,
    accentHex: '#fb7185',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 154.3655, 0.38621, -24.41183, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 11,
    id: 'bermondsey-2',
    name: 'BERMONDSEY S.',
    location: 'COBBLES · SOUTHWARK',
    placeId: 'rivon08ijebk5r4psl7x4j99',
    modelId: 'whewajntk257q3ixugp85orq',
    portalHue: 0.46,
    accentHex: '#2dd4bf',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 76.10024, -0.12586, 2.45816, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 12,
    id: 'ardingly-reservoir',
    name: 'ARDINGLY BASIN',
    location: 'RESERVOIR · SUSSEX',
    placeId: 'gz2a09y6j9qynnspdjjh96er',
    modelId: 'kz7b5ccl8fvplj2h1w90e4ly',
    portalHue: 0.54,
    accentHex: '#22d3ee',
    worldMatrix: [
      0.9394, 0.00755, 0.34274, 0,
      -0.34262, -0.01421, 0.93937, 0,
      0.01196, -0.99987, -0.01076, 0,
      4.84697, -1.66254, 1.55743, 1,
    ],
    grade: RELIC_GRADE,
  },
  {
    index: 13,
    id: 'shoreditch-1',
    name: 'SHOREDITCH E.',
    location: 'CORNER · LONDON',
    placeId: 'ffagxwy1gocgppvlcywa8bvv',
    modelId: 'm2beh5ukk2q7u18o5dxipja3',
    portalHue: 0.28,
    accentHex: '#a3e635',
    worldMatrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -54.08178, 0.59431, -30.64022, 1],
    grade: MOODY_STREET_GRADE,
  },
  {
    index: 14,
    id: 'seven-dials-orbit',
    name: 'SUNDIAL MONUMENT',
    location: 'PILLAR · COVENT GARDEN',
    placeId: 'aqti4ixwhzd0jukpfd2s48wg',
    modelId: 'v7u492o3zrgffaq7kqlrrkql',
    portalHue: 0.12,
    accentHex: '#fbbf24',
    worldMatrix: [
      0.40337, 0.00308, -0.91503, 0,
      -0.91498, 0.01232, -0.4033, 0,
      0.01003, 0.99992, 0.00779, 0,
      3.65864, -0.02309, 0.89483, 1,
    ],
    grade: RELIC_GRADE,
  },
] as const;
