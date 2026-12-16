import { describe, expect, it } from 'vitest'
import { formatShortINR } from './currency'

describe('formatShortINR', () => {
  it('uses crore and lakh units with up to four decimals, so nothing meaningful is rounded away', () => {
    expect(formatShortINR('56175000.00')).toBe('₹5.6175 Cr')
    expect(formatShortINR('41250000.00')).toBe('₹4.125 Cr')
    expect(formatShortINR('61500000')).toBe('₹6.15 Cr')
    expect(formatShortINR('100000000')).toBe('₹10 Cr')
    expect(formatShortINR('2275000.00')).toBe('₹22.75 L')
    expect(formatShortINR('2275050')).toBe('₹22.7505 L')
    expect(formatShortINR('850000')).toBe('₹8.5 L')
    expect(formatShortINR('100000')).toBe('₹1 L')
  })

  it('keeps whole rupees below one lakh and handles zero', () => {
    expect(formatShortINR('99999.50')).toBe('₹99,999.5')
    expect(formatShortINR('50000.00')).toBe('₹50,000')
    expect(formatShortINR('0.00')).toBe('₹0')
  })

  it('keeps the sign and tolerates bad input', () => {
    expect(formatShortINR('-28500000.00')).toBe('-₹2.85 Cr')
    expect(formatShortINR('-1500')).toBe('-₹1,500')
    expect(formatShortINR('abc')).toBe('₹0')
  })
})
