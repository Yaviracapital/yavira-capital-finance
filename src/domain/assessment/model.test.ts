import { describe, expect, it } from 'vitest'
import { parseCsv, statementFromRows, forensicTx, type DocumentReport } from '../forensics/engine'
import { cleanRows, doctoredCsv, toCsv } from '../forensics/testStatements'
import { analyseStatement } from './statementAnalysis'
import { emptyAssessment, emptyScores, finalProblems, highestRisk, normaliseAssessment, scoreSummary, AssessmentInputError } from './model'
import { forensicStatus, suggestedObservations, suggestedRisks, toStoredDocument, toStoredStatement } from './snapshot'

const base = () => ({ ...emptyAssessment('2026-12-20'), applicantName: 'Infix Global Healthcare LLP' })

describe('scoreSummary', () => {
  it('gives a real total only when all six headings are scored', () => {
    const s = emptyScores()
    s.kyc.points = 12; s.stability.points = 10; s.banking.points = 15; s.income.points = 14; s.debt.points = 10; s.repayment.points = 11
    expect(scoreSummary(s)).toMatchObject({ scorable: true, points: 72, supportedMax: 100, scoredCount: 6 })
  })
  it('reports "x supported out of y" and keeps indicative points apart when headings are not scorable', () => {
    const s = emptyScores()
    s.banking.points = 3; s.debt.points = 1
    s.kyc.indicative = 3; s.stability.indicative = 7
    expect(scoreSummary(s)).toEqual({ scorable: false, points: 4, supportedMax: 35, scoredCount: 2, indicative: 10, indicativeMax: 30 })
  })
})

describe('normaliseAssessment', () => {
  it('accepts an empty draft and tidies it', () => {
    const a = normaliseAssessment({ ...base(), positives: ['  regular receipts  ', ''], loanAmount: '2500000' })
    expect(a.positives).toEqual(['regular receipts'])
    expect(a.loanAmount).toBe('2500000.00')
    expect(a.profile).toHaveLength(10)
    expect(a.status).toBe('draft')
  })
  it('refuses bad input with a readable message', () => {
    const bad: [Record<string, unknown>, RegExp][] = [
      [{ applicantName: '' }, /applicant name/i],
      [{ reportDate: '20/12/2026' }, /report date/i],
      [{ loanAmount: '12,00,000' }, /loan amount/i],
      [{ loanAmount: '0' }, /more than zero/i],
      [{ recommendation: 'approve' }, /recommendation/i],
      [{ scores: { banking: { points: 21, basis: '' } } }, /banking behaviour points/i],
      [{ risks: [{ factor: 'x', level: 'CRITICAL' }] }, /risk level/i],
      [{ positives: Array.from({ length: 31 }, () => 'x') }, /too many/i],
      [{ summary: 'x'.repeat(3001) }, /too long/i],
    ]
    for (const [patch, msg] of bad) expect(() => normaliseAssessment({ ...base(), ...patch }), JSON.stringify(patch).slice(0, 60)).toThrow(msg)
    expect(() => normaliseAssessment('nope')).toThrow(AssessmentInputError)
  })
  it('drops indicative points on a heading that is scored', () => {
    const a = normaliseAssessment({ ...base(), scores: { kyc: { points: 10, indicative: 3, basis: 'PAN and Aadhaar verified' } } })
    expect(a.scores.kyc).toEqual({ points: 10, indicative: null, basis: 'PAN and Aadhaar verified' })
  })
  it('a final report needs a recommendation and a summary', () => {
    expect(finalProblems(normaliseAssessment(base()))).toHaveLength(2)
    expect(finalProblems(normaliseAssessment({ ...base(), recommendation: 'not_recommended', summary: 'Over-leveraged.' }))).toEqual([])
  })
})

describe('snapshot of checked files', () => {
  const tx = statementFromRows(parseCsv(doctoredCsv())).tx
  const report: DocumentReport = { filename: 'hdfc.csv', kind: 'bank_statement', verdict: 'Signs of alteration', findings: forensicTx(tx, [], Date.parse('2026-12-20')).findings }
  const statement = toStoredStatement(analyseStatement('hdfc.csv', tx)!)
  const doc = toStoredDocument(report)

  it('is saved as money strings and passes the same validation as the form', () => {
    expect(statement.totals.credits).toMatch(/^\d+\.\d{2}$/)
    const a = normaliseAssessment({ ...base(), statements: [statement], documents: [doc] })
    expect(a.statements[0]).toEqual(statement)
    expect(a.documents[0].findings.length).toBeGreaterThan(0)
  })
  it('headlines the forensic status and suggests risks and observations', () => {
    expect(forensicStatus([doc]).label).toBe('CRITICAL')
    expect(forensicStatus([]).label).toBe('NOT CHECKED')
    const risks = suggestedRisks([doc])
    expect(risks.some((r) => r.level === 'HIGH' && /Running balance/.test(r.factor))).toBe(true)
    expect(highestRisk(risks)).toBe('HIGH')
    const clean = toStoredStatement(analyseStatement('sbi.csv', statementFromRows(parseCsv(toCsv(cleanRows()))).tx)!)
    const obs = suggestedObservations([clean])
    expect(obs.positives.some((p) => /No cheque or EMI returns/.test(p))).toBe(true)
    expect(obs.negatives.some((n) => /High concentration/.test(n))).toBe(true)
  })
})
