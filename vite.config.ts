/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `npm test` runs the pure tests only (engines, utils, role matrix, config): they need no Firebase
// emulator, so they run anywhere, including CI without Java. Rules/service tests that need the
// emulator live in *.emulator.test.ts and run through vitest.emulator.config.ts.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.emulator.test.ts', 'node_modules/**'],
    testTimeout: 20000,
  },
})
