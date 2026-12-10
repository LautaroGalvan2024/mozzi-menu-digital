import { PageSizes, PDFDocument, StandardFonts, grayscale, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { formatMoney } from '../../lib/money'
import { encodablePdfText, loadPdfImage, wrapPdfText } from '../../lib/pdf'
import { shelfSignPrices, type ShelfSignProduct } from './shelf-sign-pricing'

export type ShelfSignDensity = 2 | 3 | 4

type ShelfSignMerchant = {
  tradeName: string
  logoPath: string | null
  currencyCode: string
  locale: string
}

type Box = { x: number; y: number; width: number; height: number }
type Fonts = { regular: PDFFont; bold: PDFFont }
type PriceRows = { label: string; price: number }[]

const PAGE_MARGIN = 24
const CUT_GAP = { 2: 20, 3: 16, 4: 14 } satisfies Record<ShelfSignDensity, number>
const FRAME_INSET = 8
const INNER_PADDING = 16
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

function priceDisplay({ normalPriceCents, currentUnitPriceCents, threshold, bundles }: ReturnType<typeof shelfSignPrices>) {
  const unitOffer = currentUnitPriceCents < normalPriceCents
  const bundle = threshold ? undefined : bundles[0]
  const quantityOffer = Boolean(threshold || bundle)
  const offerRows: PriceRows = []
  if (quantityOffer || unitOffer) offerRows.push({ label: 'Precio normal', price: normalPriceCents })
  if (quantityOffer && unitOffer) offerRows.push({ label: 'Promo por unidad', price: currentUnitPriceCents })

  const condition = threshold
    ? `Desde ${threshold.minimumQuantity} unidades`
    : bundle ? `${bundle.quantity} unidades por` : unitOffer ? 'Precio promocional' : 'Precio normal'
  const price = threshold?.unitPriceCents ?? bundle?.totalPriceCents ?? (unitOffer ? currentUnitPriceCents : normalPriceCents)
  const unit = bundle ? 'PRECIO TOTAL' : 'POR UNIDAD'
  const compactCondition = `${bundle ? `${bundle.quantity} unidades` : condition} · ${unit}`
  return { offerRows, condition, compactCondition, price, unit, additional: threshold ? [] : bundles.slice(1) }
}

function drawPrices(
  page: PDFPage, display: ReturnType<typeof priceDisplay>, money: (amount: number) => string, fonts: Fonts,
  box: Box, density: ShelfSignDensity,
) {
  const { offerRows, condition, compactCondition, price, unit } = display
  const compact = density !== 2
  let heroTop = box.y + box.height
  const rowWidth = compact && offerRows.length === 2 ? (box.width - 12) / 2 : box.width
  const rowHeight = density === 2 ? 36 : density === 3 ? 29 : 23
  const amountSize = density === 2 ? 27 : density === 3 ? 21 : 16
  offerRows.forEach((row, index) => {
    const rowX = compact && index === 1 ? box.x + rowWidth + 12 : box.x
    const rowY = heroTop - rowHeight + 8
    fittedLine(page, row.label, fonts.regular, rowX, rowY, rowWidth * 0.48, compact ? 12 : 17)
    fittedLine(page, money(row.price), fonts.bold, rowX + rowWidth * 0.5, rowY, rowWidth * 0.5, amountSize, 'right')
    if (!compact || index === offerRows.length - 1) heroTop -= rowHeight
  })
  if (offerRows.length) horizontalRule(page, box.x, heroTop, box.width)

  const heroHeight = heroTop - box.y
  if (compact && heroHeight < 82) {
    fittedLine(page, compactCondition, fonts.bold, box.x, box.y + heroHeight * 0.73, box.width,
      Math.min(17, heroHeight * 0.25), 'center')
    fittedLine(page, money(price), fonts.bold, box.x, box.y + heroHeight * 0.14, box.width,
      Math.min(54, heroHeight * 0.64), 'center')
    return
  }
  const conditionSize = Math.min(27, heroHeight * 0.16)
  fittedLine(page, condition, fonts.bold, box.x, box.y + heroHeight * 0.75, box.width, conditionSize, 'center')
  fittedLine(page, money(price), fonts.bold, box.x, box.y + heroHeight * 0.38, box.width, Math.min(72, heroHeight * 0.40), 'center')
  fittedLine(page, unit, fonts.bold,
    box.x, box.y + heroHeight * 0.13, box.width, Math.min(21, heroHeight * 0.12), 'center')
}

function additionalLayout(count: number, density: ShelfSignDensity) {
  const compact = density !== 2
  const columns = compact ? Math.max(1, Math.min(4, count)) : count > 12 ? 3 : count > 5 ? 2 : 1
  const rowHeight = compact ? density === 3 ? 13 : 11 : count > 10 ? 14 : 19
  const height = count ? Math.ceil(count / columns) * rowHeight + (compact ? 4 : 8) : 0
  return { columns, rowHeight, height }
}

function drawAdditionalPrices(
  page: PDFPage, additional: ReturnType<typeof priceDisplay>['additional'], money: (amount: number) => string,
  font: PDFFont, box: Box, density: ShelfSignDensity,
) {
  if (additional.length === 0) return
  const { columns, rowHeight } = additionalLayout(additional.length, density)
  const roof = box.y + box.height
  const compact = density !== 2
  const columnGap = 12
  const columnWidth = (box.width - (columns - 1) * columnGap) / columns
  horizontalRule(page, box.x, roof, box.width)
  additional.forEach((offer, index) => {
    const column = index % columns
    const description = compact && columns >= 3 ? 'u. por' : 'unidades por'
    const maxSize = compact ? Math.min(12, rowHeight - 1) : columns === 1 ? 15 : 12
    fittedLine(page, `${offer.quantity} ${description} ${money(offer.totalPriceCents)}`, font,
      box.x + column * (columnWidth + columnGap), roof - (compact ? rowHeight - 1 : 13) - Math.floor(index / columns) * rowHeight,
      columnWidth, maxSize, 'left')
  })
}

function drawSign(page: PDFPage, slot: number, product: ShelfSignProduct, merchant: ShelfSignMerchant,
  now: Date, fonts: Fonts, logo: PDFImage | null, photo: PDFImage | null, density: ShelfSignDensity,
) {
  const gap = CUT_GAP[density]
  const width = page.getWidth() - PAGE_MARGIN * 2
  const height = (page.getHeight() - PAGE_MARGIN * 2 - gap * (density - 1)) / density
  const top = page.getHeight() - PAGE_MARGIN - slot * (height + gap)
  const heightScale = height / ((page.getHeight() - PAGE_MARGIN * 2 - CUT_GAP[2]) / 2)
  const sizeScale = Math.sqrt(heightScale)
  const inset = FRAME_INSET * sizeScale
  const padding = INNER_PADDING * sizeScale
  page.drawRectangle({
    x: PAGE_MARGIN, y: top - height, width, height, borderWidth: 0.65,
    borderDashArray: [3, 3], borderColor: grayscale(0.35),
  })
  const frameX = PAGE_MARGIN + inset
  const frameY = top - height + inset
  const frameWidth = width - inset * 2
  const frameHeight = height - inset * 2
  const frameTop = frameY + frameHeight
  page.drawRectangle({ x: frameX, y: frameY, width: frameWidth, height: frameHeight, borderWidth: 1.2, borderColor: INK })

  const contentX = frameX + padding
  const contentWidth = frameWidth - padding * 2
  const headerBottom = frameTop - 87 * heightScale
  const brandWidth = logo ? 69 * heightScale : 105 * sizeScale
  const brandBox = { x: contentX + contentWidth - brandWidth, y: headerBottom + 9 * heightScale, width: brandWidth, height: 68 * heightScale }
  const nameBox = { x: contentX, y: brandBox.y, width: contentWidth - brandWidth - 14 * sizeScale, height: brandBox.height }
  titleBlock(page, product.name, fonts.bold, nameBox, 33 * sizeScale)
  if (logo) drawImage(page, logo, brandBox)
  else titleBlock(page, merchant.tradeName, fonts.bold, brandBox, 15 * sizeScale, true)
  horizontalRule(page, contentX, headerBottom, contentWidth)

  const display = priceDisplay(shelfSignPrices(product, now))
  const money = (amount: number) => formatMoney(amount, merchant.currencyCode, merchant.locale)
  const detailHeight = additionalLayout(display.additional.length, density).height
  const priceInset = 15 * sizeScale
  const bodyY = frameY + priceInset
  const contentY = density === 2 ? bodyY : bodyY + detailHeight
  const bodyHeight = headerBottom - contentY - 10 * sizeScale
  const photoWidth = 144 * (0.6 + 0.4 * heightScale)
  const photoBox = { x: contentX, y: contentY + 2, width: photoWidth - 12, height: bodyHeight - 4 }
  if (photo) drawImage(page, photo, photoBox)
  else fittedLine(page, 'Sin foto', fonts.regular, photoBox.x, photoBox.y + photoBox.height / 2, photoBox.width, 13 * sizeScale, 'center')

  const dividerX = contentX + photoWidth
  page.drawLine({ start: { x: dividerX, y: contentY }, end: { x: dividerX, y: contentY + bodyHeight }, thickness: 0.65, color: RULE })
  const priceX = dividerX + priceInset
  const priceWidth = contentWidth - photoWidth - priceInset
  const priceY = bodyY + detailHeight
  drawPrices(page, display, money, fonts, {
    x: priceX, y: priceY, width: priceWidth, height: headerBottom - 10 * sizeScale - priceY,
  }, density)
  drawAdditionalPrices(page, display.additional, money, fonts.bold, {
    x: density === 2 ? priceX : contentX,
    y: bodyY,
    width: density === 2 ? priceWidth : contentWidth,
    height: detailHeight,
  }, density)
}

export async function createShelfSignsPdf(
  products: readonly ShelfSignProduct[], merchant: ShelfSignMerchant,
  onProgress?: (current: number, total: number) => void, signal?: AbortSignal,
  productsPerPage: ShelfSignDensity = 2,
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

  for (let index = 0; index < products.length; index += productsPerPage) {
    signal?.throwIfAborted()
    const sheet = products.slice(index, index + productsPerPage)
    const photos = await Promise.all(sheet.map(product => imageFor(product.imagePath)))
    signal?.throwIfAborted()
    const page = pdf.addPage(PageSizes.A4)
    sheet.forEach((product, slot) => drawSign(page, slot, product, merchant, now, fonts, logo, photos[slot] ?? null, productsPerPage))
    onProgress?.(index + sheet.length, products.length)
  }
  signal?.throwIfAborted()
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' })
}
