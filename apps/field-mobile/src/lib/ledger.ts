import { bandFor } from '@audit5s/domain';

/**
 * The Ledger tokens for the phone: `docs/design/ledger-tokens.css`, the same roles in
 * camelCase. `ledger.test.ts` fails if the light bands drift from `RATING_BANDS` or a dark
 * pair loses contrast. Read through `useTheme()`, never imported by a screen.
 */
export const ledger = {
  light: {
    canvas: '#CDF3FB',
    ground: '#ECFBFE',
    surface: '#FFFFFF',
    chip: '#DDF5FB',
    ink: '#0A3444',
    onInk: '#ECFBFE',
    ink2: '#1F4A5A',
    muted: '#3B6878',
    rule: '#B9E4EF',
    ruleSoft: '#D6F0F7',
    primary: '#FF6704',
    primaryHover: '#E85A00',
    onPrimary: '#2B0F00',
    primaryInk: '#882627',
    primaryInkHover: '#5E1A1B',
    secondary: '#F2D49B',
    onSecondary: '#3A2A08',
    secondarySoft: '#FBEFD6',
    onSecondarySoft: '#3A2A08',
    focus: '#0D6483',
    scrim: 'rgba(10,52,68,0.45)',
    rail: '#9EE6F6',
    onRail: '#0A3444',
    railMuted: '#1F4A5A',
    railHover: '#CDF3FB',
    railRule: '#62D3EE',
    railActive: '#0D6483',
    onRailActive: '#ECFBFE',
    outstanding: '#1B7F4B',
    outstandingTint: '#E2F4E9',
    onTrack: '#2A7097',
    onTrackTint: '#E2EEF7',
    improving: '#BE7D0F',
    improvingTint: '#FDF3DB',
    needsSupport: '#B3261E',
    needsSupportTint: '#FCE7E5',
  },
  dark: {
    canvas: '#051E29',
    ground: '#072836',
    surface: '#0B3546',
    chip: '#104559',
    ink: '#EAF8FC',
    onInk: '#072836',
    ink2: '#CFE9F1',
    muted: '#A6D2E0',
    rule: '#1D5D74',
    ruleSoft: '#134A5E',
    primary: '#FF6704',
    primaryHover: '#FF8A3D',
    onPrimary: '#2B0F00',
    primaryInk: '#FF9A5C',
    primaryInkHover: '#FFB98A',
    secondary: '#F2D49B',
    onSecondary: '#3A2A08',
    secondarySoft: '#3A3020',
    onSecondarySoft: '#F2D49B',
    focus: '#62D3EE',
    scrim: 'rgba(0,0,0,0.6)',
    rail: '#0F506A',
    onRail: '#E2F6FB',
    railMuted: '#A6D2E0',
    railHover: '#0D6483',
    railRule: '#1D5D74',
    railActive: '#62D3EE',
    onRailActive: '#04293A',
    outstanding: '#5BCB8F',
    outstandingTint: '#173326',
    onTrack: '#6AB0DA',
    onTrackTint: '#152B3A',
    improving: '#E7B04A',
    improvingTint: '#3A2D12',
    needsSupport: '#F07A70',
    needsSupportTint: '#3D1A17',
  },
} as const;

/** Manrope only (LEDGER.md rule 5), loaded in `app/_layout.tsx`. */
/**
 * The marks a person draws on a Kaizen photo, not interface colour, so they are the same in
 * both themes and printed into the picture: a see-through highlighter and a solid red line.
 */
export const ledgerMarkup = {
  yellow: { hex: '#FFD400', alpha: 0.5 },
  red: { hex: '#E0241B', alpha: 1 },
} as const;

export const ledgerFonts = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extraBold: 'Manrope_800ExtraBold',
} as const;

/** `--radius-*`. */
export const ledgerRadius = { cardLg: 22, card: 18, panel: 14, control: 10, chip: 6, pill: 999 } as const;

/** `--dur-micro`, `--dur-short`. */
export const ledgerDuration = { micro: 120, short: 220 } as const;

export type Palette = (typeof ledger)[keyof typeof ledger];

/** A score's band, from `packages/domain` (R-6b, 90 / 75 / 60). `none` is N/A, never a zero. */
export type Band = 'outstanding' | 'on-track' | 'improving' | 'needs-support' | 'none';

/**
 * A status that is not a score (approved, sent back, failed …), drawn in a band's colour.
 * `late` is past due: maroon and the words, never red, because red is a score (LEDGER.md rule 4).
 */
export type Tone = 'ok' | 'warn' | 'crit' | 'late' | 'none';

const TONE_BAND: Record<Exclude<Tone, 'late'>, Band> = {
  ok: 'outstanding',
  warn: 'improving',
  crit: 'needs-support',
  none: 'none',
};

export function bandOf(percentage: number | null): Band {
  const band = bandFor(percentage);
  return band ? (band.token.slice('band-'.length) as Band) : 'none';
}

const KEY = {
  outstanding: ['outstanding', 'outstandingTint'],
  'on-track': ['onTrack', 'onTrackTint'],
  improving: ['improving', 'improvingTint'],
  'needs-support': ['needsSupport', 'needsSupportTint'],
} as const;

function band(of: Exclude<Band | Tone, 'late'>): Band {
  return of in TONE_BAND ? TONE_BAND[of as Exclude<Tone, 'late'>] : (of as Band);
}

/** The solid colour of a band: its bars, rails and figures. */
export function bandFill(of: Band | Tone, palette: Palette): string {
  if (of === 'late') return palette.primaryInk;
  const b = band(of);
  return b === 'none' ? palette.ruleSoft : palette[KEY[b][0]];
}

/** The text colour of a figure or chip in that band. */
export function bandInk(of: Band | Tone, palette: Palette): string {
  if (of === 'late') return palette.primaryInk;
  const b = band(of);
  return b === 'none' ? palette.muted : palette[KEY[b][0]];
}

/** The chip ground of a band. On a maroon card use `ledger.light`'s tint (LEDGER.md rule 3). */
export function bandTint(of: Band | Tone, palette: Palette): string {
  if (of === 'late') return palette.secondarySoft;
  const b = band(of);
  return b === 'none' ? palette.chip : palette[KEY[b][1]];
}
