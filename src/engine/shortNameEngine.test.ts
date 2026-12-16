import { describe, expect, it } from 'vitest'
import { suggestShortName } from './shortNameEngine'

describe('suggestShortName', () => {
  it('maps the production customers to the labels the business uses', () => {
    const cases: [string, string][] = [
      ['STUDIO 11 - VASA BEAUTY CARE', 'Studio 11'],
      ['SREE AMMAN ENGINEERING', 'SreeAmman'],
      ['SAM STEVE AGENCY', 'Sam Steve'],
      ['INFIX GLOBAL HEALTHCARE LLP', 'Infix'],
      ['SANA PROPERTIES', 'Sana'],
      ['JOY MANPOWER SERVICE', 'Joy'],
      ['FRESH DAIRY PRODUCTS INDIA LTD', 'Fresh dairy'],
      ['ELOHIM TRANSPORT', 'Elohim'],
      ['Dharsha Traders', 'Dharsha'],
    ]
    for (const [full, label] of cases) expect(suggestShortName(full)).toBe(label)
  })

  it('does not mix up similar names and suggests nothing when no label fits', () => {
    expect(suggestShortName('SAM STEVE AGENCY')).not.toBe('Sana')
    expect(suggestShortName('SANA PROPERTIES')).not.toBe('Sam Steve')
    expect(suggestShortName('NO COMMISSION CO')).toBeNull()
    expect(suggestShortName('')).toBeNull()
  })
})
