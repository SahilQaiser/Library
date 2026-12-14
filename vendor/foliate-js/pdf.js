const pdfjsPath = path => new URL(/* @vite-ignore */ `vendor/pdfjs/${path}`, import.meta.url).toString()

import './vendor/pdfjs/pdf.mjs'
const pdfjsLib = globalThis.pdfjsLib
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsPath('pdf.worker.mjs')

const fetchText = async url => await (await fetch(url)).text()

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/text_layer_builder.css
const textLayerBuilderCSS = await fetchText(pdfjsPath('text_layer_builder.css'))

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/annotation_layer_builder.css
const annotationLayerBuilderCSS = await fetchText(pdfjsPath('annotation_layer_builder.css'))

// `half` ('left' | 'right') shows only that half of the page: for scans that hold two book pages per sheet
const render = async (page, doc, zoom, half) => {
    const scale = zoom * devicePixelRatio
    doc.documentElement.style.transform = `scale(${1 / devicePixelRatio})`
    doc.documentElement.style.transformOrigin = 'top left'
    doc.documentElement.style.setProperty('--scale-factor', scale)
    const whole = page.getViewport({ scale })
    const viewport = half === 'right' ? page.getViewport({ scale, offsetX: -whole.width / 2 }) : whole

    // the canvas must be in the `PDFDocument`'s `ownerDocument`
    // (`globalThis.document` by default); that's where the fonts are loaded
    const canvas = document.createElement('canvas')
    canvas.height = viewport.height
    canvas.width = half ? Math.round(viewport.width / 2) : viewport.width
    const canvasContext = canvas.getContext('2d')
    await page.render({ canvasContext, viewport }).promise
    doc.querySelector('#canvas').replaceChildren(doc.adoptNode(canvas))
    // a half page: trim the text and link layers to the half that is shown (clip-path, so it holds at any pixel ratio)
    if (half) Object.assign(doc.body.style, { width: `${canvas.width}px`, height: `${canvas.height}px`, clipPath: 'inset(0)' })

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

const renderPage = async (page, getImageBlob, half) => {
    const full = page.getViewport({ scale: 1 })
    const viewport = half ? { width: full.width / 2, height: full.height } : full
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
    const onZoom = ({ doc, scale }) => render(page, doc, scale, half)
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
export const makePDF = async (file, { split = false, rightFirst = false } = {}) => {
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
            const url = await renderPage(await pdf.getPage(i + 1), false, half)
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
