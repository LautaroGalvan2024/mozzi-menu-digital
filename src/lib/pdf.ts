import type { PDFFont } from 'pdf-lib'
import { assetVariantPaths } from './images/responsive'
import { publicAssetUrl } from './supabase/public-assets'

export function encodablePdfText(value: string, font: PDFFont) {
  return [...value.replace(/\s+/g, ' ')].map(character => {
    try {
      font.encodeText(character)
      return character
    } catch {
      return '?'
    }
  }).join('')
}

export function wrapPdfText(value: string, font: PDFFont, size: number, width: number, maxLines: number) {
  const lines: string[] = []
  let line = ''
  for (const word of encodablePdfText(value, font).trim().split(' ')) {
    const candidate = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate
      continue
    }
    if (line) {
      lines.push(line)
      line = ''
    }
    for (const character of word) {
      if (font.widthOfTextAtSize(line + character, size) > width && line) {
        lines.push(line)
        line = ''
      }
      line += character
    }
  }
  if (line) lines.push(line.trim())
  if (lines.length > maxLines) {
    lines.length = maxLines
    lines[maxLines - 1] = `${lines[maxLines - 1]!.slice(0, -3)}...`
  }
  return lines
}

export async function loadPdfImage(
  path: string | null,
  {
    maxDimension = 500, maxBytes = 1024 * 1024, variant = 0, type = 'image/png',
    fallbackToAvailable = false, retryWithCacheReload = false, signal,
  }: {
    maxDimension?: number
    maxBytes?: number
    variant?: number
    type?: 'image/png' | 'image/jpeg'
    fallbackToAvailable?: boolean
    retryWithCacheReload?: boolean
    signal?: AbortSignal | undefined
  } = {},
): Promise<ArrayBuffer | null> {
  if (!path || signal?.aborted) return null
  const variants = assetVariantPaths(path)
  const preferred = variants[variant] ?? path
  const candidates = fallbackToAvailable ? new Set([preferred, path, ...variants]) : [preferred]
  for (const candidate of candidates) {
    if (signal?.aborted) break
    const image = await rasterizePdfImage(candidate, maxDimension, maxBytes, type, retryWithCacheReload, signal)
    if (image) return image
  }
  return null
}

async function fetchPdfImage(url: string, signal: AbortSignal, retryWithCacheReload: boolean) {
  const request: RequestInit = { signal, credentials: 'omit' }
  try {
    return await fetch(url, request)
  } catch (error) {
    if (!retryWithCacheReload || !(error instanceof TypeError) || signal.aborted) throw error
    // A catalog <img> request may have cached the same URL without CORS headers.
    return fetch(url, { ...request, cache: 'reload' })
  }
}

async function rasterizePdfImage(
  path: string, maxDimension: number, maxBytes: number, type: string, retryWithCacheReload: boolean, signal?: AbortSignal,
) {
  const url = publicAssetUrl(path)
  if (!url) return null
  try {
    const timeout = AbortSignal.timeout(10_000)
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    const response = await fetchPdfImage(url, requestSignal, retryWithCacheReload)
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > maxBytes) return null
    const blob = await response.blob()
    if (blob.size > maxBytes) return null
    const bitmap = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    try {
      const ratio = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
      const context = canvas.getContext('2d')
      if (!context) return null
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    } finally {
      bitmap.close()
    }
    const output = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.92))
    return output ? await output.arrayBuffer() : null
  } catch {
    return null
  }
}
