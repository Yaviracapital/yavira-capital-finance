// The only code that talks to Google (OAuth token endpoint and the Calendar API), over plain fetch: no SDK to bloat the bundle. Tests point it at a
// local fake Google server through `GoogleConfig.endpoints`, so the real request shapes are exercised.
export interface GoogleEndpoints { auth: string; token: string; revoke: string; api: string }
export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  api: 'https://www.googleapis.com/calendar/v3',
}
/** The narrowest scope that lets us create/change/delete events on the person's own calendars (it cannot read other people's calendars or settings). */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned'
export const OAUTH_SCOPES = ['openid', 'email', CALENDAR_SCOPE]

export interface GoogleConfig { clientId: string; clientSecret: string; redirectUri: string; endpoints: GoogleEndpoints }

/** The person's permission is gone (revoked, expired in Google's testing mode, password changed, account removed): they must connect again. */
export class GoogleAuthError extends Error { constructor(message: string) { super(message); this.name = 'GoogleAuthError' } }
/** Anything else Google refused or could not do. `retryable` = try again at the next sync (rate limit, server error, network). */
export class GoogleApiError extends Error {
  status: number
  retryable: boolean
  constructor(message: string, status: number, retryable: boolean) { super(message); this.status = status; this.retryable = retryable; this.name = 'GoogleApiError' }
}

export interface TokenSet { accessToken: string; refreshToken?: string; expiresIn: number; scope: string; idToken?: string }
export interface CalendarEvent { id: string; status?: string; [k: string]: unknown }

type Fetch = typeof fetch
const form = (o: Record<string, string>) => new URLSearchParams(o).toString()

async function readJson(res: Response): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { return (await res.json()) as Record<string, any> } catch { return {} } // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function createGoogleClient(config: GoogleConfig, doFetch: Fetch = fetch) {
  const ep = config.endpoints

  async function tokenRequest(body: Record<string, string>): Promise<TokenSet> {
    let res: Response
    try {
      res = await doFetch(ep.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: config.clientId, client_secret: config.clientSecret, ...body }) })
    } catch { throw new GoogleApiError('Could not reach Google.', 0, true) }
    const j = await readJson(res)
    if (!res.ok) {
      if (j.error === 'invalid_grant') throw new GoogleAuthError('Google no longer accepts this connection (access was removed or has expired).')
      throw new GoogleApiError(`Google token request failed (${j.error ?? res.status}).`, res.status, res.status >= 500 || res.status === 429)
    }
    return { accessToken: String(j.access_token), refreshToken: j.refresh_token ? String(j.refresh_token) : undefined, expiresIn: Number(j.expires_in ?? 3600), scope: String(j.scope ?? ''), idToken: j.id_token ? String(j.id_token) : undefined }
  }

  async function api(accessToken: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    let res: Response
    try {
      res = await doFetch(`${ep.api}${path}`, { method, headers: { authorization: `Bearer ${accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    } catch { throw new GoogleApiError('Could not reach Google.', 0, true) }
    const json = res.status === 204 ? {} : await readJson(res)
    return { status: res.status, json }
  }
  const fail = (what: string, r: { status: number; json: Record<string, any> }): never => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const reason = r.json?.error?.errors?.[0]?.reason ?? r.json?.error?.status ?? ''
    if (r.status === 401) throw new GoogleAuthError('Google rejected the access token.')
    if (r.status === 403 && /insufficient|forbidden|accessNotConfigured|notACalendarUser/i.test(`${reason}`)) throw new GoogleAuthError(`Google refused the calendar permission (${reason}).`)
    throw new GoogleApiError(`${what} failed (${r.status}${reason ? `, ${reason}` : ''}).`, r.status, r.status >= 500 || r.status === 429 || /rateLimit|quota|backendError/i.test(`${reason}`))
  }

  return {
    authUrl(params: { state: string; challenge: string }): string {
      const q = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code', scope: OAUTH_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state: params.state, code_challenge: params.challenge, code_challenge_method: 'S256' })
      return `${ep.auth}?${q.toString()}`
    },
    exchangeCode: (code: string, verifier: string) => tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: config.redirectUri }),
    refresh: (refreshToken: string) => tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    async revoke(token: string): Promise<void> {
      try { await doFetch(ep.revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ token }) }) } catch { /* best effort: the connection is removed on our side either way */ }
    },
    /** Inserts with OUR id. 409 = that id already exists (even a deleted one), which the caller turns into an update. */
    async insertEvent(accessToken: string, event: Record<string, unknown>): Promise<'created' | 'exists'> {
      const r = await api(accessToken, 'POST', '/calendars/primary/events?sendUpdates=none', event)
      if (r.status === 200 || r.status === 201) return 'created'
      if (r.status === 409) return 'exists'
      return fail('Creating the calendar event', r)
    },
    /** Updates (and un-deletes) an event. Returns false when Google has no such event any more. */
    async patchEvent(accessToken: string, id: string, patch: Record<string, unknown>): Promise<boolean> {
      const r = await api(accessToken, 'PATCH', `/calendars/primary/events/${id}?sendUpdates=none`, patch)
      if (r.status === 200) return true
      if (r.status === 404 || r.status === 410) return false
      return fail('Updating the calendar event', r)
    },
    /** Deleting an event that is already gone counts as done. */
    async deleteEvent(accessToken: string, id: string): Promise<void> {
      const r = await api(accessToken, 'DELETE', `/calendars/primary/events/${id}?sendUpdates=none`)
      if (r.status === 204 || r.status === 200 || r.status === 404 || r.status === 410) return
      fail('Deleting the calendar event', r)
    },
  }
}
export type GoogleClient = ReturnType<typeof createGoogleClient>

/** Reads email / sub out of the id_token Google returned on the direct (TLS) token exchange. It is not a login credential for Yavira; it only labels the connection. */
export function readIdToken(idToken: string | undefined): { email: string; sub: string } | null {
  if (!idToken) return null
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')) as { email?: string; sub?: string; email_verified?: boolean }
    return payload.email && payload.sub ? { email: payload.email, sub: payload.sub } : null
  } catch { return null }
}
