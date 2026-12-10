import { decodePDFRawStream, PageSizes, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { createShelfSignsPdf } from './shelf-sign-pdf'
import type { ShelfSignProduct } from './shelf-sign-pricing'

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

function encoded(value: string) {
  return Buffer.from(value, 'latin1').toString('hex').toUpperCase()
}

function readFrames(content: string) {
  // pdf-lib draws each rectangle from the local origin after a translation.
  const rectangle = /(\[(?:3 3)?\]) 0 d\n1 0 0 1 ([\d.]+) ([\d.]+) cm\n(?:1 0 0 1 0 0 cm\n){2}0 0 m\n0 ([\d.]+) l\n([\d.]+) [\d.]+ l/g
  return Array.from(content.matchAll(rectangle), ([, dash, x, y, height, width]) => ({
    guide: dash === '[3 3]',
    bounds: [Number(x), Number(y), Number(width), Number(height)],
  }))
}

function expectedFrames(count: number) {
  // Geometry of the four-slot A4 template, in PDF points.
  const slotPitch = 201.9725
  return Array.from({ length: count }, (_, slot) => [
    { guide: true, bounds: [24, expect.closeTo(629.9175 - slot * slotPitch, 7), 547.28, 187.9725] },
    { guide: false, bounds: [
      expect.closeTo(29.575868542, 7), expect.closeTo(635.493368542 - slot * slotPitch, 7),
      expect.closeTo(536.128262917, 7), expect.closeTo(176.820762917, 7),
    ] },
  ]).flat()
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
    return { size: [page.getWidth(), page.getHeight()], content, frames: readFrames(content) }
  })
}

describe('shelf sign PDF', () => {
  it('prints two complete crop guides on the first A4 sheet and one on the last', async () => {
    const blob = await createShelfSignsPdf([
      product,
      { ...product, id: 'flour', name: 'Harina de trigo 1 kg', quantityThreshold: null },
      { ...product, id: 'oil-pack', quantityThreshold: null, quantityPrices: [{ quantity: 3, totalPriceCents: 999_000 }] },
    ], merchant)

    const pages = await readPdf(blob)
    expect(pages.map(page => page.size)).toEqual([PageSizes.A4, PageSizes.A4])
    expect(pages.map(page => page.frames)).toEqual([expectedFrames(2), expectedFrames(1)])
    expect(pages[0]?.content).toContain(encoded('Desde 3 unidades'))
    expect(pages[0]?.content).toContain(encoded('3.330,00'))
    expect(pages[0]?.content).toContain(encoded('3.500,00'))
    expect(pages[1]?.content).toContain(encoded('PRECIO TOTAL'))
  })

  it.each([
    { capacity: 2, filled: [1] },
    { capacity: 2, filled: [2, 2, 1] },
    { capacity: 3, filled: [2] },
    { capacity: 3, filled: [3, 2] },
    { capacity: 4, filled: [3] },
    { capacity: 4, filled: [4] },
    { capacity: 4, filled: [4, 1] },
  ] as const)('keeps the four-slot frame bounds at capacity $capacity with $filled signs on each sheet',
    async ({ capacity, filled }) => {
      const products = Array.from({ length: filled.reduce<number>((sum, count) => sum + count, 0) }, (_, index) => ({
        ...product, id: String(index), name: `Producto número ${index + 1}`,
      }))
      const pages = await readPdf(await createShelfSignsPdf(products, merchant, undefined, undefined, capacity))

      expect(pages.map(page => page.size)).toEqual(filled.map(() => PageSizes.A4))
      expect(pages.map(page => page.frames)).toEqual(filled.map(expectedFrames))
      for (const [index, entry] of products.entries()) {
        const name = encoded(entry.name)
        expect(pages[Math.floor(index / capacity)]?.content).toContain(name)
        expect(pages.map(page => page.content).join('').split(name)).toHaveLength(2)
      }
    },
  )

  it('preserves the same long title and dense promotional pricing at all capacities', async () => {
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
    const [small, medium, full] = await Promise.all(([2, 3, 4] as const).map(async capacity => {
      const [page] = await readPdf(await createShelfSignsPdf([packedProduct], merchant, undefined, undefined, capacity))
      return page
    }))
    expect(small?.content).toBe(full?.content)
    expect(medium?.content).toBe(full?.content)

    expect(full?.content).toContain(encoded('900 ml'))
    expect(full?.content).toContain(encoded('3.500,00'))
    expect(full?.content).toContain(encoded('3.400,00'))
    expect(full?.content).toContain(encoded('2 unidades · PRECIO TOTAL'))
    for (const { totalPriceCents } of packedProduct.quantityPrices) {
      const amount = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2 }).format(totalPriceCents / 100)
      expect(full?.content).toContain(encoded(amount))
    }
  })
})
