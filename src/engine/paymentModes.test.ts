import { describe, expect, it } from 'vitest'
import { COLLECTION_PAYMENT_MODES, COLLECTION_PAYMENT_MODE_OPTIONS, PAYMENT_MODE_LABEL, paymentModeLabel } from './paymentModes'

describe('payment modes', () => {
  it('offers Cheque and RTGS alongside the existing modes, in one fixed order', () => {
    expect(COLLECTION_PAYMENT_MODES).toEqual(['cash', 'cheque', 'upi', 'online', 'bank_transfer', 'rtgs', 'other'])
    expect(COLLECTION_PAYMENT_MODE_OPTIONS.map((o) => o.label)).toEqual(['Cash', 'Cheque', 'UPI', 'Online', 'Bank Transfer', 'RTGS', 'Other'])
  })

  it('every selectable mode has a label and is stored under its own distinct value', () => {
    expect(new Set(COLLECTION_PAYMENT_MODES).size).toBe(COLLECTION_PAYMENT_MODES.length)
    for (const m of COLLECTION_PAYMENT_MODES) expect(PAYMENT_MODE_LABEL[m]).toBeTruthy()
  })

  it('labels a stored value for display, and never hides one this build does not know', () => {
    expect(paymentModeLabel('rtgs')).toBe('RTGS')
    expect(paymentModeLabel('cheque')).toBe('Cheque')
    expect(paymentModeLabel('bank_transfer')).toBe('Bank Transfer')
    expect(paymentModeLabel('demand_draft')).toBe('demand_draft')
    expect(paymentModeLabel(null)).toBe('—')
    expect(paymentModeLabel(undefined)).toBe('—')
  })
})
