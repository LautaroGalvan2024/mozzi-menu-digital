import { PageSizes, PDFDocument, PrintScaling, StandardFonts, grayscale, rgb, type Color, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { formatMoney } from '../../lib/money'
import { encodablePdfText, loadPdfImage, wrapPdfText } from '../../lib/pdf'
import { shelfSignPrices, type ShelfSignProduct } from './shelf-sign-pricing'

export type ShelfSignDensity = 2 | 3 | 4 | 6

type ShelfSignMerchant = {
  tradeName: string
  logoPath: string | null
  currencyCode: string
  locale: string
}

type Box = { x: number; y: number; width: number; height: number }
type Fonts = { regular: PDFFont; bold: PDFFont }
type Price = { amount: number; label: string; condition?: string }

const mm = (value: number) => value * 72 / 25.4
const CUT_WIDTH = mm(96.5)
const CUT_HEIGHT = mm(85)
const FRAME_INSET = mm(1.4)
const CONTENT_INSET = FRAME_INSET + mm(3)
const ADDITIONAL_PRICE_ROW_HEIGHT = 9.5
const INK = grayscale(0.05)
const SECONDARY_INK = grayscale(0.28)
const RULE = grayscale(0.84)
const OFFER_INK = rgb(0.52, 0.19, 0.08)
const OFFER_BACKGROUND = rgb(1, 0.95, 0.91)

function fittedLine(
  page: PDFPage, value: string, font: PDFFont, x: number, y: number, width: number, maxSize: number,
  align: 'left' | 'center' | 'right' = 'left', color: Color = INK,
) {
  const text = encodablePdfText(value, font).trim()
  const measured = font.widthOfTextAtSize(text, maxSize)
  if (!measured) return
  const size = maxSize * Math.min(1, width / measured)
  const remaining = width - font.widthOfTextAtSize(text, size)
  const offset = align === 'right' ? remaining : align === 'center' ? remaining / 2 : 0
  page.drawText(text, { x: x + offset, y, size, font, color })
}

function titleBlock(page: PDFPage, text: string, font: PDFFont, box: Box, maxSize: number) {
  let size = maxSize
  let lines = wrapPdfText(text, font, size, box.width, Infinity)
  while (size > 7 && lines.length * (size + 2.5) > box.height) {
    size -= 0.5
    lines = wrapPdfText(text, font, size, box.width, Infinity)
  }
  const step = size + 2.5
  const maxLines = Math.floor(box.height / step)
  lines = wrapPdfText(text, font, size, box.width, maxLines)
  const topBaseline = box.y + (box.height + (lines.length - 1) * step - font.heightAtSize(size)) / 2
  lines.forEach((line, index) => fittedLine(page, line, font, box.x, topBaseline - index * step, box.width, size))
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
  const unitPromo = currentUnitPriceCents < normalPriceCents ? currentUnitPriceCents : null
  const bundle = threshold ? undefined : bundles[0]
  const normal = { label: 'PRECIO POR UNIDAD', amount: normalPriceCents }
  let offer: Price | undefined
  if (threshold) offer = { label: 'OFERTA POR UNIDAD', amount: threshold.unitPriceCents, condition: `Desde ${threshold.minimumQuantity} unidades` }
  else if (bundle) offer = { label: 'OFERTA POR COMBO', amount: bundle.totalPriceCents, condition: `${bundle.quantity} unidades` }
  else if (unitPromo !== null) offer = { label: 'OFERTA POR UNIDAD', amount: unitPromo }
  return { normal, offer, unitPromo: threshold || bundle ? unitPromo : null, additional: bundles.slice(1) }
}

function drawPriceBlock(page: PDFPage, price: Price, currency: string, font: PDFFont, box: Box, maxSize: number, highlight = false) {
  const color = highlight ? OFFER_INK : INK
  const textX = box.x + 7
  const textWidth = box.width - 14
  const labelY = box.y + box.height * 0.80
  const amountY = box.y + box.height * 0.38
  if (highlight) page.drawRectangle({ ...box, color: OFFER_BACKGROUND })
  fittedLine(page, price.label, font, textX, labelY, textWidth, Math.min(10, box.height * 0.19), 'center',
    highlight ? OFFER_INK : SECONDARY_INK)
  fittedLine(page, currency, font, textX, amountY, textWidth, Math.min(maxSize, box.height * 0.49), 'center', color)
  if (price.condition) {
    fittedLine(page, price.condition, font, textX, box.y + box.height * 0.15, textWidth,
      Math.min(11, box.height * 0.20), 'center', color)
  }
}

function additionalLayout(count: number) {
  const columns = Math.max(1, Math.min(4, count))
  const height = count ? Math.ceil(count / columns) * ADDITIONAL_PRICE_ROW_HEIGHT + 3 : 0
  return { columns, height }
}

function drawAdditionalPrices(
  page: PDFPage, additional: ReturnType<typeof priceDisplay>['additional'], money: (amount: number) => string,
  font: PDFFont, box: Box, columns: number,
) {
  if (additional.length === 0) return
  const roof = box.y + box.height
  const rowHeight = ADDITIONAL_PRICE_ROW_HEIGHT
  const columnGap = 6
  const columnWidth = (box.width - (columns - 1) * columnGap) / columns
  const description = columns >= 3 ? 'u. por' : 'unidades por'
  horizontalRule(page, box.x, roof, box.width)
  additional.forEach((offer, index) => {
    const column = index % columns
    fittedLine(page, `${offer.quantity} ${description} ${money(offer.totalPriceCents)}`, font,
      box.x + column * (columnWidth + columnGap), roof - (rowHeight - 1) - Math.floor(index / columns) * rowHeight,
      columnWidth, 8)
  })
}

function drawSign(page: PDFPage, slot: number, product: ShelfSignProduct, merchant: ShelfSignMerchant,
  now: Date, fonts: Fonts, logo: PDFImage | null, photo: PDFImage | null,
) {
  const x = mm(slot % 2 === 0 ? 6 : 107.5)
  const top = page.getHeight() - mm(13 + 89.5 * Math.floor(slot / 2))
  const y = top - CUT_HEIGHT
  page.drawRectangle({
    x, y, width: CUT_WIDTH, height: CUT_HEIGHT, borderWidth: 0.5,
    borderDashArray: [3, 3], borderColor: grayscale(0.35),
  })
  page.drawRectangle({
    x: x + FRAME_INSET, y: y + FRAME_INSET, width: CUT_WIDTH - FRAME_INSET * 2,
    height: CUT_HEIGHT - FRAME_INSET * 2, borderWidth: 0.55, borderColor: grayscale(0.76),
  })
  const contentX = x + CONTENT_INSET
  const contentWidth = CUT_WIDTH - CONTENT_INSET * 2
  const contentBottom = y + CONTENT_INSET
  const contentTop = top - CONTENT_INSET
  const display = priceDisplay(shelfSignPrices(product, now))
  const money = (amount: number) => formatMoney(amount, merchant.currencyCode, merchant.locale)
  const details = additionalLayout(display.additional.length)
  const unitPromoHeight = display.unitPromo === null ? 0 : 16
  const footerHeight = details.height + unitPromoHeight
  // Dense combo schedules share the card's height with the title and photo.
  const headingHeight = mm(39) - Math.min(mm(6), Math.max(0, footerHeight - 16))
  const headingBottom = contentTop - headingHeight
  const photoWidth = photo ? mm(32) : 0
  if (photo) drawImage(page, photo, { x: contentX, y: headingBottom, width: photoWidth, height: headingHeight })

  const nameOffset = photo ? photoWidth + mm(4) : 0
  const nameWidth = contentWidth - nameOffset
  const logoSize = mm(13.5)
  const brandHeight = logo ? logoSize : 12
  if (logo) drawImage(page, logo, { x: contentX + contentWidth - logoSize, y: contentTop - logoSize, width: logoSize, height: logoSize })
  else fittedLine(page, merchant.tradeName, fonts.regular, contentX + nameOffset, contentTop - 8, nameWidth, 8, 'right', SECONDARY_INK)
  titleBlock(page, product.name, fonts.bold, {
    x: contentX + nameOffset, y: headingBottom, width: nameWidth, height: headingHeight - brandHeight - 3,
  }, 19)

  const separatorY = headingBottom - 6
  horizontalRule(page, contentX, separatorY, contentWidth)
  const priceY = contentBottom + footerHeight
  const priceHeight = separatorY - priceY - 6
  const gap = 8
  const normalWidth = display.offer ? (contentWidth - gap) * 0.44 : contentWidth
  drawPriceBlock(page, display.normal, money(display.normal.amount), fonts.bold,
    { x: contentX, y: priceY, width: normalWidth, height: priceHeight }, display.offer ? 24 : 42)
  if (display.offer) {
    drawPriceBlock(page, display.offer, money(display.offer.amount), fonts.bold, {
      x: contentX + normalWidth + gap, y: priceY, width: contentWidth - normalWidth - gap, height: priceHeight,
    }, 35, true)
  }
  if (display.unitPromo !== null) {
    const promoY = contentBottom + details.height + 5
    fittedLine(page, 'PROMO POR UNIDAD', fonts.bold, contentX, promoY, contentWidth * 0.56, 8, 'left', SECONDARY_INK)
    fittedLine(page, money(display.unitPromo), fonts.bold, contentX + contentWidth * 0.58, promoY, contentWidth * 0.42, 10, 'right')
  }
  drawAdditionalPrices(page, display.additional, money, fonts.bold,
    { x: contentX, y: contentBottom, width: contentWidth, height: details.height }, details.columns)
}

export async function createShelfSignsPdf(
  products: readonly ShelfSignProduct[], merchant: ShelfSignMerchant,
  onProgress?: (current: number, total: number) => void, signal?: AbortSignal,
  productsPerPage: ShelfSignDensity = 6,
): Promise<Blob> {
  signal?.throwIfAborted()
  if (!products.length) throw new Error('Seleccioná al menos un producto para imprimir.')
  const now = new Date()
  const pdf = await PDFDocument.create()
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  pdf.setTitle(`Carteles de góndola - ${merchant.tradeName}`)
  pdf.setAuthor(merchant.tradeName)
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
  const logoBytes = await loadPdfImage(merchant.logoPath, {
    variant: 1, fallbackToAvailable: true, retryWithCacheReload: true, signal,
  })
  signal?.throwIfAborted()
  const logo = logoBytes ? await pdf.embedPng(logoBytes).catch(() => null) : null
  const images = new Map<string, Promise<PDFImage | null>>()

  function imageFor(path: string | null) {
    if (!path) return Promise.resolve(null)
    const existing = images.get(path)
    if (existing) return existing
    const image = loadPdfImage(path, {
      variant: 1, maxDimension: 1000, maxBytes: 15 * 1024 * 1024, type: 'image/jpeg',
      fallbackToAvailable: true, retryWithCacheReload: true, signal,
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
    sheet.forEach((product, slot) => drawSign(page, slot, product, merchant, now, fonts, logo, photos[slot] ?? null))
    onProgress?.(index + sheet.length, products.length)
  }
  signal?.throwIfAborted()
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' })
}
