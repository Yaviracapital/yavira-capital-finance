export interface FakeEvent { id: string; status: string; summary?: string; description?: string; start?: { dateTime: string; timeZone: string }; end?: { dateTime: string; timeZone: string }; reminders?: { useDefault: boolean; overrides: { method: string; minutes: number }[] }; colorId?: string; visibility?: string; extendedProperties?: { private?: Record<string, string> }; attendees?: unknown; source?: { title: string; url: string }; [k: string]: unknown }
export interface FakeGoogle {
  base: string; clientId: string; clientSecret: string
  state: { nextLogin: { email: string; sub?: string } | null; grantScopes: string | null; issueRefreshToken: boolean; strictDeleted: boolean; rotateRefresh: boolean; authCalls: number; tokenCalls: number; refreshCalls: number; revokeCalls: number }
  log: { method: string; path: string; email: string | null; status: number }[]
  account(email: string, sub?: string): unknown
  loginAs(email: string | null, sub?: string): void
  events(email: string): FakeEvent[]
  allEvents(email: string): FakeEvent[]
  expireAccessTokens(email?: string): void
  revokeAll(email: string): void
  deleteByUser(email: string, id: string): void
  fail(status: number, reason: string, times?: number, match?: string): void
  clearFailures(): void
  refreshTokenFor(email: string): string | undefined
  apiCalls(): number
  close(): Promise<void>
}
export function startFakeGoogle(opts?: { clientId?: string; clientSecret?: string }): Promise<FakeGoogle>
