import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'
import { previousAssets } from './build/previous-assets.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), previousAssets()],
  build: {
    sourcemap: false,
    // The CI budget check follows Vite's real static-import graph instead of
    // relying on unstable hashed filenames.
    manifest: true,
    // Keep frequently shared catalog modules together. One request per tiny
    // icon or formatter delays the first usable screen on mobile networks.
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: 'catalog-icons',
              test: /[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:arrow-left|arrow-right|check|chevron-right|clock-3|minus|package|plus|search|shopping-bag|store|truck|x)\.mjs$/,
            },
            {
              name: 'catalog-format',
              test: /[\\/]src[\\/]lib[\\/](?:catalog-presentation|images[\\/]responsive|money|quantity-pricing)\.tsx?$/,
            },
            {
              name: 'query-runtime',
              test: /[\\/]@tanstack[\\/](?:react-query|query-core)[\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'build/*.test.ts'],
    environment: 'jsdom',
    setupFiles: './src/tests/setup.ts',
    css: true,
    coverage: {
      reporter: ['text', 'html'],
    },
  },
})
