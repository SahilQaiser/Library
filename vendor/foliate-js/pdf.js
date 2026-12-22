const pdfjsPath = path => new URL(/* @vite-ignore */ `vendor/pdfjs/${path}`, import.meta.url).toString()

import './vendor/pdfjs/pdf.mjs'
const pdfjsLib = globalThis.pdfjsLib
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsPath('pdf.worker.mjs')

const fetchText = async url => await (await fetch(url)).text()

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/text_layer_builder.css
const textLayerBuilderCSS = await fetchText(pdfjsPath('text_layer_builder.css'))

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/annotation_layer_builder.css
const annotationLayerBuilderCSS = await fetchText(pdfjsPath('annotation_layer_builder.css'))

// Scan clean-up. `region` is the part of the page shown ({ x, y, w, h } in page units, w/h smaller than the page for a
// half page or a trimmed one); `clean.contrast` stretches the levels of what was drawn.
const enhance = canvas => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const d = img.data
    const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
    // look at the middle of the page only, so a dark edge doesn't count as print, and about 400k pixels of it
    const W = canvas.width, H = canvas.height
    const x0 = Math.floor(W * 0.04), x1 = Math.ceil(W * 0.96), y0 = Math.floor(H * 0.04), y1 = Math.ceil(H * 0.96)
    const stride = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 400000)))
    let n = 0
    for (let y = y0; y < y1; y += stride) for (let x = x0; x < x1; x += stride) { const i = (y * W + x) * 4; hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; n++ }
    const percentile = (h, frac, fromTop) => {
        let acc = 0
        for (let k = 0; k < 256; k++) { const v = fromTop ? 255 - k : k; acc += h[v]; if (acc >= n * frac) return v }
        return fromTop ? 0 : 255
    }
    // the darkest print goes to black; the paper (found per colour, so a cream or grey tint) goes to white
    const lo = Math.min(...hist.map(h => percentile(h, 0.004, false)))
    const hi = hist.map(h => percentile(h, 0.02, true))
    const black = Math.min(lo, Math.floor(Math.min(...hi) * 0.5)) // never crush the midtones
    if (Math.min(...hi) - black < 40) return // already flat or blank: leave it
    const luts = hi.map(top => { const lut = new Uint8Array(256); for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round((v - black) * 255 / (top - black)))); return lut })
    for (let i = 0; i < d.length; i += 4) { d[i] = luts[0][d[i]]; d[i + 1] = luts[1][d[i + 1]]; d[i + 2] = luts[2][d[i + 2]] }
    ctx.putImageData(img, 0, 0)
}

/** Find the paper in a scan (bright, with dark edges around it) so the edges can be left out. Returns a region or null. */
const findCrop = async (page, base) => {
    const full = page.getViewport({ scale: 1 })
    const scale = 220 / Math.max(full.width, full.height)
    const vp = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    const x0 = Math.round(base.x * scale), y0 = Math.round(base.y * scale)
    const w = Math.max(1, Math.round(base.w * scale)), h = Math.max(1, Math.round(base.h * scale))
    const px = ctx.getImageData(x0, y0, Math.min(w, canvas.width - x0), Math.min(h, canvas.height - y0)).data
    const W = Math.min(w, canvas.width - x0), H = Math.min(h, canvas.height - y0)
    const gray = new Uint8Array(W * H)
    const hist = new Uint32Array(256)
    for (let i = 0; i < W * H; i++) { const g = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8; gray[i] = g; hist[g]++ }
    let acc = 0, paper = 255
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= W * H * 0.05) { paper = v; break } }
    if (paper < 90) return null // a dark page: nothing to tell paper from edge
    const cut = paper * 0.6
    const rows = new Float32Array(H), cols = new Float32Array(W)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (gray[y * W + x] >= cut) { rows[y]++; cols[x]++ }
    const first = (arr, need) => arr.findIndex(v => v >= need)
    const last = (arr, need) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] >= need) return i; return -1 }
    const top = first(rows, W * 0.3), bottom = last(rows, W * 0.3), left = first(cols, H * 0.3), right = last(cols, H * 0.3)
    if (top < 0 || left < 0 || bottom <= top || right <= left) return null
    const padX = W * 0.008, padY = H * 0.008
    const l = Math.max(0, left - padX), r = Math.min(W, right + 1 + padX), t = Math.max(0, top - padY), b = Math.min(H, bottom + 1 + padY)
    const region = { x: base.x + l / scale, y: base.y + t / scale, w: (r - l) / scale, h: (b - t) / scale }
    const area = (region.w * region.h) / (base.w * base.h)
    return area < 0.45 || area > 0.97 ? null : region // too small to be right, or nothing worth trimming
}

const render = async (page, doc, zoom, region, clean) => {
    const scale = zoom * devicePixelRatio
    doc.documentElement.style.transform = `scale(${1 / devicePixelRatio})`
    doc.documentElement.style.transformOrigin = 'top left'
    // The page is drawn in device pixels, so it is wider than its frame until the 1/devicePixelRatio scale above shrinks it.
    // In a right-to-left book (the reader marks those pages dir="rtl") that overflow spills to the LEFT, and the page ends
    // up shifted and cut off on any high-density screen (every phone). A picture of a page has no text direction: lay it out left to right.
    doc.documentElement.style.direction = 'ltr'
    doc.body.style.direction = 'ltr'
    doc.documentElement.style.setProperty('--scale-factor', scale)
    const viewport = page.getViewport({ scale, offsetX: -region.x * scale, offsetY: -region.y * scale })

    // the canvas must be in the `PDFDocument`'s `ownerDocument`
    // (`globalThis.document` by default); that's where the fonts are loaded
    const canvas = document.createElement('canvas')
    canvas.height = Math.round(region.h * scale)
    canvas.width = Math.round(region.w * scale)
    const canvasContext = canvas.getContext('2d', { willReadFrequently: !!clean?.contrast })
    await page.render({ canvasContext, viewport }).promise
    if (clean?.contrast) enhance(canvas)
    doc.querySelector('#canvas').replaceChildren(doc.adoptNode(canvas))
    // only part of the page is shown (a half, or a trimmed scan): trim the text and link layers to it
    // (clip-path, so it holds at any pixel ratio)
    if (region.partial) Object.assign(doc.body.style, { width: `${canvas.width}px`, height: `${canvas.height}px`, clipPath: 'inset(0)' })

    const container = doc.querySelector('.textLayer')
    const textLayer = new pdfjsLib.TextLayer({
        textContentSource: await page.streamTextContent(),
        container, viewport,
    })
    await textLayer.render()

    // hide "offscreen" canvases appended to docuemnt when rendering text layer
    // https://github.com/mozilla/pdf.js/blob/642b9a5ae67ef642b9a8808fd9efd447e8c350e2/web/pdf_viewer.css#L51-L58
    for (const canvas of document.querySelectorAll('.hiddenCanvasElement'))
        Object.assign(canvas.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '0',
            height: '0',
            display: 'none',
        })

    // fix text selection
    // https://github.com/mozilla/pdf.js/blob/642b9a5ae67ef642b9a8808fd9efd447e8c350e2/web/text_layer_builder.js#L105-L107
    const endOfContent = document.createElement('div')
    endOfContent.className = 'endOfContent'
    container.append(endOfContent)
    // TODO: this only works in Firefox; see https://github.com/mozilla/pdf.js/pull/17923
    container.onpointerdown = () => container.classList.add('selecting')
    container.onpointerup = () => container.classList.remove('selecting')

    const div = doc.querySelector('.annotationLayer')
    const linkService = {
        goToDestination: () => {},
        getDestinationHash: dest => JSON.stringify(dest),
        addLinkAttributes: (link, url) => link.href = url,
    }
    await new pdfjsLib.AnnotationLayer({ page, viewport, div, linkService })
        .render({ annotations: await page.getAnnotations() })
}

const renderPage = async (page, getImageBlob, region, clean) => {
    const full = page.getViewport({ scale: 1 })
    const viewport = getImageBlob ? full : { width: region.w, height: region.h }
    if (getImageBlob) {
        const canvas = document.createElement('canvas')
        canvas.height = viewport.height
        canvas.width = viewport.width
        const canvasContext = canvas.getContext('2d')
        await page.render({ canvasContext, viewport }).promise
        return new Promise(resolve => canvas.toBlob(resolve))
    }
    const src = URL.createObjectURL(new Blob([`
        <!DOCTYPE html>
        <html lang="en">
        <meta charset="utf-8">
        <meta name="viewport" content="width=${viewport.width}, height=${viewport.height}">
        <style>
        html, body {
            margin: 0;
            padding: 0;
        }
        /*
        https://github.com/mozilla/pdf.js/commit/bd05b255fabfc313b194bfe9a17ccded4d90fb5a
        */
        :root {
          --user-unit: 1;
          --total-scale-factor: calc(var(--scale-factor) * var(--user-unit));
          --scale-round-x: 1px;
          --scale-round-y: 1px;
        }
        ${textLayerBuilderCSS}
        ${annotationLayerBuilderCSS}
        </style>
        <div id="canvas"></div>
        <div class="textLayer"></div>
        <div class="annotationLayer"></div>
    `], { type: 'text/html' }))
    const onZoom = ({ doc, scale }) => render(page, doc, scale, region, clean)
    return { src, onZoom }
}

const makeTOCItem = item => ({
    label: item.title,
    href: JSON.stringify(item.dest),
    subitems: item.items.length ? item.items.map(makeTOCItem) : null,
})

const SPREAD_RATIO = 1.2 // a page this much wider than tall is taken to hold two book pages

/**
 * `split`: show every wide page as two pages, one per half. `rightFirst` puts the right half first
 * (books read right to left).
 */
export const makePDF = async (file, { split = false, rightFirst = false, trim = false, contrast = false } = {}) => {
    const transport = new pdfjsLib.PDFDataRangeTransport(file.size, [])
    transport.requestDataRange = (begin, end) => {
        file.slice(begin, end).arrayBuffer().then(chunk => {
            transport.onDataRange(begin, chunk)
        })
    }
    const pdf = await pdfjsLib.getDocument({
        range: transport,
        cMapUrl: pdfjsPath('cmaps/'),
        standardFontDataUrl: pdfjsPath('standard_fonts/'),
        // the decoders for JPEG 2000, JBIG2 and ICC colour profiles: without them most scanned PDFs draw as blank white pages
        wasmUrl: pdfjsPath('wasm/'),
        isEvalSupported: false,
    }).promise

    const book = { rendition: { layout: 'pre-paginated' } }

    const { metadata, info } = await pdf.getMetadata() ?? {}
    // TODO: for better results, parse `metadata.getRaw()`
    book.metadata = {
        title: metadata?.get('dc:title') ?? info?.Title,
        author: metadata?.get('dc:creator') ?? info?.Author,
        contributor: metadata?.get('dc:contributor'),
        description: metadata?.get('dc:description') ?? info?.Subject,
        language: metadata?.get('dc:language'),
        publisher: metadata?.get('dc:publisher'),
        subject: metadata?.get('dc:subject'),
        identifier: metadata?.get('dc:identifier'),
        source: metadata?.get('dc:source'),
        rights: metadata?.get('dc:rights'),
    }

    const outline = await pdf.getOutline()
    book.toc = outline?.map(makeTOCItem)

    const ratioOf = async i => {
        const v = (await pdf.getPage(i + 1)).getViewport({ scale: 1 })
        return v.width / v.height
    }

    // which pages are cut in two, and what each section shows
    const parts = [] // { page, half }
    const firstSection = [] // pdf page index -> index of its first section
    if (split) {
        const ratios = []
        for (let i = 0; i < pdf.numPages; i += 25)
            ratios.push(...await Promise.all(Array.from({ length: Math.min(25, pdf.numPages - i) }, (_, k) => ratioOf(i + k))))
        ratios.forEach((r, page) => {
            firstSection[page] = parts.length
            if (r >= SPREAD_RATIO) {
                const [a, b] = rightFirst ? ['right', 'left'] : ['left', 'right']
                parts.push({ page, half: a }, { page, half: b })
            } else parts.push({ page })
        })
    } else for (let page = 0; page < pdf.numPages; page++) { firstSection[page] = page; parts.push({ page }) }

    const cache = new Map()
    book.sections = parts.map(({ page: i, half }, n) => ({
        id: n,
        load: async () => {
            const cached = cache.get(n)
            if (cached) return cached
            const page = await pdf.getPage(i + 1)
            const full = page.getViewport({ scale: 1 })
            const base = half ? { x: half === 'right' ? full.width / 2 : 0, y: 0, w: full.width / 2, h: full.height } : { x: 0, y: 0, w: full.width, h: full.height }
            const found = trim ? await findCrop(page, base).catch(() => null) : null
            const region = { ...(found ?? base) }
            region.partial = region.w < full.width - 0.5 || region.h < full.height - 0.5
            const url = await renderPage(page, false, region, { contrast })
            cache.set(n, url)
            return url
        },
        size: 1000,
        // plain text of the page (or of its half), for searching inside the book
        getText: async () => {
            const p = await pdf.getPage(i + 1)
            const width = p.getViewport({ scale: 1 }).width
            return (await p.getTextContent()).items
                .filter(x => !half || (half === 'right') === ((x.transform?.[4] ?? 0) >= width / 2))
                .map(x => x.str ?? '').join('')
        },
    }))
    book.isSplit = split
    // Does this look like a scan with two book pages on each sheet? Checks a handful of pages, without drawing them.
    book.looksLikeSpreads = async () => {
        if (pdf.numPages < 3) return false
        const picks = [...new Set(Array.from({ length: Math.min(12, pdf.numPages - 1) }, (_, k) => 1 + Math.floor(k * (pdf.numPages - 1) / Math.min(12, pdf.numPages - 1))))]
        const wide = (await Promise.all(picks.map(ratioOf))).filter(r => r >= SPREAD_RATIO).length
        return wide / picks.length >= 0.6
    }
    book.isExternal = uri => /^\w+:/i.test(uri)
    book.resolveHref = async href => {
        const parsed = JSON.parse(href)
        const dest = typeof parsed === 'string'
            ? await pdf.getDestination(parsed) : parsed
        const index = await pdf.getPageIndex(dest[0])
        return { index: firstSection[index] ?? index }
    }
    book.splitTOCHref = async href => {
        const parsed = JSON.parse(href)
        const dest = typeof parsed === 'string'
            ? await pdf.getDestination(parsed) : parsed
        const index = await pdf.getPageIndex(dest[0])
        return [firstSection[index] ?? index, null]
    }
    book.getTOCFragment = doc => doc.documentElement
    book.getCover = async () => renderPage(await pdf.getPage(1), true)
    book.destroy = () => pdf.destroy()
    return book
}
