import { useEffect, useId, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

type PreviewResult = { source: Blob; document: PDFDocumentProxy | null }
type RenderResult = { page: number; success: boolean }

export function ShelfSignPreview({ pdf, onReady }: { pdf: Blob; onReady?: ((pdf: Blob) => void) | undefined }) {
  const titleId = useId()
  const [result, setResult] = useState<PreviewResult | null>(null)

  useEffect(() => {
    let active = true
    let loading: PDFDocumentLoadingTask | undefined
    setResult(null)

    async function load() {
      const [pdfjs, buffer] = await Promise.all([
        import('pdfjs-dist/legacy/build/pdf.mjs'),
        pdf.arrayBuffer(),
      ])
      if (!active) return
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
      loading = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, useWasm: false })
      const document = await loading.promise
      if (active) setResult({ source: pdf, document })
    }

    void load().catch(() => {
      if (active) setResult({ source: pdf, document: null })
    })
    return () => {
      active = false
      void loading?.destroy().catch(() => undefined)
    }
  }, [pdf])

  const current = result?.source === pdf ? result : null
  return <section aria-labelledby={titleId} className="grid min-w-0 gap-3">
    <h3 id={titleId} className="font-semibold">Vista previa A4</h3>
    {current?.document ? <PreviewPages pdf={pdf} document={current.document} onReady={onReady} /> : current ?
      <p className="form-error" role="alert">No se pudo abrir la vista previa del PDF.</p> :
      <p className="text-sm" role="status">Cargando vista previa…</p>}
  </section>
}

function PreviewPages({ pdf, document, onReady }: {
  pdf: Blob
  document: PDFDocumentProxy
  onReady?: ((pdf: Blob) => void) | undefined
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const announced = useRef(false)
  const [pageNumber, setPageNumber] = useState(1)
  const [rendered, setRendered] = useState<RenderResult | null>(null)
  const { numPages } = document
  const pageResult = rendered?.page === pageNumber ? rendered : null

  useEffect(() => {
    let active = true
    let rendering: RenderTask | undefined

    async function drawPage() {
      const page = await document.getPage(pageNumber)
      if (!active || !canvas.current) return
      const target = canvas.current
      const outputScale = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1))
      const viewport = page.getViewport({ scale: outputScale })
      target.width = Math.ceil(viewport.width)
      target.height = Math.ceil(viewport.height)
      rendering = page.render({ canvas: target, viewport })
      await rendering.promise
      if (!active) return
      setRendered({ page: pageNumber, success: true })
      if (!announced.current) {
        announced.current = true
        onReady?.(pdf)
      }
    }

    void drawPage().catch(() => {
      if (active) setRendered({ page: pageNumber, success: false })
    })
    return () => {
      active = false
      rendering?.cancel()
    }
  }, [document, pageNumber, onReady, pdf])

  function goToPage(nextPage: number) {
    setRendered(null)
    setPageNumber(nextPage)
  }

  return <>
    <nav aria-label="Páginas del PDF" className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="button-secondary" aria-label="Página anterior" disabled={pageNumber <= 1}
        onClick={() => goToPage(pageNumber - 1)}>Anterior</button>
      <p className="text-sm" role="status">Página {pageNumber} de {numPages}</p>
      <button type="button" className="button-secondary" aria-label="Página siguiente" disabled={pageNumber >= numPages}
        onClick={() => goToPage(pageNumber + 1)}>Siguiente</button>
    </nav>
    <canvas key={pageNumber} ref={canvas} hidden={!pageResult?.success} role="img"
      aria-label={`Vista previa A4, página ${pageNumber} de ${numPages}`}
      className="mx-auto h-auto w-full max-w-[595px] border border-stone-200 bg-white" />
    {pageResult?.success === false ? <p className="form-error" role="alert">No se pudo mostrar esta página del PDF.</p> : null}
    {pageResult === null ? <p className="text-sm" role="status">Cargando página…</p> : null}
  </>
}
