// The only place that talks to Firebase Cloud Messaging. Everything else depends on the small PushSender interface, so the reminder job is
// tested with a recording fake and only this file touches the real service.
import type { Messaging } from 'firebase-admin/messaging'

export interface PushMessage {
  tokens: string[]
  title: string
  body: string
  /** Page opened when the notification is tapped. */
  url: string
  /** Same tag = a newer reminder replaces the older one on the phone instead of stacking up. */
  tag: string
}
export interface PushOutcome { token: string; ok: boolean; errorCode?: string }
export interface PushSender { send(message: PushMessage): Promise<PushOutcome[]> }

const MAX_TOKENS_PER_CALL = 500

/**
 * Data-only web push: the service worker (public/sw.js) builds and shows the notification itself, which is what makes it appear with the app
 * closed. Urgency high + a one-hour TTL: a reminder that could not be delivered within the hour is stale (the next one is due anyway).
 */
export function createFcmSender(messaging: Messaging): PushSender {
  return {
    async send(message) {
      const out: PushOutcome[] = []
      for (let i = 0; i < message.tokens.length; i += MAX_TOKENS_PER_CALL) {
        const tokens = message.tokens.slice(i, i + MAX_TOKENS_PER_CALL)
        const res = await messaging.sendEachForMulticast({
          tokens,
          data: { title: message.title, body: message.body, url: message.url, tag: message.tag },
          webpush: { headers: { Urgency: 'high', TTL: '3600' } },
        })
        res.responses.forEach((r, k) => out.push({ token: tokens[k], ok: r.success, errorCode: r.success ? undefined : r.error?.code ?? 'unknown' }))
      }
      return out
    },
  }
}
