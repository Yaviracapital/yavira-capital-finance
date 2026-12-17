// Code that runs in the browser must not import Node-only modules: the build only warns about it and the screen then crashes when it opens
// (this happened once with a calendar page). Everything under these folders ships to browsers; the server code lives in src/server.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const BROWSER_DIRS = ['src/domain', 'src/pages', 'src/components', 'src/lib', 'src/utils', 'src/data', 'src/hooks', 'src/auth', 'src/engine', 'src/config']
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p] })

describe('browser-side code', () => {
  it('imports no Node-only module (node:*) and no server code', () => {
    const offenders: string[] = []
    for (const dir of BROWSER_DIRS) for (const file of walk(dir)) {
      if (!/\.(ts|tsx)$/.test(file) || /\.test\.(ts|tsx)$/.test(file)) continue
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'"\n]*?from\s+['"]([^'"]+)['"]/gm)) {
        const isType = !!m[1]
        if (/^node:/.test(m[2])) offenders.push(`${file} imports ${m[2]}`)
        if (/server\//.test(m[2]) && !isType) offenders.push(`${file} imports server code (${m[2]}) at runtime`)
      }
    }
    expect(offenders).toEqual([])
  })
})
