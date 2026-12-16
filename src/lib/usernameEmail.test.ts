import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { usernameToEmail } from './usernameEmail'
import { BRAND } from '../config/brand'

describe('usernameToEmail', () => {
  it('is case-insensitive, trims and replaces unsafe characters', () => {
    expect(usernameToEmail('  Ravi.K ')).toBe(`ravi.k@${BRAND.loginEmailDomain}`)
    expect(usernameToEmail('A B/C')).toBe(`a_b_c@${BRAND.loginEmailDomain}`)
    expect(usernameToEmail('CaseTest')).toBe(usernameToEmail('casetest'))
  })

  it('the bootstrap script derives the SAME domain from brand.ts (it cannot import TypeScript)', () => {
    const brandSource = readFileSync('src/config/brand.ts', 'utf8')
    const fromSource = /loginEmailDomain:\s*'([^']+)'/.exec(brandSource)?.[1]
    expect(fromSource).toBe(BRAND.loginEmailDomain)
    const script = readFileSync('scripts/bootstrapAdmin.mjs', 'utf8')
    expect(script).toContain('src/config/brand.ts')
    expect(script).toContain('loginEmailDomain')
  })
})
