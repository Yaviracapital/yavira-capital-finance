// Test fixtures only (imported by *.test.ts): builds bank statements as CSV rows with balances that add up, plus a doctored copy.
// Modelled on the cases in docs/FORENSICS.md section 5 (clean statement with 2 NACH bounces; doctored copy with edited balances,
// copied references, an impossible date, a future date and round-tripping).

export interface Row { date: string; narration: string; ref: string; debit: number; credit: number; balance?: number }

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
export const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const doy = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(+iso.slice(0, 4), 0, 1)) / 864e5) + 1
/** A NEFT UTR that encodes `iso` (bank code + N + last year digit + day of year + serial). */
export const neftUtr = (iso: string, serial: number) => `HDFCN${iso.slice(3, 4)}${pad(doy(iso), 3)}${pad(serial, 7)}`

/** About six months (Apr-Sep 2026) of an ordinary salaried account. Amounts in rupees. */
export function cleanRows(opts: { bounces?: boolean; roundTrips?: number } = {}): Row[] {
  const rows: Row[] = []
  let serial = 1
  for (let m = 4; m <= 9; m++) {
    const mm = pad(m)
    const salary = `2026-${mm}-01`
    rows.push({ date: salary, narration: `NEFT CR ${neftUtr(salary, serial)} ACME TOOLS SALARY APR`, ref: `REF${pad(serial++, 7)}`, debit: 0, credit: 52000 })
    rows.push({ date: `2026-${mm}-03`, narration: 'UPI/PAY/KUMAR GROCERY STORE', ref: `REF${pad(serial++, 7)}`, debit: 3200, credit: 0 })
    const emiRef = `REF${pad(serial++, 7)}`
    rows.push({ date: `2026-${mm}-05`, narration: 'NACH DR HDFC LOAN EMI 4471', ref: emiRef, debit: 8400, credit: 0 })
    if (opts.bounces && (m === 6 || m === 8)) {
      rows.push({ date: `2026-${mm}-06`, narration: 'NACH RETURN HDFC LOAN EMI INSUFFICIENT FUNDS', ref: emiRef, debit: 0, credit: 8400 })
      rows.push({ date: `2026-${mm}-06`, narration: 'NACH RETURN CHG INCL GST', ref: `REF${pad(serial++, 7)}`, debit: 590, credit: 0 })
    }
    rows.push({ date: `2026-${mm}-10`, narration: 'UPI/PAY/TNEB ELECTRICITY', ref: `REF${pad(serial++, 7)}`, debit: 1850, credit: 0 })
    rows.push({ date: `2026-${mm}-15`, narration: 'IMPS P2A HOUSE RENT SELVI', ref: `REF${pad(serial++, 7)}`, debit: 12000, credit: 0 })
    rows.push({ date: `2026-${mm}-20`, narration: 'ATM WDL CHENNAI', ref: `REF${pad(serial++, 7)}`, debit: 5000, credit: 0 })
    rows.push({ date: `2026-${mm}-25`, narration: 'UPI/PAY/MEDPLUS PHARMACY', ref: `REF${pad(serial++, 7)}`, debit: 760, credit: 0 })
  }
  for (let k = 0; k < (opts.roundTrips ?? 0); k++) {
    const d = addDays('2026-04-07', k * 12)
    rows.push({ date: d, narration: 'NEFT CR RAMESH TRADERS', ref: `RT${pad(k, 8)}`, debit: 0, credit: 25000 })
    rows.push({ date: addDays(d, 1), narration: 'NEFT DR RAMESH TRADERS', ref: `RTO${pad(k, 7)}`, debit: 25000, credit: 0 })
  }
  rows.sort((a, b) => a.date.localeCompare(b.date))
  let bal = 20000
  for (const r of rows) { bal += r.credit - r.debit; r.balance = bal }
  return rows
}

export function toCsv(rows: Row[], extra: { date: string; narration: string; ref: string; debit: string; credit: string; balance: string }[] = []): string {
  const head = 'Txn Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt,Closing Balance'
  const body = rows.map((r) => [dmy(r.date), `"${r.narration}"`, r.ref, r.debit ? r.debit.toFixed(2) : '', r.credit ? r.credit.toFixed(2) : '', (r.balance as number).toFixed(2)].join(','))
  const more = extra.map((e) => [e.date, `"${e.narration}"`, e.ref, e.debit, e.credit, e.balance].join(','))
  return ['Statement of account', 'Account holder: RAMESH KUMAR', '', head, ...body, ...more].join('\r\n')
}

/** The doctored copy: 4 edited balances, 4 copied references, an impossible date (31/06), a 2027 date, 14 round trips. */
export function doctoredCsv(): string {
  const rows = cleanRows({ bounces: true, roundTrips: 14 })
  for (const i of [5, 15, 25, 35]) (rows[i] as Row).balance = (rows[i].balance as number) + 7500
  const salaryRefs = rows.filter((r) => /SALARY/.test(r.narration)).map((r) => r.ref)
  const targets = rows.filter((r) => /ELECTRICITY/.test(r.narration)).slice(0, 4)
  targets.forEach((r, k) => { r.ref = salaryRefs[k] })
  const last = rows[rows.length - 1].balance as number
  return toCsv(rows, [
    { date: '31/06/2026', narration: 'UPI/PAY/KUMAR GROCERY STORE', ref: 'REF9999901', debit: '', credit: '', balance: last.toFixed(2) },
    { date: '15/01/2027', narration: 'UPI/PAY/MEDPLUS PHARMACY', ref: 'REF9999902', debit: '100.00', credit: '', balance: (last - 100).toFixed(2) },
  ])
}
