export interface Bar { key: string; label: string; display: string; height: number; current?: boolean }

/** A plain CSS bar chart (no library). `height` is 0-100. Used by the report pages; the dashboard has its own six-month variant. */
export function BarChart({ bars, tone, ariaLabel }: { bars: Bar[]; tone?: 'plum'; ariaLabel: string }) {
  return (
    <div className="bars" style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))`, padding: '0.4rem 0 0' }} role="img" aria-label={ariaLabel}>
      {bars.map((b) => (
        <div className={`bar-col${b.current ? ' is-current' : ''}`} key={b.key}>
          <span className="bar-val">{b.display}</span>
          <span className="bar-track"><span className={`bar${tone ? ` ${tone}` : ''}`} style={{ height: `${b.height}%` }} /></span>
          <span className="bar-label">{b.label}</span>
        </div>
      ))}
    </div>
  )
}
