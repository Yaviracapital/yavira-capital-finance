import type { ReactNode } from 'react'
import { downloadXlsx, printTableAsPdf, type ExportCell, type ExportTable } from '../utils/tableExport'
import { BRAND } from '../config/brand'
import { Icon } from './ui'

export interface ReportColumn<T> {
  header: string
  render: (row: T) => ReactNode
  /** What goes into the Excel/PDF file for this cell. Money is exported as a NUMBER so Excel can sum and sort it. */
  exportValue: (row: T) => ExportCell
  align?: 'right'
}

/** A money string as an Excel number (display/export only -- never used for arithmetic in the app). */
export const moneyCell = (value: string): number => Number(value)

export function ReportTable<T>({ title, columns, rows, rowKey, summary, emptyText = 'Nothing to show for these filters.' }: { title: string; columns: ReportColumn<T>[]; rows: T[]; rowKey: (row: T) => string; summary?: ReactNode; emptyText?: string }) {
  function table(): ExportTable {
    return { title: `${BRAND.shortName} ${title}`, headers: columns.map((c) => c.header), rows: rows.map((r) => columns.map((c) => c.exportValue(r))) }
  }
  return (
    <section>
      <div className="actions no-print report-actions">
        <button type="button" className="secondary" disabled={rows.length === 0} onClick={() => downloadXlsx(table())}><Icon name="download" size={15} />Download Excel</button>
        <button type="button" className="secondary" disabled={rows.length === 0} onClick={() => printTableAsPdf(table())}><Icon name="download" size={15} />Download PDF</button>
      </div>
      {summary && <div className="report-summary">{summary}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr>{columns.map((c) => <th key={c.header} className={c.align === 'right' ? 'num' : undefined}>{c.header}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => <tr key={rowKey(r)}>{columns.map((c) => <td key={c.header} className={c.align === 'right' ? 'num' : undefined}>{c.render(r)}</td>)}</tr>)}
            {rows.length === 0 && <tr className="table-empty"><td colSpan={columns.length}><div className="empty-state"><span className="empty-icon"><Icon name="list" size={24} /></span><h3>{emptyText}</h3></div></td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}
