// The ONE place Yavira's identity lives. Nothing else in the code base may hard-code a business
// name, domain, storage key or colour (the IM Enterprises original scattered these over ~30 files).
//
// PLACEHOLDER: owner decision A-1 (name, logo, colours) is still open. Every value marked
// `placeholder` below must be replaced once the owner supplies final assets; because all uses
// read from here, that is a one-file change.

export const BRAND = {
  /** True until the owner supplies the final name/logo/colours (decision A-1). The shell shows a banner while true. */
  placeholder: true,
  /** Business name as printed on receipts, reports and messages. */
  name: 'Yavira Capital',
  /** Full product name used in page titles and message headers. */
  appName: 'Yavira Capital Finance',
  /** Very short form for tight UI (mobile bars, file names). */
  shortName: 'Yavira',
  logoPath: '/logo.svg',
  colors: { primary: '#0f3d5e', accent: '#c8962e' },
  /**
   * Firebase Auth needs an email per user; logins are mapped to `<login>@<this domain>`. The domain
   * is never mailed. Changing it after users exist would orphan every account, so fix it BEFORE go-live.
   */
  loginEmailDomain: 'login.yavira-capital-finance.internal',
  /** Prefix for every localStorage / sessionStorage key this app writes. */
  storagePrefix: 'yavira-finance',
} as const

export type Brand = typeof BRAND
