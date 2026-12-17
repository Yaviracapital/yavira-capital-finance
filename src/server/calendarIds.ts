// Identity and change-detection for calendar events. Server-side only (uses Node's crypto): the browser never needs these.
import { createHash } from 'node:crypto'
import type { EventBody } from '../domain/calendarEvents'

/**
 * The Google event id for (task, user). Google accepts our own ids (base32hex: a-v and 0-9; SHA-1 hex is a subset), which is what makes the sync safe to
 * repeat: inserting the same id twice cannot create two events, and the id differs per user, so one person's event can never be mistaken for another's.
 */
export const eventIdFor = (taskId: string, userId: string, generation = 0): string => createHash('sha1').update(`yavira-collection|${taskId}|${userId}${generation > 0 ? `|${generation}` : ''}`).digest('hex')
export const mappingIdFor = (taskId: string, userId: string): string => `${taskId}__${userId}`


/** Hash of everything that shows in the event: equal hash = nothing to update. */
export const eventHash = (body: EventBody): string => createHash('sha1').update(JSON.stringify({ ...body, extendedProperties: undefined })).digest('hex').slice(0, 24)
