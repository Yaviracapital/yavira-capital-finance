/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

// Dev-only: serves POST /api/command from the SAME server code the deployed function uses, but only when the Firebase
// emulators are running (FIRESTORE_EMULATOR_HOST set). Never active in a build or against a real project.
function devApi(): Plugin {
  return {
    name: 'yavira-dev-api',
    apply: 'serve',
    configureServer(server) {
      // The Google sign-in comes back here (the deployed app serves the same code as api/google/callback.js).
      server.middlewares.use('/api/google/callback', async (req, res) => {
        if (!process.env.FIRESTORE_EMULATOR_HOST) { res.statusCode = 503; return res.end('The dev API only runs against the Firebase emulators.') }
        const mod = (await server.ssrLoadModule('/src/server/googleCallbackHandler.ts')) as { default: (rq: unknown, rs: unknown) => Promise<void> }
        const fake = { status(code: number) { res.statusCode = code; return fake }, setHeader(k: string, v: string) { res.setHeader(k, v) }, end(b?: string) { res.end(b) } }
        await mod.default({ method: req.method, url: req.url }, fake)
      })
      server.middlewares.use('/api/command', async (req, res) => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        let body: unknown = {}
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { /* invalid JSON -> handled as bad request */ }
        const send = (status: number, json: unknown) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)) }
        if (!process.env.FIRESTORE_EMULATOR_HOST) return send(503, { error: 'The dev API only runs against the Firebase emulators. Use `npm run emulators`, or `vercel dev`.' })
        const mod = (await server.ssrLoadModule('/src/server/vercelHandler.ts')) as { default: (rq: unknown, rs: unknown) => Promise<void> }
        const fake = { status(code: number) { res.statusCode = code; return fake }, json(b: unknown) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)) }, setHeader(k: string, v: string) { res.setHeader(k, v) } }
        await mod.default({ method: req.method, headers: req.headers, body }, fake)
      })
    },
  }
}

// `npm test` runs the pure tests only (engines, utils, role matrix, config): they need no Firebase
// emulator, so they run anywhere, including CI without Java. Rules/service tests that need the
// emulator live in *.emulator.test.ts and run through vitest.emulator.config.ts.
export default defineConfig({
  plugins: [react(), devApi()],
  build: {
    // The Firebase SDK is large and changes rarely: its own file is cached across deployments, so a release only re-downloads our code.
    rollupOptions: { output: { manualChunks: { firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'] } } },
    chunkSizeWarningLimit: 720,
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.emulator.test.ts', 'node_modules/**'],
    testTimeout: 20000,
  },
})
