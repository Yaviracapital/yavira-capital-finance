// Firebase Auth needs an email per account; the app's login is a username. Usernames map to a
// deterministic synthetic address under a domain nobody mails (BRAND.loginEmailDomain). Pure and
// dependency-free so the browser app AND the server functions / scripts share the exact same mapping.
import { BRAND } from '../config/brand'

export function usernameToEmail(username: string): string {
  const normalized = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_')
  return `${normalized}@${BRAND.loginEmailDomain}`
}
