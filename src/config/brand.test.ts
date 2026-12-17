// Keeps the brand honest: the five official colours must be identical in src/config/brand.ts and src/styles/tokens.css,
// the logo files must exist, and the text/background pairs the interface relies on must keep readable contrast (WCAG AA).
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND } from './brand'

const root = resolve(__dirname, '../..')
const tokens = readFileSync(resolve(root, 'src/styles/tokens.css'), 'utf8')
const tokenHex = (name: string) => new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(tokens)?.[1]?.toUpperCase()

type RGB = [number, number, number]
const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB
const mix = (a: RGB, pct: number, b: RGB): RGB => a.map((v, i) => Math.round(v * (pct / 100) + b[i] * (1 - pct / 100))) as RGB // like color-mix(in srgb, a pct%, b)
const lum = ([r, g, b]: RGB) => { const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
const contrast = (a: RGB, b: RGB) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

const C = BRAND.colors
const plum = rgb(C.plum), cream = rgb(C.cream), terracotta = rgb(C.terracotta), marigold = rgb(C.marigold), tulsi = rgb(C.tulsi), white: RGB = [255, 255, 255], black: RGB = [0, 0, 0]

describe('brand kit', () => {
  it('uses the exact official colours in both brand.ts and tokens.css', () => {
    expect(C).toEqual({ marigold: '#F2A93B', terracotta: '#C4532D', plum: '#3A1230', cream: '#FFF6EA', tulsi: '#2F6B4F' })
    for (const [name, hex] of Object.entries(C)) expect(tokenHex(name), `--${name} in tokens.css`).toBe(hex.toUpperCase())
  })
  it('the notification status-bar icon is referenced by the service worker', () => {
    expect(readFileSync(resolve(root, 'public/sw.js'), 'utf8')).toContain('/brand/yavira-notification-badge.png')
  })
  it('ships every logo file the interface references', () => {
    for (const path of [...Object.values(BRAND.logo), '/brand/favicon-32.png', '/brand/yavira-notification-badge.png']) expect(existsSync(resolve(root, 'public', path.slice(1))), path).toBe(true)
  })
  it('uses the brand typefaces', () => {
    expect(tokens).toContain("'Lexend'")
    expect(tokens).toContain("'Hind'")
    expect(readFileSync(resolve(root, 'index.html'), 'utf8')).toMatch(/family=Lexend[^"]*family=Hind/)
  })
})

describe('text contrast (WCAG AA, 4.5:1 for body text)', () => {
  const muted = mix(plum, 66, white)
  const terracottaText = mix(terracotta, 86, plum)
  const pairs: [string, RGB, RGB][] = [
    ['body text on white', plum, white],
    ['body text on cream page', plum, cream],
    ['secondary text on white', mix(plum, 82, white), white],
    ['muted text on white', muted, white],
    ['muted text on cream page', muted, cream],
    ['white on primary button (terracotta)', white, terracotta],
    ['link/eyebrow text on white', terracottaText, white],
    ['link/eyebrow text on cream page', terracottaText, cream],
    ['cream on plum (sidebar text)', mix(cream, 80, plum), plum],
    ['muted cream on plum (sidebar group labels)', mix(cream, 52, plum), plum],
    ['marigold on plum (active nav, hero kicker)', marigold, plum],
    ['success text on its tint', tulsi, mix(tulsi, 11, white)],
    ['warning text on its tint', mix(marigold, 35, plum), mix(marigold, 22, white)],
    ['danger text on its tint', rgb('#B42318'), mix(rgb('#B42318'), 9, white)],
    ['white on danger button', white, mix(rgb('#B42318'), 100, black)],
  ]
  for (const [name, fg, bg] of pairs) it(name, () => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5))
})
