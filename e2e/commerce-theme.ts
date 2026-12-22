import { expect, type Locator } from '@playwright/test'

interface MerchantColors {
  primaryColor: string
  secondaryColor: string
}

export async function expectMerchantTheme(surface: Locator, colors: MerchantColors) {
  await expect(surface).toHaveCSS('--commerce-primary', colors.primaryColor)
  await expect(surface).toHaveCSS('--commerce-secondary', colors.secondaryColor)
  await expect.poll(() => surface.evaluate(element => {
    const root = element.ownerDocument.documentElement
    return root.scrollWidth <= root.clientWidth
  })).toBe(true)
}

// Sample computed colors in sRGB even when the browser serializes them as OKLCH.
export async function expectSolidButtonContrast(button: Locator) {
  const ratio = await button.evaluate(element => {
    const context = document.createElement('canvas').getContext('2d')!
    const luminance = (color: string) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      const pixel = context.getImageData(0, 0, 1, 1).data
      if (pixel[3] !== 255) throw new Error('Expected an opaque button')
      const [r, g, b] = Array.from(pixel.slice(0, 3), channel => {
        const c = channel / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const style = getComputedStyle(element)
    const text = luminance(style.color)
    const background = luminance(style.backgroundColor)
    return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05)
  })
  expect(ratio).toBeGreaterThanOrEqual(4.5)
}
