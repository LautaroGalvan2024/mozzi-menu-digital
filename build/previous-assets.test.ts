// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseChecksums, retainAssets } from './previous-assets.ts'

const oldName = 'CartPage-aB3_bc5d.js'
const oldSource = Buffer.from('export const previous = true')
const pins = { [oldName]: createHash('sha256').update(oldSource).digest('hex') }
let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'mozzi-assets-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

it('retains old hashed assets once and leaves the new bundle untouched', async () => {
  const load = vi.fn(async () => oldSource)
  const current = join(directory, 'CartPage-12345678.js')
  await writeFile(current, 'current')
  await retainAssets(directory, pins, load)
  await retainAssets(directory, pins, load)
  expect(load).toHaveBeenCalledExactlyOnceWith(oldName)
  expect(await readFile(join(directory, oldName))).toEqual(oldSource)
  expect(await readFile(current, 'utf8')).toBe('current')
})

it('rejects a successful SPA rewrite or an unexpected body instead of shipping it as JS', async () => {
  await expect(retainAssets(directory, pins, async () => Buffer.from('<html/>'))).rejects.toThrow('Integrity')
  expect(await readdir(directory)).toEqual([])
})

it('never replaces a different current file under the same name', async () => {
  const file = join(directory, oldName)
  await writeFile(file, 'current')
  await expect(retainAssets(directory, pins)).rejects.toThrow('Integrity')
  expect(await readFile(file, 'utf8')).toBe('current')
})

it.each(['../cart-00000000.js', 'index.html', 'cart.js', 'cart-12345678.js?x'])('rejects %s before fetching', async name => {
  const load = vi.fn()
  await expect(retainAssets(directory, { [name]: 'invalid' }, load)).rejects.toThrow('Invalid')
  expect(load).not.toHaveBeenCalled()
})

it('reads sha256sum format on both platforms and rejects duplicates', () => {
  const row = `${pins[oldName]}  ${oldName}`
  expect(parseChecksums(row + '\r\n')).toEqual(pins)
  expect(() => parseChecksums(row + '\n' + row)).toThrow('Invalid asset checksum')
  expect(() => parseChecksums('bad  ' + oldName)).toThrow('Invalid asset checksum')
})
