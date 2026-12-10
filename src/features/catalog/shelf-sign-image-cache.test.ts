import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createShelfSignsPdf } from './shelf-sign-pdf'
import type { ShelfSignProduct } from './shelf-sign-pricing'

vi.mock('../../lib/env', () => ({
  env: { supabaseUrl: 'https://supabase.mozzi-comercio.online', isSupabaseConfigured: true },
}))

const assetBase = 'https://supabase.mozzi-comercio.online/storage/v1/object/public/restaurant-assets/'
const merchantPath = 'restaurants/3f604164-5332-4c77-b9b3-6f35a5eddff8/'
const productId = '088d92bb-2c23-44b8-9899-2886f043ff45'
const imagePath = merchantPath + 'products/' + productId + '/4fc6ff11-9b3f-46bf-bf02-3c436ad1aaa7-w177-177.webp'
const logoPath = merchantPath + 'logo/b9558863-0e7e-4560-bb9b-3ca317cbbaa4-1200.webp'
const merchant = { tradeName: 'Mayorista Las Colonias', logoPath: null, currencyCode: 'ARS', locale: 'es-AR' }

const product: ShelfSignProduct = {
  id: productId,
  code: '7798079670059',
  name: 'Puré de Tomate Don Francisco Botella 950g',
  imagePath,
  basePriceCents: 152_000,
  promotionalPriceCents: null,
  promotionStartsAt: null,
  promotionEndsAt: null,
  quantityPrices: [],
  quantityThreshold: { minimumQuantity: 3, unitPriceCents: 144_000 },
}

// One-pixel raster outputs stand in for the browser canvas encoder.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK9sAAAAASUVORK5CYII=', 'base64')
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z',
  'base64',
)

function imageResponse() {
  return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/webp' } })
}

async function firstPage(blob: Blob) {
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
  const pdf = await PDFDocument.load(bytes)
  const page = pdf.getPages()[0]!
  const xObjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
  const streams = page.node.Contents()
  if (!(streams instanceof PDFArray)) throw new Error('Sin contenido de impresión')
  const content = streams.asArray().map(ref => {
    const stream = pdf.context.lookup(ref)
    if (!(stream instanceof PDFRawStream)) throw new Error('Contenido de impresión inválido')
    return new TextDecoder().decode(decodePDFRawStream(stream).decode())
  }).join('\n')
  return { images: xObjects?.keys().length ?? 0, content }
}

const fetchImage = vi.fn<typeof fetch>()

function fetchRequests() {
  return fetchImage.mock.calls.map(([url, options]) => ({
    url,
    cache: options?.cache ?? 'default',
    credentials: options?.credentials,
  }))
}

describe('shelf sign image downloads', () => {
  beforeEach(() => {
    fetchImage.mockReset()
    vi.stubGlobal('fetch', fetchImage)
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 177, height: 284, close: vi.fn() }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      const bytes = Uint8Array.from(type === 'image/png' ? png : jpeg)
      const result = new Blob([bytes], { type: type ?? 'image/jpeg' })
      Object.defineProperty(result, 'arrayBuffer', { value: async () => bytes.buffer })
      callback(result)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('reloads the same URL after a cache-related fetch error and embeds the photo and logo', async () => {
    fetchImage.mockImplementation(async (_url, options) => {
      if (options?.cache !== 'reload') throw new TypeError('Failed to fetch')
      return imageResponse()
    })

    const pdf = await createShelfSignsPdf([product], { ...merchant, logoPath })
    const page = await firstPage(pdf)
    const requests = [assetBase + logoPath.replace('-1200.webp', '-640.webp'), assetBase + imagePath]
    expect(fetchRequests()).toEqual(requests.flatMap(url => [
      { url, cache: 'default', credentials: 'omit' },
      { url, cache: 'reload', credentials: 'omit' },
    ]))
    expect(createImageBitmap).toHaveBeenCalledTimes(2)
    expect(page.images).toBe(2)
  })

  it('skips a missing photo and a 404 without a reload or a printed placeholder', async () => {
    fetchImage.mockResolvedValue(new Response('', { status: 404 }))

    const pdf = await createShelfSignsPdf([
      { ...product, id: 'without-photo', name: 'Harina 1 kg', imagePath: null },
      product,
    ], merchant)
    const page = await firstPage(pdf)
    expect(fetchRequests()).toEqual([{ url: assetBase + imagePath, cache: 'default', credentials: 'omit' }])
    expect(page.images).toBe(0)
    expect(page.content).not.toContain(Buffer.from('Sin foto', 'latin1').toString('hex').toUpperCase())
  })

  it('skips the reload when the caller aborts the first fetch', async () => {
    const controller = new AbortController()
    fetchImage.mockImplementation(async () => {
      controller.abort()
      throw new TypeError('Failed to fetch')
    })

    await expect(createShelfSignsPdf([product], merchant, undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchRequests()).toEqual([{ url: assetBase + imagePath, cache: 'default', credentials: 'omit' }])
  })
})
