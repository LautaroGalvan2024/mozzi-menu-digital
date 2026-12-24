import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const functions = path.join(repo, 'supabase', 'functions')
const sourceTypes = path.join(repo, 'src', 'types', 'database.generated.ts')
const sourceImport = '../../../src/types/database.generated.ts'
const deno = process.env.DENO_BIN || 'deno'

// Compile before preparing the destination so a missing tool or stale lockfile
// cannot leave a runnable entry point with unresolved SMTP dependencies.
function bundleStoreAccount() {
  const bundle = execFileSync(deno, [
    'bundle', '--frozen', '--platform=deno', '--packages=bundle', '--format=esm', 'store-account/index.ts',
  ], { cwd: functions, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
  if (!bundle.trim()) throw new Error('No se generó el módulo de store-account.')
  // Older Edge workers do not inject Node globals into local ES modules.
  // Bind only what this bundle needs, without modifying globalThis.
  return [
    'import { Buffer } from "node:buffer"',
    'import process from "node:process"',
    'import { setImmediate, clearImmediate } from "node:timers"',
    bundle,
  ].join('\n')
}

function checkOfflineGraph(entry) {
  const graph = JSON.parse(execFileSync(deno, [
    'info', '--no-config', '--no-lock', '--no-npm', '--no-remote', '--json', pathToFileURL(entry).href,
  ], { encoding: 'utf8', windowsHide: true }))
  const local = graph.modules.filter(module => module.kind !== 'node')
  if (local.length !== 2 || local.some(module => module.error || !module.specifier.startsWith('file:'))) {
    throw new Error('El paquete de store-account debe incluir todas sus dependencias externas.')
  }
}

function packageFunctions(destination) {
  if (existsSync(destination)) throw new Error('El directorio de destino debe ser nuevo.')
  const account = bundleStoreAccount()

  const entries = readdirSync(functions).filter(name => (
    /^(_shared|[a-z][a-z0-9-]*)$/.test(name) && statSync(path.join(functions, name)).isDirectory()
  ))
  mkdirSync(destination, { recursive: true })
  for (const name of [...entries, 'deno.json', 'deno.lock']) {
    cpSync(path.join(functions, name), path.join(destination, name), {
      recursive: true,
      filter: source => !source.endsWith('_test.ts'),
    })
  }

  // Edge Runtime only mounts the functions directory. Include the canonical
  // generated types in the package so Deno can resolve its graph inside it.
  const shared = path.join(destination, '_shared')
  cpSync(sourceTypes, path.join(shared, 'database.generated.ts'))
  for (const name of readdirSync(shared).filter(name => name.endsWith('.ts'))) {
    const file = path.join(shared, name)
    const content = readFileSync(file, 'utf8')
    if (content.includes(sourceImport)) {
      writeFileSync(file, content.replaceAll(sourceImport, './database.generated.ts'))
    }
  }
  writeFileSync(path.join(destination, 'store-account', 'handler.js'), account)
  writeFileSync(path.join(destination, 'store-account', 'index.ts'), 'import "./handler.js"\n')
  checkOfflineGraph(path.join(destination, 'store-account', 'index.ts'))
  console.log(`Paquete de funciones preparado (${entries.length - 1} funciones).`)
}

if (process.argv.length !== 3) {
  console.error('Uso: node scripts/self-host/package-edge-functions.mjs <directorio-nuevo>')
  process.exitCode = 1
} else {
  packageFunctions(path.resolve(process.argv[2]))
}
