import { defineConfig } from 'vite'

// Tests against the real Firebase emulator (security rules, atomic payments, ...). Started by
// `npm run test:emulators`. All files share ONE emulator instance, so they must run sequentially.
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.emulator.test.ts'],
    testTimeout: 20000,
    hookTimeout: 20000,
    fileParallelism: false,
  },
})
