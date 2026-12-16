// Generates the 6-digit numeric "Setup Code" shown once when a new user is created (see
// userService.createUser). It doubles as that account's initial Firebase Authentication
// password -- nothing sensitive is ever stored in Firestore, and nothing is hard-coded here:
// every code is drawn fresh from the Web Crypto CSPRNG, not Math.random().

export function generateSetupCode(): string {
  const array = new Uint32Array(1)
  crypto.getRandomValues(array)
  // 100000-999999 inclusive -- always exactly 6 digits, never zero-padded from a smaller range.
  const code = 100000 + (array[0] % 900000)
  return String(code)
}
