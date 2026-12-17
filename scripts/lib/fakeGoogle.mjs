// A stand-in for Google's OAuth and Calendar API for automated tests: a real HTTP server that speaks the same protocol (authorization-code + PKCE,
// refresh grant, events insert/patch/delete with caller-supplied ids), keeps each account's calendar separately, and can be told to misbehave
// (expired access tokens, revoked permission, rate limits, outages). It is NOT Google: the real-account check is described in docs/CALENDAR.md.
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

export async function startFakeGoogle({ clientId = 'test-client', clientSecret = 'test-secret' } = {}) {
  const accounts = new Map() // email -> { email, sub, calendar: Map(id -> event) }
  const codes = new Map() // code -> { email, challenge, redirectUri, scope }
  const refreshTokens = new Map() // refresh token -> { email, revoked }
  const accessTokens = new Map() // access token -> { email, expired }
  const log = [] // every API call: { method, path, email, status }
  const failures = [] // queued { status, reason, times, match }
  const state = { nextLogin: null, grantScopes: null, issueRefreshToken: true, strictDeleted: false, rotateRefresh: false, authCalls: 0, tokenCalls: 0, refreshCalls: 0, revokeCalls: 0 }

  const account = (email, sub) => { if (!accounts.has(email)) accounts.set(email, { email, sub: sub ?? `sub-${accounts.size + 1}`, calendar: new Map() }); return accounts.get(email) }
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)) }
  const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c).toString('utf8'))) })
  const idToken = (a) => `x.${Buffer.from(JSON.stringify({ email: a.email, sub: a.sub, email_verified: true })).toString('base64url')}.y`

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake')
    const raw = await readBody(req)
    // ----- the sign-in page: approves immediately as state.nextLogin and sends the browser back with a code -----
    if (url.pathname === '/auth') {
      state.authCalls++
      const q = url.searchParams
      const redirect = new URL(q.get('redirect_uri'))
      if (!state.nextLogin) { redirect.searchParams.set('error', 'access_denied'); redirect.searchParams.set('state', q.get('state')); res.writeHead(302, { location: redirect.toString() }); return res.end() }
      const a = account(state.nextLogin.email, state.nextLogin.sub)
      const code = randomBytes(12).toString('hex')
      codes.set(code, { email: a.email, challenge: q.get('code_challenge'), method: q.get('code_challenge_method'), redirectUri: q.get('redirect_uri'), scope: state.grantScopes ?? q.get('scope') })
      redirect.searchParams.set('code', code); redirect.searchParams.set('state', q.get('state'))
      res.writeHead(302, { location: redirect.toString() }); return res.end()
    }
    // ----- token endpoint -----
    if (url.pathname === '/token' && req.method === 'POST') {
      const p = new URLSearchParams(raw)
      if (p.get('client_id') !== clientId || p.get('client_secret') !== clientSecret) return json(res, 401, { error: 'invalid_client' })
      if (p.get('grant_type') === 'authorization_code') {
        state.tokenCalls++
        const c = codes.get(p.get('code'))
        if (!c || c.redirectUri !== p.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' })
        const verifier = p.get('code_verifier') ?? ''
        if (c.method !== 'S256' || createHash('sha256').update(verifier).digest('base64url') !== c.challenge) return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' })
        codes.delete(p.get('code'))
        const a = accounts.get(c.email)
        const access = `at-${randomBytes(8).toString('hex')}`
        accessTokens.set(access, { email: a.email, expired: false })
        const out = { access_token: access, expires_in: 3599, scope: c.scope, token_type: 'Bearer', id_token: idToken(a) }
        if (state.issueRefreshToken) { const rt = `rt-${randomBytes(12).toString('hex')}`; refreshTokens.set(rt, { email: a.email, revoked: false }); out.refresh_token = rt }
        return json(res, 200, out)
      }
      if (p.get('grant_type') === 'refresh_token') {
        state.refreshCalls++
        const r = refreshTokens.get(p.get('refresh_token'))
        if (!r || r.revoked) return json(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })
        const f = failures.find((x) => x.match === 'token' && x.times > 0)
        if (f) { f.times--; return json(res, f.status, { error: f.reason }) }
        const access = `at-${randomBytes(8).toString('hex')}`
        accessTokens.set(access, { email: r.email, expired: false })
        const out = { access_token: access, expires_in: 3599, scope: 'x', token_type: 'Bearer' }
        if (state.rotateRefresh) { const rt = `rt-${randomBytes(12).toString('hex')}`; refreshTokens.set(rt, { email: r.email, revoked: false }); refreshTokens.delete(p.get('refresh_token')); out.refresh_token = rt }
        return json(res, 200, out)
      }
      return json(res, 400, { error: 'unsupported_grant_type' })
    }
    if (url.pathname === '/revoke' && req.method === 'POST') {
      state.revokeCalls++
      const t = new URLSearchParams(raw).get('token')
      const r = refreshTokens.get(t)
      if (r) r.revoked = true
      return json(res, 200, {})
    }
    // ----- Calendar API -----
    const m = /^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/.exec(url.pathname)
    if (m) {
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
      const tok = bearer ? accessTokens.get(bearer) : undefined
      const record = (status) => log.push({ method: req.method, path: url.pathname, email: tok?.email ?? null, status })
      if (!tok || tok.expired || tok.revoked) { record(401); return json(res, 401, { error: { code: 401, status: 'UNAUTHENTICATED', errors: [{ reason: 'authError' }] } }) }
      const acct = accounts.get(tok.email)
      const f = failures.find((x) => x.match !== 'token' && x.times > 0 && (!x.match || x.match === req.method))
      if (f) { f.times--; record(f.status); return json(res, f.status, { error: { code: f.status, errors: [{ reason: f.reason }] } }) }
      const id = m[1]
      const body = raw ? JSON.parse(raw) : {}
      if (req.method === 'POST' && !id) {
        if (!body.id) { record(400); return json(res, 400, { error: { code: 400 } }) }
        if (!/^[a-v0-9]{5,1024}$/.test(body.id)) { record(400); return json(res, 400, { error: { code: 400, errors: [{ reason: 'invalid' }] } }) }
        if (acct.calendar.has(body.id)) { record(409); return json(res, 409, { error: { code: 409, errors: [{ reason: 'duplicate' }] } }) }
        acct.calendar.set(body.id, { ...body, status: 'confirmed', updated: 1 })
        record(200); return json(res, 200, acct.calendar.get(body.id))
      }
      if (req.method === 'PATCH' && id) {
        const e = acct.calendar.get(id)
        if (!e || (e.status === 'cancelled' && state.strictDeleted)) { record(404); return json(res, 404, { error: { code: 404 } }) }
        Object.assign(e, body, { updated: (e.updated ?? 1) + 1 })
        record(200); return json(res, 200, e)
      }
      if (req.method === 'DELETE' && id) {
        const e = acct.calendar.get(id)
        if (!e) { record(404); return json(res, 404, { error: { code: 404 } }) }
        if (e.status === 'cancelled') { record(410); return json(res, 410, { error: { code: 410 } }) }
        e.status = 'cancelled'
        record(204); res.writeHead(204); return res.end()
      }
    }
    json(res, 404, { error: 'not found' })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base, clientId, clientSecret, state, log,
    /** Registers a Google account that exists in this fake world and returns it. */
    account,
    /** The next /auth visit signs in as this account (null = the person presses Cancel). */
    loginAs(email, sub) { state.nextLogin = email ? { email, sub } : null; if (email) account(email, sub) },
    /** Live (not deleted) events in an account's calendar. */
    events: (email) => [...(accounts.get(email)?.calendar.values() ?? [])].filter((e) => e.status !== 'cancelled'),
    allEvents: (email) => [...(accounts.get(email)?.calendar.values() ?? [])],
    expireAccessTokens: (email) => { for (const t of accessTokens.values()) if (!email || t.email === email) t.expired = true },
    /** The person removed Yavira's access in their Google account settings. */
    revokeAll: (email) => { for (const r of refreshTokens.values()) if (r.email === email) r.revoked = true; for (const t of accessTokens.values()) if (t.email === email) t.revoked = true },
    /** The person deleted an event in Google Calendar by hand. */
    deleteByUser: (email, id) => { const e = accounts.get(email)?.calendar.get(id); if (e) e.status = 'cancelled' },
    fail: (status, reason, times = 1, match) => failures.push({ status, reason, times, match }),
    clearFailures: () => { failures.length = 0 },
    refreshTokenFor: (email) => [...refreshTokens.entries()].filter(([, v]) => v.email === email && !v.revoked).map(([k]) => k).pop(),
    apiCalls: () => log.filter((l) => l.method !== undefined).length,
    close: () => new Promise((r) => server.close(r)),
  }
}
