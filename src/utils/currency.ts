// Indian Rupee display formatting only -- never use this output for calculations.
// All arithmetic must go through src/engine/financialEngine.ts.

const formatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const wholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

/** "₹1,08,20,000" -- no ".00" when the amount is a whole number of rupees, paise kept when present. For
 *  summary figures where trailing zeros are noise; use formatINR where exact paise columns must line up. */
export function formatINRWhole(value: string | number): string {
  const numeric = typeof value === 'string' ? Number(value) : value
  return wholeFormatter.format(numeric)
}

export function formatINR(value: string | number): string {
  const numeric = typeof value === 'string' ? Number(value) : value
  return formatter.format(numeric)
}

/**
 * Live "as you type" Indian digit grouping (3 digits, then groups of 2) for a raw numeric
 * string, e.g. "1000000" -> "10,00,000", "125500.5" -> "1,25,500.5". Used by MoneyField so the
 * grouping updates while the user is still typing, not just on blur.
 */
export function formatIndianGrouping(raw: string): string {
  const [integerPart, decimalPart] = raw.split('.')
  const negative = integerPart.startsWith('-')
  const digits = integerPart.replace(/-/g, '')
  let grouped = digits
  if (digits.length > 3) {
    const last3 = digits.slice(-3)
    const rest = digits.slice(0, -3)
    grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3
  }
  const sign = negative ? '-' : ''
  return decimalPart !== undefined ? `${sign}${grouped}.${decimalPart}` : `${sign}${grouped}`
}

/**
 * Short rupee label for space-constrained spots like a calendar date cell: "₹950", "₹45K",
 * "₹1.9L", "₹2.5Cr" (Indian lakh/crore units, one decimal at most, trailing ".0" dropped).
 * Display-only -- never use for arithmetic or anywhere the exact figure matters.
 */
export function formatCompactINR(value: string | number): string {
  const numeric = typeof value === 'string' ? Number(value) : value
  const abs = Math.abs(numeric)
  const trim = (n: number) => String(Math.round(n * 10) / 10).replace(/\.0$/, '')
  const sign = numeric < 0 ? '-' : ''
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)}Cr`
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)}L`
  if (abs >= 1e3) return `${sign}₹${trim(abs / 1e3)}K`
  return `${sign}₹${trim(abs)}`
}

/**
 * Dashboard-sized rupee label: "₹4.12 Cr", "₹22.75 L", "₹85,000". Indian crore/lakh units with up to four decimals (trailing zeros
 * dropped, so ₹5,61,75,000 reads "₹5.6175 Cr"); below one lakh the whole-rupee amount is kept. Display-only -- the exact figure belongs in a tooltip next to it
 * (formatINR), and nothing here may feed arithmetic.
 */
export function formatShortINR(value: string | number): string {
  const numeric = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(numeric)) return '₹0'
  const abs = Math.abs(numeric)
  const sign = numeric < 0 ? '-' : ''
  const trim = (n: number) => n.toFixed(4).replace(/\.?0+$/, '')
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)} Cr`
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)} L`
  return `${sign}${formatINRWhole(abs)}`
}
