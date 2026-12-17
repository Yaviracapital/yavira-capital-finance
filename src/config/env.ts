// Which copy of the system this is. Production leaves VITE_APP_ENV unset. A practice/test deployment (its own Firebase project, see
// docs/OPERATIONS.md) sets VITE_APP_ENV=staging, and every screen then says so, so nobody mistakes practice data for real data.
export const APP_ENV: string = (import.meta.env.VITE_APP_ENV as string | undefined)?.trim().toLowerCase() || 'production'
export const isTestSystem = APP_ENV !== 'production'
