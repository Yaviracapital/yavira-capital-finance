// pdf.js for the browser, loaded only when the document-checks screen first reads a PDF (it is large).
// The worker is bundled from npm (no CDN), so it works under the app's own origin.
import type { PdfJsLike } from '../domain/forensics/readDocument'

let loading: Promise<PdfJsLike> | null = null
export function loadPdfJs(): Promise<PdfJsLike> {
  loading ??= (async () => {
    const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
    lib.GlobalWorkerOptions.workerSrc = worker.default
    return lib as unknown as PdfJsLike
  })().catch((e) => { loading = null; throw e })
  return loading
}
