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

describe('shelf sign PDF', () => {
  it('prints two complete crop guides on the first A4 sheet and one on the last', async () => {
    const blob = await createShelfSignsPdf([
      product,
      { ...product, id: 'flour', name: 'Harina de trigo 1 kg', quantityThreshold: null },
      { ...product, id: 'oil-pack', quantityThreshold: null, quantityPrices: [{ quantity: 3, totalPriceCents: 999_000 }] },
    ], merchant)

    const pdf = await PDFDocument.load(await readBlob(blob))
    expect(pdf.getPages().map(page => [page.getWidth(), page.getHeight()])).toEqual([PageSizes.A4, PageSizes.A4])
    const content = pdf.getPages().map(page => {
      const streams = page.node.Contents()
      if (!(streams instanceof PDFArray)) throw new Error('Sin contenido de impresión')
      return streams.asArray().map(ref => {
        const stream = pdf.context.lookup(ref)
        if (!(stream instanceof PDFRawStream)) throw new Error('Contenido de impresión inválido')
        return new TextDecoder().decode(decodePDFRawStream(stream).decode())
      }).join('\n')
    })
    expect(content.map(page => [...page.matchAll(/\[3 3\] 0 d/g)].length)).toEqual([2, 1])
    expect(content[0]).toContain(Buffer.from('Desde 3 unidades', 'latin1').toString('hex').toUpperCase())
    expect(content[0]).toContain(Buffer.from('3.330,00', 'latin1').toString('hex').toUpperCase())
    expect(content[0]).toContain(Buffer.from('3.500,00', 'latin1').toString('hex').toUpperCase())
    expect(content[1]).toContain(Buffer.from('PRECIO TOTAL', 'latin1').toString('hex').toUpperCase())
  })
})
