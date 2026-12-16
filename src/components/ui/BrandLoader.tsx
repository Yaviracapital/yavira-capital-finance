import { BRAND } from '../../config/brand'

/** Full-screen loading state shown while the session is being restored: the brand symbol inside a slow marigold ring. */
export function BrandLoader({ what = 'Loading' }: { what?: string }) {
  return (
    <div className="brand-loader" role="status">
      <div className="brand-loader-mark">
        <span className="brand-loader-ring" aria-hidden="true" />
        <img src={BRAND.logo.symbol} alt="" width={64} height={64} />
      </div>
      <p>{what}…</p>
    </div>
  )
}
