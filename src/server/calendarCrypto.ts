// Secrets handling for the Google Calendar link. One master secret (CALENDAR_SECRET, 32 random bytes, base64) is split by HKDF into independent
// keys for (a) encrypting refresh tokens at rest and (b) signing the OAuth `state`. A refresh token is encrypted with AES-256-GCM and BOUND to the
// Yavira user it belongs to (the user id is authenticated data), so a token copied into another user's record fails to decrypt: one person's
// Google account can never be used for someone else's calendar.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

export interface CalendarKeys { enc: Buffer; sign: Buffer }

export function deriveKeys(masterBase64: string): CalendarKeys {
  const master = Buffer.from(masterBase64, 'base64')
  if (master.length < 32) throw new Error('CALENDAR_SECRET must be at least 32 random bytes (base64).')
  const derive = (info: string) => Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `yavira-calendar-${info}`, 32))
  return { enc: derive('token-encryption'), sign: derive('state-signing') }
}

const b64 = (b: Buffer) => b.toString('base64url')

export function encryptToken(keys: CalendarKeys, userId: string, token: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keys.enc, iv)
  cipher.setAAD(Buffer.from(userId))
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return `v1.${b64(iv)}.${b64(cipher.getAuthTag())}.${b64(data)}`
}

export function decryptToken(keys: CalendarKeys, userId: string, stored: string): string {
  const [version, iv, tag, data] = stored.split('.')
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Stored token has an unknown format.')
  const decipher = createDecipheriv('aes-256-gcm', keys.enc, Buffer.from(iv, 'base64url'))
  decipher.setAAD(Buffer.from(userId))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8') // throws if the token is not this user's
}

export const signState = (keys: CalendarKeys, nonce: string): string => `${nonce}.${createHmac('sha256', keys.sign).update(nonce).digest('base64url')}`
/** Returns the nonce when the signature is genuine, else null. */
export function verifyState(keys: CalendarKeys, state: string): string | null {
  const [nonce, sig] = state.split('.')
  if (!nonce || !sig) return null
  const expected = createHmac('sha256', keys.sign).update(nonce).digest()
  const given = Buffer.from(sig, 'base64url')
  return given.length === expected.length && timingSafeEqual(given, expected) ? nonce : null
}

export const newNonce = (): string => randomBytes(24).toString('base64url')
export const newVerifier = (): string => randomBytes(48).toString('base64url')
export const challengeFor = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')
