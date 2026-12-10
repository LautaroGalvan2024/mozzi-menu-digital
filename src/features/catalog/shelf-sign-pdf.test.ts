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
    return { size: [page.getWidth(), page.getHeight()], content, guides: [...content.matchAll(/\[3 3\] 0 d/g)].length }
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
    expect(pages.map(page => page.guides)).toEqual([2, 1])
    expect(pages[0]?.content).toContain(encoded('Desde 3 unidades'))
    expect(pages[0]?.content).toContain(encoded('3.330,00'))
    expect(pages[0]?.content).toContain(encoded('3.500,00'))
    expect(pages[1]?.content).toContain(encoded('PRECIO TOTAL'))
  })

  it.each([3, 4] as const)('prints %d signs per A4 sheet without adding empty signs or dropping products', async density => {
    const products = Array.from({ length: density + 1 }, (_, index) => ({
      ...product, id: String(index), name: `Producto número ${index + 1}`,
    }))
    const pages = await readPdf(await createShelfSignsPdf(products, merchant, undefined, undefined, density))

    expect(pages.map(page => page.size)).toEqual([PageSizes.A4, PageSizes.A4])
    expect(pages.map(page => page.guides)).toEqual([density, 1])
    for (const [index, entry] of products.entries()) {
      const name = encoded(entry.name)
      expect(pages[Math.floor(index / density)]?.content).toContain(name)
      expect(pages.map(page => page.content).join('').split(name)).toHaveLength(2)
    }
  })

  it('preserves base price, unit discount and applicable bundle prices at four per sheet', async () => {
    const packedProduct: ShelfSignProduct = {
      ...product,
      quantityThreshold: null,
      promotionalPriceCents: 340_000,
      quantityPrices: Array.from({ length: 19 }, (_, index) => {
        const quantity = index + 2
        return { quantity, totalPriceCents: quantity * (250_000 - index * 1000) }
      }),
    }
    const [page] = await readPdf(await createShelfSignsPdf([packedProduct], merchant, undefined, undefined, 4))

    expect(page?.content).toContain(encoded('3.500,00'))
    expect(page?.content).toContain(encoded('3.400,00'))
    expect(page?.content).toContain(encoded('2 unidades · PRECIO TOTAL'))
    expect(page?.content).toContain(encoded('PRECIO TOTAL'))
    for (const { totalPriceCents } of packedProduct.quantityPrices) {
      const amount = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2 }).format(totalPriceCents / 100)
      expect(page?.content).toContain(encoded(amount))
    }
  })
})
