import { PageSizes, PDFDocument, StandardFonts, grayscale, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { formatMoney } from '../../lib/money'
import { encodablePdfText, loadPdfImage, wrapPdfText } from '../../lib/pdf'
import { shelfSignPrices, type ShelfSignProduct } from './shelf-sign-pricing'

type ShelfSignMerchant = {
  tradeName: string
  logoPath: string | null
  currencyCode: string
  locale: string
}

type Box = { x: number; y: number; width: number; height: number }
type Fonts = { regular: PDFFont; bold: PDFFont }

const PAGE_MARGIN = 24
const CUT_GAP = 20
const FRAME_INSET = 8
const INNER_PADDING = 16
const SIGNS_PER_PAGE = 2
const INK = grayscale(0.05)
const RULE = grayscale(0.64)

function fittedLine(
  page: PDFPage, value: string, font: PDFFont, x: number, y: number, width: number, maxSize: number,
  align: 'left' | 'center' | 'right' = 'left',
) {
  const text = encodablePdfText(value, font).trim()
  const measured = font.widthOfTextAtSize(text, maxSize)
  if (!measured) return
  const size = maxSize * Math.min(1, width / measured)
  const remaining = width - font.widthOfTextAtSize(text, size)
  const offset = align === 'right' ? remaining : align === 'center' ? remaining / 2 : 0
  page.drawText(text, { x: x + offset, y, size, font, color: INK })
}

function titleBlock(page: PDFPage, text: string, font: PDFFont, box: Box, maxSize: number, centered = false) {
  let size = maxSize
  let lines = wrapPdfText(text, font, size, box.width, Infinity)
  while (size > 8 && lines.length * (size + 3) > box.height) {
    size -= 1
    lines = wrapPdfText(text, font, size, box.width, Infinity)
  }
  const step = size + 3
  const maxLines = Math.floor(box.height / step)
  lines = wrapPdfText(text, font, size, box.width, maxLines)
  const topBaseline = box.y + (box.height + (lines.length - 1) * step - font.heightAtSize(size)) / 2
  lines.forEach((line, index) => fittedLine(page, line, font, box.x, topBaseline - index * step, box.width, size, centered ? 'center' : 'left'))
}

function drawImage(page: PDFPage, image: PDFImage, box: Box) {
  const fitted = image.scaleToFit(box.width, box.height)
  page.drawImage(image, {
    ...fitted,
    x: box.x + (box.width - fitted.width) / 2,
    y: box.y + (box.height - fitted.height) / 2,
  })
}

function horizontalRule(page: PDFPage, x: number, y: number, width: number) {
  page.drawLine({ start: { x, y }, end: { x: x + width, y }, color: RULE, thickness: 0.7 })
}

function drawPrices(
  page: PDFPage, product: ShelfSignProduct, merchant: ShelfSignMerchant, now: Date, fonts: Fonts, box: Box,
) {
  const { normalPriceCents, currentUnitPriceCents, threshold, bundles } = shelfSignPrices(product, now)
  const money = (amount: number) => formatMoney(amount, merchant.currencyCode, merchant.locale)
  const unitOffer = currentUnitPriceCents < normalPriceCents
  const bundle = threshold ? undefined : bundles[0]
  const quantityOffer = Boolean(threshold || bundle)
  const offerRows: { label: string; price: number }[] = []
  if (quantityOffer || unitOffer) offerRows.push({ label: 'Precio normal', price: normalPriceCents })
  if (quantityOffer && unitOffer) offerRows.push({ label: 'Promo por unidad', price: currentUnitPriceCents })

  let heroTop = box.y + box.height
  for (const row of offerRows) {
    const rowY = heroTop - 28
    fittedLine(page, row.label, fonts.regular, box.x, rowY, box.width * 0.48, 17)
    fittedLine(page, money(row.price), fonts.bold, box.x + box.width * 0.5, rowY, box.width * 0.5, 27, 'right')
    heroTop -= 36
  }
  if (offerRows.length) horizontalRule(page, box.x, heroTop, box.width)

  const additional = threshold ? [] : bundles.slice(1)
  const columns = additional.length > 12 ? 3 : additional.length > 5 ? 2 : 1
  const rowHeight = additional.length > 10 ? 14 : 19
  const detailsHeight = additional.length ? Math.ceil(additional.length / columns) * rowHeight + 8 : 0
  const heroBottom = box.y + detailsHeight
  const heroHeight = heroTop - heroBottom
  const condition = threshold
    ? `Desde ${threshold.minimumQuantity} unidades`
    : bundle ? `${bundle.quantity} unidades por` : unitOffer ? 'Precio promocional' : 'Precio normal'
  const price = threshold?.unitPriceCents ?? bundle?.totalPriceCents ?? (unitOffer ? currentUnitPriceCents : normalPriceCents)
  const conditionSize = Math.min(27, heroHeight * 0.16)
  fittedLine(page, condition, fonts.bold, box.x, heroBottom + heroHeight * 0.75, box.width, conditionSize, 'center')
  fittedLine(page, money(price), fonts.bold, box.x, heroBottom + heroHeight * 0.38, box.width, Math.min(72, heroHeight * 0.40), 'center')
  fittedLine(page, bundle ? 'PRECIO TOTAL' : 'POR UNIDAD', fonts.bold,
    box.x, heroBottom + heroHeight * 0.13, box.width, Math.min(21, heroHeight * 0.12), 'center')

  if (additional.length) horizontalRule(page, box.x, heroBottom, box.width)
  const columnGap = 12
  const columnWidth = (box.width - (columns - 1) * columnGap) / columns
  additional.forEach((offer, index) => {
    const column = index % columns
    fittedLine(page, `${offer.quantity} unidades por ${money(offer.totalPriceCents)}`, fonts.bold,
      box.x + column * (columnWidth + columnGap), heroBottom - 13 - Math.floor(index / columns) * rowHeight,
      columnWidth, columns === 1 ? 15 : 12, 'left')
  })
}

function drawSign(page: PDFPage, slot: number, product: ShelfSignProduct, merchant: ShelfSignMerchant,
  now: Date, fonts: Fonts, logo: PDFImage | null, photo: PDFImage | null,
) {
  const width = page.getWidth() - PAGE_MARGIN * 2
  const height = (page.getHeight() - PAGE_MARGIN * 2 - CUT_GAP) / SIGNS_PER_PAGE
  const top = page.getHeight() - PAGE_MARGIN - slot * (height + CUT_GAP)
  page.drawRectangle({
    x: PAGE_MARGIN, y: top - height, width, height, borderWidth: 0.65,
    borderDashArray: [3, 3], borderColor: grayscale(0.35),
  })
  const frameX = PAGE_MARGIN + FRAME_INSET
  const frameY = top - height + FRAME_INSET
  const frameWidth = width - FRAME_INSET * 2
  const frameHeight = height - FRAME_INSET * 2
  const frameTop = frameY + frameHeight
  page.drawRectangle({ x: frameX, y: frameY, width: frameWidth, height: frameHeight, borderWidth: 1.2, borderColor: INK })

  const contentX = frameX + INNER_PADDING
  const contentWidth = frameWidth - INNER_PADDING * 2
  const headerBottom = frameTop - 87
  const brandWidth = logo ? 69 : 105
  const brandBox = { x: contentX + contentWidth - brandWidth, y: headerBottom + 9, width: brandWidth, height: 68 }
  const nameBox = { x: contentX, y: brandBox.y, width: contentWidth - brandWidth - 14, height: brandBox.height }
  titleBlock(page, product.name, fonts.bold, nameBox, 33)
  if (logo) drawImage(page, logo, brandBox)
  else titleBlock(page, merchant.tradeName, fonts.bold, brandBox, 15, true)
  horizontalRule(page, contentX, headerBottom, contentWidth)

  const bodyY = frameY + 15
  const bodyHeight = headerBottom - bodyY - 10
  const photoWidth = 144
  const photoBox = { x: contentX, y: bodyY + 2, width: photoWidth - 12, height: bodyHeight - 4 }
  if (photo) drawImage(page, photo, photoBox)
  else fittedLine(page, 'Sin foto', fonts.regular, photoBox.x, photoBox.y + photoBox.height / 2, photoBox.width, 13, 'center')

  const dividerX = contentX + photoWidth
  page.drawLine({ start: { x: dividerX, y: bodyY }, end: { x: dividerX, y: bodyY + bodyHeight }, thickness: 0.65, color: RULE })
  drawPrices(page, product, merchant, now, fonts, {
    x: dividerX + 15, y: bodyY, width: contentWidth - photoWidth - 15, height: bodyHeight,
  })
}

export async function createShelfSignsPdf(
  products: readonly ShelfSignProduct[], merchant: ShelfSignMerchant,
  onProgress?: (current: number, total: number) => void, signal?: AbortSignal,
): Promise<Blob> {
  signal?.throwIfAborted()
  if (!products.length) throw new Error('Seleccioná al menos un producto para imprimir.')
  const now = new Date()
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Carteles de góndola - ${merchant.tradeName}`)
  pdf.setAuthor(merchant.tradeName)
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
  const logoBytes = await loadPdfImage(merchant.logoPath, { variant: 1, fallbackToOriginal: true, signal })
  signal?.throwIfAborted()
  const logo = logoBytes ? await pdf.embedPng(logoBytes).catch(() => null) : null
  const images = new Map<string, Promise<PDFImage | null>>()

  function imageFor(path: string | null) {
    if (!path) return Promise.resolve(null)
    const existing = images.get(path)
    if (existing) return existing
    const image = loadPdfImage(path, {
      variant: 1, maxDimension: 1000, type: 'image/jpeg', fallbackToOriginal: true, signal,
    })
      .then(bytes => bytes ? pdf.embedJpg(bytes).catch(() => null) : null)
    images.set(path, image)
    return image
  }

  for (let index = 0; index < products.length; index += SIGNS_PER_PAGE) {
    signal?.throwIfAborted()
    const pair = products.slice(index, index + SIGNS_PER_PAGE)
    const photos = await Promise.all(pair.map(product => imageFor(product.imagePath)))
    signal?.throwIfAborted()
    const page = pdf.addPage(PageSizes.A4)
    pair.forEach((product, slot) => drawSign(page, slot, product, merchant, now, fonts, logo, photos[slot] ?? null))
    onProgress?.(index + pair.length, products.length)
  }
  signal?.throwIfAborted()
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' })
}
