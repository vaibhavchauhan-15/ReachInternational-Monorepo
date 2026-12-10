/**
 * ServiceCentric Design Tokens — Colors
 * Canonical platform-neutral color system supporting Light and Dark modes.
 */

export interface ColorTokens {
  ink: string;
  canvas: string;
  canvasElevated: string;
  body: string;
  mute: string;
  faint: string;
  hairline: string;
  hairlineSoft: string;
  primary: string;
  onPrimary: string;
  link: string;
  linkDeep: string;
  linkSoft: string;
  violet: string;
  violetSoft: string;
  cyan: string;
  cyanSoft: string;
  pink: string;
  magenta: string;
  error: string;
  errorDeep: string;
  errorSoft: string;
  warning: string;
  warningSoft: string;
  warningDeep: string;
  success: string;
  successDeep: string;
  successSoft: string;
  info: string;
  infoSoft: string;
  pending: string;
  pendingSoft: string;
  overdue: string;
  overdueSoft: string;
  ripple: string;
  /** Notification priority strip. ≥ 3:1 against the card surface in both themes. */
  priorityCritical: string;
  priorityHigh: string;
  priorityNormal: string;
  priorityLow: string;
}

export const colorsLight: ColorTokens = {
  // Foundation (Ink & Canvas)
  ink: '#171717',
  canvas: '#fafafa',
  canvasElevated: '#ffffff',

  // Hierarchy / Text Ladder
  body: '#4d4d4d',
  mute: '#666666',
  faint: '#a1a1a1',

  // Borders & Dividers
  hairline: '#ebebeb',
  hairlineSoft: '#f2f2f2',

  // Primary & Action
  primary: '#0284c7',
  onPrimary: '#ffffff',
  link: '#0070f3',
  linkDeep: '#0761d1',
  linkSoft: '#d3e5ff',

  // Chromatic Accents
  violet: '#7928ca',
  violetSoft: '#d8ccf1',
  cyan: '#0891b2',
  cyanSoft: '#ecfeff',
  pink: '#ff0080',
  magenta: '#eb367f',

  // Semantic Status Colors
  error: '#ee0000',
  errorDeep: '#c50000',
  errorSoft: '#fef2f2',
  warning: '#f5a623',
  warningSoft: '#ffefcf',
  warningDeep: '#ab570a',
  success: '#10b981',
  successDeep: '#059669',
  successSoft: '#ecfdf5',
  info: '#3b82f6',
  infoSoft: '#eff6ff',
  pending: '#f59e0b',
  pendingSoft: '#fffbeb',
  overdue: '#e11d48',
  overdueSoft: '#fff1f2',
  ripple: 'rgba(0, 0, 0, 0.08)',

  // Notification priority strips (Rose/Amber/Sky/Slate — all ≥ 3:1 on #ffffff)
  priorityCritical: '#e11d48',
  priorityHigh: '#d97706',
  priorityNormal: '#0284c7',
  priorityLow: '#64748b',
};

export const colorsDark: ColorTokens = {
  // Foundation (Ink & Canvas)
  ink: '#fafafa',
  canvas: '#0a0a0a',
  canvasElevated: '#171717',

  // Hierarchy / Text Ladder
  body: '#a3a3a3',
  mute: '#949494',
  faint: '#525252',

  // Borders & Dividers
  hairline: '#262626',
  hairlineSoft: '#1a1a1a',

  // Primary & Action
  primary: '#0ea5e9',
  onPrimary: '#ffffff',
  link: '#3b82f6',
  linkDeep: '#2563eb',
  linkSoft: '#1e3a8a',

  // Chromatic Accents
  violet: '#a78bfa',
  violetSoft: '#4c1d95',
  cyan: '#22d3ee',
  cyanSoft: '#164e63',
  pink: '#f472b6',
  magenta: '#ec4899',

  // Semantic Status Colors
  error: '#f87171',
  errorDeep: '#dc2626',
  errorSoft: '#450a0a',
  warning: '#fbbf24',
  warningSoft: '#78350f',
  warningDeep: '#f59e0b',
  success: '#34d399',
  successDeep: '#10b981',
  successSoft: '#064e3b',
  info: '#60a5fa',
  infoSoft: '#1e3a8a',
  pending: '#fbbf24',
  pendingSoft: '#78350f',
  overdue: '#fb7185',
  overdueSoft: '#4c0519',
  ripple: 'rgba(255, 255, 255, 0.12)',

  // Notification priority strips (Rose/Amber/Sky/Slate — all ≥ 3:1 on #171717)
  priorityCritical: '#fb7185',
  priorityHigh: '#fbbf24',
  priorityNormal: '#38bdf8',
  priorityLow: '#94a3b8',
};
