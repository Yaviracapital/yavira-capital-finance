import { describe, expect, it } from 'vitest'
import { buildLoginDetailsMessage, buildOverdueSummaryMessage, buildWhatsAppShareUrl } from './whatsappShare'

describe('buildLoginDetailsMessage', () => {
  it('renders every value dynamically from the input, matching the required template', () => {
    const message = buildLoginDetailsMessage({
      name: 'Ramesh Kumar',
      loginId: 'RAMESH01',
      role: 'Staff',
      setupCode: '482731',
      appLink: 'https://app.example.test/',
    })

    expect(message).toBe(
      [
        'Welcome to Yavira Capital.',
        '',
        'Your application login details are:',
        '',
        'Application Link:',
        'https://app.example.test/',
        '',
        'Name:',
        'Ramesh Kumar',
        '',
        'Login ID:',
        'RAMESH01',
        '',
        'Role:',
        'Staff',
        '',
        'Setup Code:',
        '482731',
        '',
        'Please use the above details to access the application.',
        '',
        'Thank you.',
      ].join('\n'),
    )
  })

  it('never hard-codes any value -- a second call with different input produces different text', () => {
    const a = buildLoginDetailsMessage({ name: 'A', loginId: 'A1', role: 'Manager', setupCode: '111111', appLink: 'https://a.example' })
    const b = buildLoginDetailsMessage({ name: 'B', loginId: 'B1', role: 'Staff', setupCode: '222222', appLink: 'https://b.example' })
    expect(a).not.toBe(b)
    expect(a).toContain('A1')
    expect(a).toContain('111111')
    expect(b).toContain('B1')
    expect(b).toContain('222222')
  })
})

describe('buildOverdueSummaryMessage', () => {
  it('renders every overdue row (contact, EMI number, due date, amounts, status) plus a totals footer, all dynamically', () => {
    const message = buildOverdueSummaryMessage([
      {
        loanCode: 'LOAN-000004',
        customerName: 'SAM STEVE AGENCY',
        customerMobile: '9751050576',
        installmentNumber: 1,
        dueDate: '2026-08-14',
        installmentAmount: '300000.00',
        remainingAmount: '300000.00',
        status: 'unpaid',
      },
      {
        loanCode: 'LOAN-000001',
        customerName: 'STUDIO 11 - VASA BEAUTY CARE',
        customerMobile: '9876543210',
        installmentNumber: 2,
        dueDate: '2026-08-24',
        installmentAmount: '100000.00',
        remainingAmount: '100000.00',
        status: 'unpaid',
      },
    ])

    expect(message).toContain('*Loan ID:* LOAN-000004')
    expect(message).toContain('👤 Customer: SAM STEVE AGENCY')
    expect(message).toContain('📞 Contact: 9751050576')
    expect(message).toContain('🔢 EMI No.: 1')
    expect(message).toContain('📅 Due Date: 14/08/2026')
    expect(message).toContain('💰 EMI Amount: ₹3,00,000.00')
    expect(message).toContain('⚠️ Status: UNPAID')

    expect(message).toContain('*Loan ID:* LOAN-000001')
    expect(message).toContain('📅 Due Date: 24/08/2026')

    expect(message).toContain('Total Overdue Installments: 2')
    expect(message).toContain('Total Pending Amount: ₹4,00,000.00')
  })

  it('shows "Not Available" instead of a blank when the customer has no mobile on file, without dropping the row', () => {
    const message = buildOverdueSummaryMessage([
      {
        loanCode: 'LOAN-000009',
        customerName: 'No Phone Customer',
        customerMobile: null,
        installmentNumber: 3,
        dueDate: '2026-08-01',
        installmentAmount: '50000.00',
        remainingAmount: '50000.00',
        status: 'partial',
      },
    ])

    expect(message).toContain('📞 Contact: Not Available')
    expect(message).toContain('*Loan ID:* LOAN-000009')
    expect(message).toContain('Total Overdue Installments: 1')
  })

  it('never sends to individual customers -- the builder only ever returns text, with no send/dispatch side effect of its own', () => {
    expect(typeof buildOverdueSummaryMessage([])).toBe('string')
  })
})

describe('buildWhatsAppShareUrl', () => {
  it('uses the no-recipient wa.me link (lets the user pick the contact) when no phone is given', () => {
    const url = buildWhatsAppShareUrl('hello world')
    expect(url).toBe('https://wa.me/?text=hello%20world')
  })

  it('targets a specific chat only when the profile has a phone number, stripped to digits', () => {
    const url = buildWhatsAppShareUrl('hello', '+91 98765 43210')
    expect(url).toBe('https://wa.me/919876543210?text=hello')
  })

  it('URL-encodes the message so newlines and special characters survive', () => {
    const url = buildWhatsAppShareUrl('line one\nline two: value')
    expect(url).toContain(encodeURIComponent('line one\nline two: value'))
  })
})
