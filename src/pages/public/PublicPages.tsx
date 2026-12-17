import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BRAND } from '../../config/brand'

/** Pages anyone can open without signing in: what the system is, and how it handles information (needed for Google's sign-in review and good practice anyway). */
function PublicLayout({ title, updated, children }: { title: string; updated?: string; children: ReactNode }) {
  return (
    <main className="public-page">
      <header className="public-head">
        <Link to="/" aria-label={`${BRAND.appName} sign in`}><img src={BRAND.logo.onLight} alt={BRAND.appName} className="public-logo" /></Link>
        <nav aria-label="Information"><Link to="/about">About</Link><Link to="/privacy">Privacy policy</Link><Link to="/">Sign in</Link></nav>
      </header>
      <article className="card public-card">
        <h1>{title}</h1>
        {updated && <p className="muted small">Last updated {updated}</p>}
        {children}
      </article>
      <footer className="public-foot">{BRAND.appName}</footer>
    </main>
  )
}

export function AboutPage() {
  return (
    <PublicLayout title="Yavira Capital Finance Management System">
      <p>This is the private, internal finance system of <strong>Yavira Capital</strong>, a lending business in India. Its staff use it to keep customer records, loans and repayment schedules, record collections and receipts, track expenses and cash, and see reports.</p>
      <p>It is not a public service: customers of the business do not sign in, and only people given a Login ID by the business administrator can use it. Staff can optionally connect their own Google Calendar so that the collections they need to make appear in their calendar, and turn on phone notifications as reminders.</p>
      <p><Link to="/privacy">Read the privacy policy</Link> · <Link to="/">Sign in</Link></p>
    </PublicLayout>
  )
}

export function PrivacyPage() {
  return (
    <PublicLayout title="Privacy policy" updated="17 December 2026">
      <p>This policy explains what information the Yavira Capital Finance Management System ("the system", run by Yavira Capital, "we") keeps, why, and the choices people have. The system is an internal business tool, not a consumer service.</p>

      <h2>Who uses it and what we keep</h2>
      <ul>
        <li><strong>Staff accounts:</strong> name, Login ID, role (Administrator, Manager or Staff), optional phone number, and when they last signed in. Accounts are created only by the business administrator.</li>
        <li><strong>Business records:</strong> the information the business needs to run its lending, entered by its staff: customers' names, contact details and addresses, loans, repayment schedules, payments, receipts, expenses and the cash ledger, with an audit log of who changed what.</li>
        <li><strong>Notification devices (optional):</strong> if a person turns on phone notifications, we keep the browser's push token and a device label so reminders can be delivered.</li>
      </ul>

      <h2>Google Calendar (optional, per person)</h2>
      <p>A staff member may choose to connect their own Google account. If they do:</p>
      <ul>
        <li><strong>What we ask Google for:</strong> permission to create, change and delete events on calendars they own (<code>calendar.events.owned</code>), plus their email address so the connection can be labelled. We do not ask to read their mail, contacts, files or other people's calendars.</li>
        <li><strong>What we do with it:</strong> we create one calendar event for each collection that is due, and keep that event up to date (rescheduled, amount changed, collected, cancelled). Events are marked private. We do not read or change their other events.</li>
        <li><strong>How tokens are kept:</strong> the long-lived Google access token is stored encrypted on our servers, readable only by the system's server code, and is never sent to the browser.</li>
        <li><strong>Limited use:</strong> the system's use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements. Google user data is used only to provide this calendar feature to the person who connected it. It is not sold, not shared with third parties, not used for advertising, and not used to train AI models.</li>
        <li><strong>Stopping it:</strong> the person can press <em>Disconnect Google Calendar</em> in the system at any time (optionally removing the events), which revokes our access at Google and deletes the stored token. They can also remove access from their Google Account's third-party access page. An administrator removing their account also removes the connection.</li>
      </ul>

      <h2>How information is protected and who can see it</h2>
      <ul>
        <li>Access requires a Login ID and password. What a person can see and do depends on their role, and is enforced on the server, not just on screen.</li>
        <li>Data is stored in Google Cloud (Firebase) in India (Mumbai), and the application is served by Vercel. Connections are encrypted in transit.</li>
        <li>We do not sell personal information or share it with third parties, except the service providers that host the system (Google Cloud and Vercel), who process it only to run it for us.</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>Business records are kept for as long as the business needs them for its lending, accounting and legal obligations. Notification tokens and Google connections are removed when the person turns them off, disconnects, or their account is removed.</p>

      <h2>Questions and requests</h2>
      <p>Staff can ask the Yavira Capital administrator who gave them their Login ID to correct or remove their information, or to explain what is kept. Customers of the business can raise the same requests with the business directly. If this policy changes, the date at the top changes.</p>
    </PublicLayout>
  )
}
