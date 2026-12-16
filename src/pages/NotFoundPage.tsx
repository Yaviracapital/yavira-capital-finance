import { Link } from 'react-router-dom'
import { Icon } from '../components/ui'

export function NotFoundPage() {
  return (
    <div className="denied">
      <span className="empty-icon"><Icon name="search" size={24} /></span>
      <h1>Page not found</h1>
      <p>The page you are looking for does not exist or has moved.</p>
      <Link className="btn" to="/" style={{ marginTop: '0.9rem' }}>Back to dashboard</Link>
    </div>
  )
}
