import type { ColorAdjustments } from '@useblurry/sdk';

export interface BlurryModelEntry {
  id: string;
  name: string;
  subtitle: string;
  region: string;
  placeId: string;
  modelId: string;
  /** Default camera position when anchored on this world (if known) */
  defaultCamPos?: [number, number, number];
  defaultCamTarget?: [number, number, number];
}

export const BLURRY_DEMO_MODELS: readonly BlurryModelEntry[] = [
  {
    id: 'seven-dials',
    name: 'Seven Dials',
    subtitle: 'Covent Garden Street Junction',
    region: 'LONDON // UK',
    placeId: 'h8oatg1xurke9ifl6yik99io',
    modelId: 'b7r11yeeky4vg5fb3yzrbev2',
    defaultCamPos: [2.0, 2.0, 4.2],
    defaultCamTarget: [2.0, 1.9, 0.2],
  },
  {
    id: 'lesnes-abbey',
    name: 'Lesnes Abbey',
    subtitle: '12th-Century Monastic Ruins',
    region: 'BEXLEY // UK',
    placeId: 'h9lfw757fdqhlmyjlcf359h1',
    modelId: 'syjjvrueh9h8lh50z7sm8lrm',
  },
  {
    id: 'shoreditch-streets',
    name: 'Shoreditch Streets',
    subtitle: 'East End Urban Arterial',
    region: 'LONDON // UK',
    placeId: 'szeyfu2x6yup4ym5p12rs35p',
    modelId: 'e4ef0n32ajqwuail1ljty7m4',
  },
  {
    id: 'brick-lane',
    name: 'Brick Lane',
    subtitle: 'Graffiti & Brick Masonry Corridor',
    region: 'LONDON // UK',
    placeId: 'b0c2fupbuh7b1q3m0vh1zyoh',
    modelId: 'ahuqxzt6r0o9jezizo9lrn4x',
  },
  {
    id: 'coal-drops-yard',
    name: 'Coal Drops Yard',
    subtitle: 'Victorian Viaduct & Kissing Roofs',
    region: 'KINGS CROSS // UK',
    placeId: 'sb4eokldyfyb84ldcya6o0hx',
    modelId: 'ywjqdj75waun4uz9fjovxes0',
  },
  {
    id: 'ardingly-reservoir',
    name: 'Ardingly Reservoir',
    subtitle: 'Hydro Spillway & Woodland Basin',
    region: 'SUSSEX // UK',
    placeId: 'gz2a09y6j9qynnspdjjh96er',
    modelId: 'kz7b5ccl8fvplj2h1w90e4ly',
  },
  {
    id: 'spitalfields',
    name: 'Spitalfields',
    subtitle: 'Historic Market Quarter',
    region: 'LONDON // UK',
    placeId: 'ngzdubw9qcet8h87ysjxltut',
    modelId: 'qtwijvqa3dcph0am953bu5a9',
  },
  {
    id: 'nova-trznica',
    name: 'Nova Trznica',
    subtitle: 'Brutalist Structural Market Hall',
    region: 'BRATISLAVA // SK',
    placeId: 'ftsc1vxpdye66j5bzkwpy3ii',
    modelId: 'x6qv7r71tpgkix0rhanboyq7',
  },
  {
    id: 'namestie-slobody',
    name: 'Namestie Slobody',
    subtitle: 'Monumental Fountain & Civic Square',
    region: 'BRATISLAVA // SK',
    placeId: 'ihsnli9p8sodlwpooz7yqsza',
    modelId: 'yhph8sjvrlekpruq1odrnqgb',
  },
  {
    id: 'bermondsey-1',
    name: 'Bermondsey St I',
    subtitle: 'Warehouse Facades & Cobbles',
    region: 'SOUTHWARK // UK',
    placeId: 'ontzyu2s22qvbb3h01lcc3s3',
    modelId: 'g2xq40nhlioyj596n44gbudv',
  },
  {
    id: 'bermondsey-2',
    name: 'Bermondsey St II',
    subtitle: 'Narrow Brick Thoroughfare',
    region: 'SOUTHWARK // UK',
    placeId: 'rivon08ijebk5r4psl7x4j99',
    modelId: 'whewajntk257q3ixugp85orq',
  },
  {
    id: 'oxford-1',
    name: 'Oxford Street I',
    subtitle: 'West End Commercial Canyon',
    region: 'LONDON // UK',
    placeId: 'e06tv81e6csib9hu3vxocztq',
    modelId: 'f30flnfz3runcn77xidpn8tu',
  },
  {
    id: 'oxford-2',
    name: 'Oxford Street II',
    subtitle: 'Transit & Flagship Crossing',
    region: 'LONDON // UK',
    placeId: 't91a9ptjcjrm9bl9qcayy84i',
    modelId: 'o0085ipsw6qgi002b2yjeb1q',
  },
  {
    id: 'seven-dials-orbit',
    name: 'Seven Dials Sundial',
    subtitle: '360 Sundial Monument Orbit',
    region: 'COVENT GARDEN // UK',
    placeId: 'aqti4ixwhzd0jukpfd2s48wg',
    modelId: 'v7u492o3zrgffaq7kqlrrkql',
  },
  {
    id: 'shoreditch-1',
    name: 'Shoreditch Sector I',
    subtitle: 'Corner Storefront Capture',
    region: 'LONDON // UK',
    placeId: 'ffagxwy1gocgppvlcywa8bvv',
    modelId: 'm2beh5ukk2q7u18o5dxipja3',
  },
] as const;

export type ColorGradeId =
  | 'natural'
  | 'upsideDown'
  | 'noir'
  | 'hyperNeon'
  | 'solarized'
  | 'relicAmber';

export interface ColorGradePreset {
  id: ColorGradeId;
  label: string;
  adjustments: Partial<ColorAdjustments>;
}

export const COLOR_GRADES: Record<ColorGradeId, ColorGradePreset> = {
  natural: {
    id: 'natural',
    label: 'RAW CAPTURE',
    adjustments: {},
  },
  upsideDown: {
    id: 'upsideDown',
    label: 'ABYSSAL VOID',
    adjustments: {
      exposure: -1.1,
      contrast: 0.52,
      saturation: -0.45,
      gamma: 1.5,
      shadows: -0.3,
      highlights: 0.25,
      blackPoint: 0.04,
    },
  },
  noir: {
    id: 'noir',
    label: 'SILVER NOIR',
    adjustments: {
      saturation: -1.0,
      contrast: 0.46,
      blackPoint: 0.05,
      whitePoint: 0.92,
      shadows: -0.18,
      highlights: 0.14,
    },
  },
  hyperNeon: {
    id: 'hyperNeon',
    label: 'HYPER CHROMA',
    adjustments: {
      exposure: 0.22,
      saturation: 0.85,
      vibrancy: 0.65,
      contrast: 0.32,
      gamma: 2.05,
      highlights: 0.18,
    },
  },
  solarized: {
    id: 'solarized',
    label: 'THERMAL BLEACH',
    adjustments: {
      exposure: 0.5,
      contrast: 0.6,
      saturation: 0.45,
      whitePoint: 0.8,
      gamma: 2.55,
      shadows: 0.3,
    },
  },
  relicAmber: {
    id: 'relicAmber',
    label: 'CHRONO AMBER',
    adjustments: {
      exposure: 0.12,
      saturation: -0.35,
      vibrancy: 0.3,
      contrast: 0.25,
      gamma: 2.35,
      shadows: 0.1,
    },
  },
};

export type PortalShapeKind = 'sphere' | 'cube';

export interface SerializedPortal {
  id: string;
  shape: PortalShapeKind;
  position: [number, number, number];
  radius: number;
  /** Hue in [0, 1] for rim & dynamic point light */
  hue: number;
}

export interface MultiversePreset {
  id: string;
  code: string;
  title: string;
  tagline: string;
  worldAId: string;
  worldBId: string;
  gradeA: ColorGradeId;
  gradeB: ColorGradeId;
  portalHue: number;
  defaultShape: PortalShapeKind;
  alignCenters: boolean;
  initialPortals?: Array<{
    offsetFromFocus: [number, number, number];
    radius: number;
    shape?: PortalShapeKind;
    hue?: number;
  }>;
}

export const MULTIVERSE_PRESETS: readonly MultiversePreset[] = [
  {
    id: 'chrono-breach',
    code: 'EXP-01',
    title: 'CHRONO BREACH',
    tagline: 'Modern Covent Garden street torn open into 12th-century abbey ruins',
    worldAId: 'seven-dials',
    worldBId: 'lesnes-abbey',
    gradeA: 'natural',
    gradeB: 'relicAmber',
    portalHue: 0.51, // Electric cyan-teal
    defaultShape: 'sphere',
    alignCenters: true,
    initialPortals: [
      { offsetFromFocus: [0.0, 0.05, 0.9], radius: 1.35, shape: 'sphere', hue: 0.51 },
    ],
  },
  {
    id: 'twin-void',
    code: 'EXP-02',
    title: 'PARALLEL SHADOW',
    tagline: 'Exact 1:1 Seven Dials twin dimension — every brick aligns across the dark rift',
    worldAId: 'seven-dials',
    worldBId: 'seven-dials',
    gradeA: 'natural',
    gradeB: 'upsideDown',
    portalHue: 0.97, // Crimson plasma
    defaultShape: 'sphere',
    alignCenters: false,
    initialPortals: [
      { offsetFromFocus: [-0.35, 0.1, 0.8], radius: 1.5, shape: 'sphere', hue: 0.97 },
      { offsetFromFocus: [1.35, 0.35, -0.4], radius: 0.95, shape: 'sphere', hue: 0.04 },
    ],
  },
  {
    id: 'noir-memory',
    code: 'EXP-03',
    title: 'MEMORY FORENSICS',
    tagline: 'Silver-noir Brick Lane where spherical rifts restore hypercolor street art',
    worldAId: 'brick-lane',
    worldBId: 'brick-lane',
    gradeA: 'noir',
    gradeB: 'hyperNeon',
    portalHue: 0.11, // Molten amber-gold
    defaultShape: 'sphere',
    alignCenters: false,
    initialPortals: [
      { offsetFromFocus: [0.0, 0.0, 0.5], radius: 1.4, shape: 'sphere', hue: 0.11 },
    ],
  },
  {
    id: 'hydro-rift',
    code: 'EXP-04',
    title: 'HYDRO MONOLITH',
    tagline: 'Rotating architectural cube slicing Coal Drops Yard into Ardingly Reservoir',
    worldAId: 'coal-drops-yard',
    worldBId: 'ardingly-reservoir',
    gradeA: 'natural',
    gradeB: 'hyperNeon',
    portalHue: 0.56, // Deep azure
    defaultShape: 'cube',
    alignCenters: true,
    initialPortals: [
      { offsetFromFocus: [0.0, 0.15, 0.6], radius: 1.45, shape: 'cube', hue: 0.56 },
    ],
  },
  {
    id: 'brutalist-gate',
    code: 'EXP-05',
    title: 'TRANSIT WORMHOLE',
    tagline: 'East London Shoreditch cross-linked directly into Bratislava Brutalist Hall',
    worldAId: 'shoreditch-streets',
    worldBId: 'nova-trznica',
    gradeA: 'natural',
    gradeB: 'solarized',
    portalHue: 0.34, // Acid emerald
    defaultShape: 'sphere',
    alignCenters: true,
    initialPortals: [
      { offsetFromFocus: [0.0, 0.0, 0.7], radius: 1.4, shape: 'sphere', hue: 0.34 },
    ],
  },
] as const;

export interface ShareableRiftState {
  a: string;
  b: string;
  ga: ColorGradeId;
  gb: ColorGradeId;
  inv: boolean;
  ac: boolean;
  sh: PortalShapeKind;
  hue: number;
  cam?: [number, number, number];
  tgt?: [number, number, number];
  p: Array<{
    s: PortalShapeKind;
    pos: [number, number, number];
    r: number;
    h: number;
  }>;
}

export function getModelById(id: string): BlurryModelEntry {
  return BLURRY_DEMO_MODELS.find((m) => m.id === id) ?? BLURRY_DEMO_MODELS[0];
}

export function encodeRiftStateToHash(state: ShareableRiftState): string {
  const json = JSON.stringify(state);
  const encoded = btoa(encodeURIComponent(json))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `#rift=${encoded}`;
}

export function decodeRiftStateFromHash(hash: string): ShareableRiftState | null {
  try {
    const match = hash.match(/[#&]rift=([A-Za-z0-9_-]+)/);
    if (!match) return null;
    let b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const json = decodeURIComponent(atob(b64));
    const parsed = JSON.parse(json) as ShareableRiftState;
    if (!parsed || typeof parsed.a !== 'string' || typeof parsed.b !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
