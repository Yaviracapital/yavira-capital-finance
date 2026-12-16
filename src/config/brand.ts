// The ONE place Yavira's identity lives. Nothing else in the code base may hard-code a business
// name, domain, storage key, logo path or colour.
//
// Source of truth: the official Yavira Capital Brand Kit (decision A-1, resolved). Logos are the
// kit's own files, optimised for the web in public/brand/ (same artwork, smaller embedded symbol);
// colours and fonts are the kit's. See docs/BRAND.md for where each asset is used.

export const BRAND = {
  /** Business name as printed on receipts, reports and messages. */
  name: 'Yavira Capital',
  /** Full product name used in page titles and message headers. */
  appName: 'Yavira Capital Finance',
  /** Very short form for tight UI (mobile bars, file names). */
  shortName: 'Yavira',
  logo: {
    /** Full logo ("Yavira CAPITAL") for LIGHT backgrounds: sign-in card, error pages. */
    onLight: '/brand/yavira-capital-logo-on-light.svg',
    /** Full logo for DARK (plum) backgrounds: sidebar, sign-in panel, receipt header. */
    onDark: '/brand/yavira-capital-logo-on-dark.svg',
    /** The symbol alone (transparent PNG): collapsed sidebar, phone top bar, loading screen. */
    symbol: '/brand/yavira-symbol-192.png',
  },
  /** Official palette, copied from the brand kit. The same values live in src/styles/tokens.css; brand.test.ts keeps them in step. */
  colors: {
    marigold: '#F2A93B',
    terracotta: '#C4532D',
    plum: '#3A1230',
    cream: '#FFF6EA',
    tulsi: '#2F6B4F',
  },
  /** Brand typefaces (Google Fonts): Lexend for headings and figures, Hind for body text. */
  fonts: { display: 'Lexend', body: 'Hind' },
  /**
   * Firebase Auth needs an email per user; logins are mapped to `<login>@<this domain>`. The domain
   * is never mailed. Changing it after users exist would orphan every account, so it must never change.
   */
  loginEmailDomain: 'login.yavira-capital-finance.internal',
  /** Prefix for every localStorage / sessionStorage key this app writes. */
  storagePrefix: 'yavira-finance',
} as const

export type Brand = typeof BRAND
