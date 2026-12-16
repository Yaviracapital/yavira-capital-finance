# BRAND.md: Yavira Capital branding

Source of truth: the official **Yavira Capital Brand Kit** supplied by the owner (brand sheet + logo files). Nothing here is invented; where the kit is silent (see "Not in the kit") the choice is marked.

## Colours (exact values from the brand sheet)

| Name | Hex | Kit usage | Used in the app for |
|---|---|---|---|
| Marigold | `#F2A93B` | Symbol, highlights | Active-navigation marker, KPI dots, chart bars, focus glow, dashed "sun" ring |
| Terracotta | `#C4532D` | Primary action, accents | Primary buttons, links, section eyebrows |
| Kumkum Plum | `#3A1230` | Text, dark backgrounds | Sidebar, hero, sign-in panel, receipt header, all text |
| Chai Cream | `#FFF6EA` | Light backgrounds | Page background, table headers, soft highlights |
| Tulsi Green | `#2F6B4F` | Support, trust cues | Success states, "collected" figures, closed loans |

Everything else (borders, hover tints, muted text, status tints) is a tint or shade of these five, computed with `color-mix()` in `src/styles/tokens.css`. Terracotta is used as text only in a slightly deepened form (`--terracotta-text`) so links keep 4.5:1 contrast on white and on cream.

## Typography

Lexend (600-700) for headings, figures and the wordmark; Hind (400-600) for body text and Hindi. Both are loaded from Google Fonts in `index.html`.

## Logos (`public/brand/`)

Web copies of the kit's own files. The artwork is unchanged; only the embedded 1024 px symbol image inside each SVG was downsampled to 384 px (about 340 KB per file instead of 2 MB) and the fixed pixel size was dropped so CSS controls the size. The `viewBox` (aspect ratio) is the original.

| File | Use |
|---|---|
| `yavira-capital-logo-on-dark.svg` | Dark (plum) backgrounds: sidebar, mobile drawer, sign-in panel, receipt header |
| `yavira-capital-logo-on-light.svg` | Light backgrounds: sign-in card on phones, "not configured" page |
| `yavira-symbol-192.png` | Collapsed sidebar rail, phone top bar, loading screen, apple-touch icon, 192 px favicon |
| `favicon-32.png` | 32 px browser-tab icon (resized from the kit's 512 px symbol) |

The kit also contains the plain "Yavira" wordmark (without CAPITAL), 512/1024/2048 px symbols and profile pictures; they are not used in the app, so they are not shipped. Keep the original ZIP for marketing material. The brand sheet also shows mono (white / plum) logos and an app-icon SVG, but those files were not in the ZIP, so they are not used.

## Not in the kit (functional choices)

* Danger red `#B42318`: the kit has no red, and Terracotta must stay distinguishable from "danger".
* Warning uses a Marigold-on-Plum mix; information uses Plum tints.

## Where it lives in code

* `src/config/brand.ts`: names, logo paths, the five colours (for non-CSS uses).
* `src/styles/tokens.css`: the same five colours plus every derived token. `src/config/brand.test.ts` fails if the two disagree, if a logo file is missing, or if a text/background pair drops below WCAG AA contrast.
