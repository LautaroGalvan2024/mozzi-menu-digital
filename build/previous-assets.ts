import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Plugin } from 'vite'

const origin = 'https://www.mozzi-comercio.online/assets/'
const parallelDownloads = 4

async function download(name: string) {
  const response = await fetch(origin + name, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`Previous asset ${name} returned HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

// A browser that still runs the previous entry point cannot use a new error
// handler. Keep its immutable files available under their original names.
export async function retainAssets(directory: string, pins: Record<string, string>, load = download) {
  const current = new Set(await readdir(directory))
  const names = Object.keys(pins)
  if (!names.length || names.some(name => !/^[\w.$-]+-[\w-]{8}\.(?:m?js|css|svg)$/.test(name))) {
    throw new Error('Invalid previous asset list')
  }
  async function verify(name: string) {
    const path = join(directory, name)
    const existing = current.has(name)
    const bytes = existing ? await readFile(path) : await load(name)
    if (createHash('sha256').update(bytes).digest('hex') !== pins[name]) {
      throw new Error(`Integrity mismatch for previous asset ${name}`)
    }
    if (!existing) await writeFile(path, bytes, { flag: 'wx' })
  }
  for (let i = 0; i < names.length; i += parallelDownloads) {
    await Promise.all(names.slice(i, i + parallelDownloads).map(verify))
  }
}

export function parseChecksums(sums: string): Record<string, string> {
  const pins: Record<string, string> = {}
  for (const line of sums.trimEnd().split(/\r?\n/)) {
    const [digest, name, extra] = line.split('  ')
    if (!name || !digest || !/^[a-f0-9]{64}$/.test(digest) || name in pins || extra !== undefined) {
      throw new Error('Invalid asset checksum')
    }
    pins[name] = digest
  }
  return pins
}

export function previousAssets(): Plugin {
  return {
    name: 'retain-previous-assets',
    apply: 'build',
    async writeBundle(options) {
      if (process.env.VERCEL_ENV !== 'production') return
      if (!options.dir) throw new Error('Expected an output directory for the previous assets')
      const sums = await readFile('build/previous-assets.sha256', 'utf8')
      const pins = parseChecksums(sums)
      await retainAssets(join(options.dir, 'assets'), pins)
    },
  }
}
