import { decodePDFRawStream, PageSizes, PDFArray, PDFDocument, PDFRawStream, PrintScaling } from 'pdf-lib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadPdfImage } from '../../lib/pdf'
import { createShelfSignsPdf, type ShelfSignDensity } from './shelf-sign-pdf'
import type { ShelfSignProduct } from './shelf-sign-pricing'

vi.mock(import('../../lib/pdf'), async original => ({
  ...await original(),
  loadPdfImage: vi.fn(),
}))

const merchant = { tradeName: 'Mayorista Las Colonias', logoPath: null, currencyCode: 'ARS', locale: 'es-AR' }

const product: ShelfSignProduct = {
  id: 'oil',
  code: '0001',
  name: 'Aceite Cañuelas girasol 900 ml',
  imagePath: null,
  basePriceCents: 350_000,
  promotionalPriceCents: null,
  promotionStartsAt: null,
  promotionEndsAt: null,
  quantityPrices: [],
  quantityThreshold: { minimumQuantity: 3, unitPriceCents: 333_000 },
}

function readBlob(blob: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

function readFrames(content: string) {
  // A stroked rectangle starts with a translation and four local edges.
  const rectangle = /([\d.]+) w\n(\[(?:\d+(?: \d+)*)?\]) 0 d\n1 0 0 1 ([\d.]+) ([\d.]+) cm\n(?:1 0 0 1 0 0 cm\n){2}0 0 m\n0 ([\d.]+) l\n([\d.]+) [\d.]+ l\n[\d.]+ 0 l\nh\n(?:S|B)\n/g
  return Array.from(content.matchAll(rectangle), ([, stroke, dash, x, y, height, width]) => ({
    guide: dash !== '[]',
    stroke: Number(stroke),
    x: Number(x),
    y: Number(y),
    width: Number(width),
    height: Number(height),
  }))
}

function readText(content: string) {
  const block = /BT\n[\s\S]*?\/\S+ ([\d.]+) Tf\n[\s\S]*?1 0 0 1 ([\d.-]+) ([\d.-]+) Tm\n<([0-9a-f]+)> Tj[\s\S]*?\nET/gi
  return Array.from(content.matchAll(block), ([, size, x, y, hex]) => ({
    size: Number(size),
    x: Number(x),
    y: Number(y),
    value: Buffer.from(hex ?? '', 'hex').toString('latin1'),
  }))
}

async function readPdf(blob: Blob) {
  const pdf = await PDFDocument.load(await readBlob(blob))
  return pdf.getPages().map(page => {
    const streams = page.node.Contents()
    if (!(streams instanceof PDFArray)) throw new Error('Sin contenido de impresión')
    const content = streams.asArray().map(ref => {
      const stream = pdf.context.lookup(ref)
      if (!(stream instanceof PDFRawStream)) throw new Error('Contenido de impresión inválido')
      return new TextDecoder().decode(decodePDFRawStream(stream).decode())
    }).join('\n')
    return {
      size: [page.getWidth(), page.getHeight()],
      frames: readFrames(content),
      text: readText(content),
      imageCount: Array.from(content.matchAll(/\/Image-\S+ Do\n/g)).length,
    }
  })
}

type PrintedPage = Awaited<ReturnType<typeof readPdf>>[number]
type TextOperation = PrintedPage['text'][number]

function signText(page: PrintedPage, slot: number) {
  const frame = page.frames.filter(border => border.guide)[slot]
  if (!frame) throw new Error('No hay cartel en la posición ' + (slot + 1) + '.')
  return page.text.filter(({ x, y }) => (
    x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height
  ))
}

const mm = (value: number) => value * 72 / 25.4

function expectedFrames(count: number) {
  const width = mm(96.5)
  const height = mm(85)
  const inset = mm(1.4)
  return Array.from({ length: count }, (_, slot) => {
    const x = mm(slot % 2 ? 107.5 : 6)
    const y = PageSizes.A4[1] - mm(13 + Math.floor(slot / 2) * 89.5) - height
    return [
      { guide: true, stroke: 0.5, x: expect.closeTo(x, 3), y: expect.closeTo(y, 3), width: expect.closeTo(width, 3), height: expect.closeTo(height, 3) },
      { guide: false, stroke: 0.55, x: expect.closeTo(x + inset, 3), y: expect.closeTo(y + inset, 3), width: expect.closeTo(width - 2 * inset, 3), height: expect.closeTo(height - 2 * inset, 3) },
    ]
  }).flat()
}

function findText(text: TextOperation[], value: string) {
  const operation = text.find(entry => entry.value === value)
  if (!operation) throw new Error('Falta «' + value + '» en ' + text.map(entry => entry.value).join(' / '))
  return operation
}

describe('shelf sign PDF', () => {
  beforeEach(() => {
    vi.mocked(loadPdfImage).mockReset().mockResolvedValue(null)
  })

  it.each([
    { capacity: 2, filled: [1] },
    { capacity: 2, filled: [2, 2, 1] },
    { capacity: 3, filled: [3, 2] },
    { capacity: 4, filled: [4, 1] },
    { capacity: 6, filled: [6, 5] },
    { capacity: 6, filled: [6, 1] },
  ] satisfies { capacity: ShelfSignDensity; filled: number[] }[])(
    'keeps the 96.5 × 85 mm slots at capacity $capacity with $filled signs on each sheet',
    async ({ capacity, filled }) => {
      const products = Array.from({ length: filled.reduce((sum, count) => sum + count, 0) }, (_, index) => ({
        ...product,
        id: String(index),
        name: 'Producto número ' + (index + 1),
      }))
      const pages = await readPdf(await createShelfSignsPdf(products, merchant, undefined, undefined, capacity))

      expect(pages.map(page => page.size)).toEqual(filled.map(() => PageSizes.A4))
      expect(pages.map(page => page.frames)).toEqual(filled.map(expectedFrames))
      filled.forEach((count, pageIndex) => {
        const page = pages[pageIndex]!
        for (let slot = 0; slot < count; slot++) {
          const name = products[pageIndex * capacity + slot]!.name
          expect(signText(page, slot).map(entry => entry.value)).toContain(name)
          expect(pages.flatMap(sheet => sheet.text).filter(entry => entry.value === name)).toHaveLength(1)
        }
      })
    },
  )

  it('defaults to six per A4, requests actual-size printing, and leaves space around both printed frames', async () => {
    const products = Array.from({ length: 7 }, (_, index) => ({ ...product, id: String(index) }))
    const blob = await createShelfSignsPdf(products, merchant)
    const pdf = await PDFDocument.load(await readBlob(blob))
    expect(pdf.catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None)

    const pages = await readPdf(blob)
    expect(pages.map(page => page.frames)).toEqual([expectedFrames(6), expectedFrames(1)])
    for (const page of pages) {
      for (const frame of page.frames) {
        const halfStroke = frame.stroke / 2
        expect(frame.y - halfStroke).toBeGreaterThan(mm(frame.guide ? 19.9 : 21.3))
        expect(PageSizes.A4[1] - frame.y - frame.height - halfStroke).toBeGreaterThan(mm(frame.guide ? 12.9 : 14.3))
        expect(frame.x - halfStroke).toBeGreaterThan(mm(frame.guide ? 5.9 : 7.3))
        expect(PageSizes.A4[0] - frame.x - frame.width - halfStroke).toBeGreaterThan(mm(frame.guide ? 5.9 : 7.3))
      }
    }
  })

  it('distinguishes normal, dated unit, threshold and exact pack prices', async () => {
    const datedOffer = { promotionalPriceCents: 340_000, promotionStartsAt: '2000-01-01T00:00:00Z', promotionEndsAt: '2099-01-01T00:00:00Z' }
    const [page] = await readPdf(await createShelfSignsPdf([
      { ...product, id: 'regular', name: 'Harina 1 kg', quantityThreshold: null, promotionalPriceCents: 320_000, promotionEndsAt: '2000-01-01T00:00:00Z' },
      { ...product, id: 'dated', name: 'Azúcar 1 kg', quantityThreshold: null, ...datedOffer },
      product,
      { ...product, id: 'threshold', name: 'Yerba 1 kg', quantityThreshold: { minimumQuantity: 7, unitPriceCents: 325_000 }, ...datedOffer },
      { ...product, id: 'bundle', name: 'Puré de tomate', quantityThreshold: null, quantityPrices: [{ quantity: 4, totalPriceCents: 1_280_000 }] },
    ], merchant, undefined, undefined, 6))
    expect(page).toBeDefined()
    const regular = signText(page!, 0)
    const dated = signText(page!, 1)
    const threshold = signText(page!, 2)
    const overlapping = signText(page!, 3)
    const pack = signText(page!, 4)

    expect(regular.map(entry => entry.value)).toEqual(expect.arrayContaining(['PRECIO POR UNIDAD', '$ 3.500,00']))
    expect(regular.map(entry => entry.value)).not.toContain('$ 3.200,00')
    expect(dated.map(entry => entry.value)).toEqual(expect.arrayContaining(['OFERTA POR UNIDAD', '$ 3.400,00', '$ 3.500,00']))
    expect(dated.some(entry => /unidades/i.test(entry.value))).toBe(false)
    expect(threshold.map(entry => entry.value)).toEqual(expect.arrayContaining(['OFERTA POR UNIDAD', '$ 3.500,00']))
    expect(findText(threshold, 'Desde 3 unidades').y).toBeLessThan(findText(threshold, '$ 3.330,00').y)
    expect(overlapping.map(entry => entry.value)).toEqual(expect.arrayContaining(['$ 3.500,00', '$ 3.400,00', 'PROMO POR UNIDAD']))
    expect(findText(overlapping, 'Desde 7 unidades').y).toBeLessThan(findText(overlapping, '$ 3.250,00').y)
    expect(pack.map(entry => entry.value)).toEqual(expect.arrayContaining(['OFERTA POR COMBO', 'PRECIO POR UNIDAD']))
    const packTotal = findText(pack, '$ 12.800,00')
    expect(findText(pack, '4 unidades').y).toBeLessThan(packTotal.y)
    expect(packTotal.size).toBeGreaterThan(findText(pack, '$ 3.500,00').size)
  })

  it('prints all 19 effective pack prices and the full long title at the same size', async () => {
    const packedProduct: ShelfSignProduct = {
      ...product,
      name: 'Café molido tostado con presentación especial para cafetería y surtido familiar 900 ml',
      quantityThreshold: null,
      promotionalPriceCents: 340_000,
      quantityPrices: Array.from({ length: 19 }, (_, index) => {
        const quantity = index + 2
        return { quantity, totalPriceCents: quantity * (250_000 - index * 1000) }
      }),
    }
    const [first, ...otherPages] = await Promise.all(([2, 3, 4, 6] as const).map(async capacity => {
      const [page] = await readPdf(await createShelfSignsPdf([packedProduct], merchant, undefined, undefined, capacity))
      return page
    }))
    expect(first).toBeDefined()
    for (const page of otherPages) {
      expect(page?.frames).toEqual(first?.frames)
      expect(page?.text).toEqual(first?.text)
    }

    const text = signText(first!, 0)
    const content = text.map(entry => entry.value).join(' ')
    expect(content).toContain(packedProduct.name)
    expect(content).toContain('$ 3.500,00')
    expect(content).toContain('$ 3.400,00')
    expect(content).toContain('OFERTA POR COMBO')
    const hero = findText(text, '$ 5.000,00')
    expect(findText(text, '2 unidades').y).toBeLessThan(hero.y)
    for (const { totalPriceCents } of packedProduct.quantityPrices) {
      const amount = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2 }).format(totalPriceCents / 100)
      expect(content).toContain(amount)
    }
  })

  it('uses the merchant name if the logo is missing and skips missing or invalid photos', async () => {
    const logoPath = 'logo.png'
    const logoImage = Uint8Array.from(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK9sAAAAASUVORK5CYII=',
      'base64',
    )).buffer
    vi.mocked(loadPdfImage).mockImplementation(async path => path === logoPath ? logoImage : new Uint8Array(1).buffer)

    const [withLogo] = await readPdf(await createShelfSignsPdf([
      product,
      { ...product, id: 'photo-error', imagePath: 'photo.jpg' },
    ], { ...merchant, logoPath }))
    const [withoutLogo] = await readPdf(await createShelfSignsPdf([product], { ...merchant, logoPath: 'missing-logo.png' }))

    expect(withLogo?.imageCount).toBe(2)
    expect(withLogo?.text.map(entry => entry.value)).not.toContain(merchant.tradeName)
    expect(withoutLogo?.imageCount).toBe(0)
    expect(withoutLogo?.text.map(entry => entry.value)).toContain(merchant.tradeName)
    const renderedText = [withLogo, withoutLogo].flatMap(page => page?.text.map(entry => entry.value) ?? []).join(' ')
    expect(renderedText).not.toMatch(/sin foto/i)
  })
})
