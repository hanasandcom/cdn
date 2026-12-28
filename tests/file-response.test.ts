import { fetchStub } from './fetchStub'
import { describe, expect, test } from 'bun:test'
import {
    getExifReaderScript,
    getBulkUploadScript,
    getGalleryClientScript,
    getGalleryPage,
    getHanasandChromeStylesheet,
    getHanasandLogo,
    getLoginPage,
    getUploadPage,
    getUploadPickerScript,
} from '../src/handlers/index/staticPages.ts'
import redirectLegacyFile from '../src/handlers/files/redirectLegacy.ts'
import { fileResponseHeaders } from '../src/utils/fileResponse.ts'
import { setSessionCookies } from '../src/utils/auth/session.ts'
import tokenWrapper from '../src/utils/auth/tokenWrapper.ts'

async function page(handler: typeof getUploadPage, request = {}) {
    let html = ''
    let redirectUrl = ''
    const headers: Record<string, string> = {}
    const reply = {
        header: (name: string, value: string) => { headers[name] = value; return reply },
        type: () => reply,
        send: (body: string) => { html = body; return body },
        redirect: (url: string) => { redirectUrl = url; return reply },
    }
    await handler({ headers: {}, ...request } as never, reply as never)
    return { html, headers, redirectUrl }
}

type ScriptHandler = typeof getUploadPickerScript | typeof getBulkUploadScript
    | typeof getGalleryClientScript | typeof getExifReaderScript

type AssetHandler = typeof getHanasandChromeStylesheet | typeof getHanasandLogo

async function script(handler: ScriptHandler) {
    let body = ''
    const reply = {
        header: () => reply,
        type: () => reply,
        send: (value: Buffer) => { body = value.toString(); return body },
    }
    await handler({} as never, reply as never)
    return body
}

async function asset(handler: AssetHandler) {
    let body: Buffer = Buffer.alloc(0)
    const headers: Record<string, string> = {}
    const reply = {
        header: (name: string, value: string) => { headers[name] = value; return reply },
        type: (value: string) => { headers['Content-Type'] = value; return reply },
        send: (value: Buffer) => { body = value; return body },
    }
    await handler({} as never, reply as never)
    return { body, headers }
}

describe('file response safety', () => {
    test('serves only safe media types inline', () => {
        const image = fileResponseHeaders('photo.png', 'image/png')
        const html = fileResponseHeaders('page.html', 'text/html')

        expect(image['Content-Type']).toBe('image/png')
        expect(image['Content-Disposition']).toStartWith('inline;')
        const quicktime = fileResponseHeaders('IMG_0001.MOV', 'video/quicktime')
        expect(quicktime['Content-Type']).toBe('video/quicktime')
        expect(quicktime['Content-Disposition']).toStartWith('inline;')
        expect(html['Content-Type']).toBe('application/octet-stream')
        expect(html['Content-Disposition']).toStartWith('attachment;')
    })

    test('sanitizes filenames and disables content sniffing', () => {
        const headers = fileResponseHeaders('bad\r\nname.html', 'text/html')

        expect(headers['Content-Disposition']).not.toContain('\r')
        expect(headers['Content-Disposition']).not.toContain('\n')
        expect(headers['X-Content-Type-Options']).toBe('nosniff')
        expect(headers['Content-Security-Policy']).toContain('sandbox')
    })
})

describe('legacy file links', () => {
    test('redirects the old path to the canonical API URL without caching', async () => {
        let redirect: { url: string, statusCode: number } | undefined
        let cacheControl = ''
        const reply = {
            header: (_name: string, value: string) => { cacheControl = value; return reply },
            redirect: (url: string, statusCode: number) => { redirect = { url, statusCode }; return reply },
        }
        await redirectLegacyFile({ params: { id: 'file id' } } as never, reply as never)
        expect(redirect).toEqual({ url: '/api/files/file%20id', statusCode: 308 })
        expect(cacheControl).toBe('no-store')
    })
})

describe('CDN session cookies', () => {
    test('refreshes the shared session expiry on authenticated CDN requests', () => {
        let cookies: string[] = []
        const reply = {
            header: (name: string, value: string[]) => {
                if (name === 'Set-Cookie') cookies = value
                return reply
            },
        }
        setSessionCookies({
            headers: { host: 'cdn.hanasand.com' },
            protocol: 'https',
        } as never, reply as never, {
            id: 'user-1',
            token: 'session-token',
            expiresAt: '2026-10-21T20:00:00.000Z',
        })

        expect(cookies).toHaveLength(4)
        expect(cookies[0]).toContain('id=user-1')
        expect(cookies[0]).toContain('Domain=.hanasand.com')
        expect(cookies[0]).toContain('Secure')
        expect(cookies[0]).toContain('Expires=Wed, 21 Oct 2026 20:00:00 GMT')
        expect(cookies[1]).toContain('access_token=session-token')
        expect(cookies[2]).toContain('session_expires_at=2026-10-21T20%3A00%3A00.000Z')
    })
})

describe('Identity session checks', () => {
    test('keeps an unavailable Identity API from being treated as a signed-out session', async () => {
        const originalFetch = globalThis.fetch
        globalThis.fetch = fetchStub(async () => new Response('unavailable', { status: 503 }))

        try {
            await expect(tokenWrapper('user-1', 'session-token')).rejects.toMatchObject({
                statusCode: 503,
                code: 'AUTH_SERVICE_UNAVAILABLE',
            })
        } finally {
            globalThis.fetch = originalFetch
        }
    })

    test('treats an invalid Identity token as signed out', async () => {
        const originalFetch = globalThis.fetch
        globalThis.fetch = fetchStub(async () => new Response('invalid', { status: 401 }))

        try {
            await expect(tokenWrapper('user-1', 'expired-token')).resolves.toMatchObject({ status: false, id: null })
        } finally {
            globalThis.fetch = originalFetch
        }
    })
})

describe('standalone CDN pages', () => {
    test('renders a working sidebar control and a Hanasand profile link for signed-in users', async () => {
        const originalFetch = globalThis.fetch
        globalThis.fetch = fetchStub(async () => new Response(JSON.stringify({
            id: 'user-1', token: 'session-token', expires_at: '2026-10-24T00:00:00.000Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

        try {
            const { html } = await page(getGalleryPage, {
                headers: { host: 'cdn.hanasand.com', cookie: 'id=user-1; access_token=session-token' },
                protocol: 'https', url: '/gallery', method: 'GET',
            })
            expect(html).toContain('id="library-sidebar-toggle"')
            expect(html).toContain('href="https://hanasand.com/profile"')
            expect(html).toContain('aria-label="Profile on Hanasand"')
        } finally {
            globalThis.fetch = originalFetch
        }
    })

    test('renders the guest state and picker fallback in the initial upload HTML', async () => {
        const { html } = await page(getUploadPage)
        const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
        const authScript = scripts[0]?.[1]

        expect(authScript).toContain('window.cdnAuth = fetch(\'/api/auth/session\'')
        expect(html).toContain('id="upload-hint" class="upload-hint">Sign in to upload multiple files at once.')
        expect(html).toContain('<div class="picker-fallback" aria-hidden="true">')
        expect(html).toContain('picker-fallback-dropzone')
        expect(html).toContain('/api/auth/session')
        expect(html).toContain('/assets/bulk-upload.js')
        expect(html).toContain('id="pause-upload"')
        expect(html).not.toContain('customElements.whenDefined')
        expect(html).not.toContain('hint.hidden')
    })

    test('upload supports guests while the gallery requires a session', async () => {
        const uploadPage = await page(getUploadPage)
        const originalFetch = globalThis.fetch
        globalThis.fetch = fetchStub(async () => new Response(JSON.stringify({
            id: 'user-1', token: 'session-token', expires_at: '2099-10-24T00:00:00.000Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        let galleryPage: Awaited<ReturnType<typeof page>>
        try {
            galleryPage = await page(getGalleryPage, {
                headers: { host: 'cdn.hanasand.com', cookie: 'id=user-1; access_token=session-token' },
                protocol: 'https', url: '/gallery', method: 'GET',
            })
        } finally { globalThis.fetch = originalFetch }
        const loginPage = await page(getLoginPage)
        const { html: upload, headers: uploadHeaders } = uploadPage
        const { html: gallery, headers: galleryHeaders } = galleryPage
        const { headers: loginHeaders } = loginPage
        expect(loginPage.html).toBe('')
        expect(loginPage.redirectUrl).toBe('https://identity.hanasand.com/login?returnTo=https%3A%2F%2Fcdn.hanasand.com%2Fgallery')
        const galleryClient = await script(getGalleryClientScript)

        const uploadScripts = Array.from(upload.matchAll(/<script>([\s\S]*?)<\/script>/g))
        expect(upload).toContain('<hanasand-upload-picker id="picker"')
        expect(upload).not.toContain('<hanasand-upload-picker id="picker" multiple')
        expect(upload).toContain('<button class="upload-submit" type="submit" disabled>Upload</button>')
        expect(upload).not.toContain('class="upload-panel checking-auth"')
        expect(upload).not.toContain('<hanasand-upload-picker id="picker" disabled')
        expect(upload).toContain('id="upload-hint" class="upload-hint">Sign in to upload multiple files at once.')
        expect(upload).toContain('.upload-actions { display: flex; align-items: center; justify-content: space-between;')
        expect(upload.indexOf('id="upload-hint"')).toBeLessThan(upload.indexOf('<button class="upload-submit"'))
        expect(upload).not.toContain('customElements.whenDefined')
        expect(upload).not.toContain('hint.hidden')
        expect(upload).not.toContain('status.textContent = \'Sign-in could not be checked. Reload to try again.\'')
        expect(upload).not.toContain('Checking session')
        expect(uploadScripts[0][1]).toContain('authPicker.setAttribute(\'multiple\', \'\')')
        expect(uploadScripts[0][1]).toContain('authPicker.removeAttribute(\'multiple\')')
        expect(upload).toContain('/assets/exifreader.js')
        expect(upload).toContain('/assets/upload-picker.js')
        expect(upload).toContain('/assets/bulk-upload.js')
        const uploadClient = await script(getBulkUploadScript)
        expect(() => new Function(uploadClient)).not.toThrow()
        expect(uploadClient).toContain('indexedDB.open(dbName, 1)')
        expect(uploadClient).toContain('Select the original files to resume this import')
        expect(uploadClient).toContain('X-CDN-Upload-Count')
        expect(uploadClient).toContain('X-CDN-Upload-Key')
        expect(uploadClient).toContain('xhr.upload.onprogress')
        expect(uploadClient).toContain('picker.addEventListener(\'retryfile\'')
        expect(uploadClient).toContain('activeRequest?.abort()')
        expect(uploadClient).toContain('crypto.randomUUID()')
        expect(uploadClient).toContain('data.append(`files:${item.key}`')
        expect(uploadClient).toContain('credentials: \'same-origin\'')
        expect(gallery).toContain('id="photo-library"')
        expect(gallery).toContain('class="hanasand-header cdn-header cdn-header--gallery cdn-header--hide-brand"')
        expect(gallery).toContain('class="cdn-header-actions"')
        expect(gallery).toContain('href="/assets/hanasand-logo.png"')
        expect(gallery).toContain('aria-label="Gallery"')
        expect(gallery).toContain('aria-label="Upload"')
        expect(gallery).toContain('class="hanasand-header__brand"')
        expect(gallery).toContain('.cdn-header--hide-brand .hanasand-header__brand { display: none; }')
        expect(gallery).toContain('id="photo-library-sidebar"')
        expect(gallery).toContain('id="library-menu-toggle"')
        expect(gallery).toContain('id="library-sidebar-toggle"')
        expect(gallery).toContain('id="selection-actions" class="selection-actions" hidden')
        expect(gallery).toContain('id="shared-albums-section" hidden')
        expect(gallery).toContain('#owned-albums-section:not(.has-owned-albums) > #owned-albums { display: none; }')
        expect(gallery).toContain('<div class="library-section" id="owned-albums-section">')
        expect(gallery).toContain('.library-sidebar.is-open')
        expect(gallery).toContain('.photo-library-layout.sidebar-collapsed')
        expect(gallery).toContain('.photo-library-layout.sidebar-expanded')
        expect(gallery).not.toContain('.gallery-page.sidebar-collapsed .photo-library-layout')
        expect(galleryClient).toContain('page.classList.toggle(\'sidebar-collapsed\'')
        expect(galleryClient).toContain('librarySidebarToggle?.addEventListener(\'click\'')
        expect(gallery).toContain('(hover: none) and (pointer: coarse)')
        expect(gallery).toContain('id="photo-search"')
        expect(gallery).toContain('id="date-timeline"')
        expect(gallery).toContain('repeat(var(--photo-columns, 5), minmax(0, 1fr))')
        expect(gallery).toContain('id="grid-density"')
        expect(gallery).toContain('id="grid-density-toggle"')
        expect(gallery).toContain('id="grid-density-menu"')
        expect(gallery).toContain('role="menuitemradio" data-density="3"')
        expect(gallery).toContain('href="/gallery">Library</a>')
        expect(gallery).not.toContain('id="view-title"')
        expect(gallery.indexOf('class="grid-density-control"')).toBeLessThan(gallery.indexOf('id="toggle-selection"'))
        expect(gallery.indexOf('id="toggle-selection"')).toBeLessThan(gallery.indexOf('id="photo-search"'))
        expect(gallery).toContain('id="gallery-scroll-controls"')
        expect(gallery).toContain('aria-label="Go to top"')
        expect(gallery).toContain('aria-label="Go to bottom"')
        expect(gallery).toContain('.gallery-scroll-controls {')
        expect(gallery).toContain('flex-direction: column')
        expect(gallery).toContain('.gallery-page > header.cdn-header .hanasand-header__links')
        expect(gallery).not.toContain('<circle cx="12" cy="12" r="9"/>')
        expect(gallery).toContain('<option value="1">1 per row</option>')
        expect(gallery).toContain('<option value="3">3 per row</option>')
        expect(gallery).toContain('<option value="5" selected>5 per row</option>')
        expect(gallery).toContain('aria-label="Gallery" title="Gallery"')
        expect(gallery).toContain('aria-label="Upload" title="Upload"')
        expect(gallery).toContain('.photo-card.is-selected')
        expect(gallery).toContain('/assets/gallery.js')
        expect(galleryClient).toContain('const fileUrl = (id, thumbnail = false) => \'/api/files/\'')
        expect(galleryClient).toContain('?variant=thumbnail')
        expect(galleryClient).toContain('/timeline')
        expect(galleryClient).toContain('photo-favorite')
        expect(galleryClient).toContain('ownedSection?.classList.toggle(\'has-owned-albums\'')
        expect(galleryClient).toContain('button.dataset.view')
        expect(galleryClient).toContain('searchLibrary')
        expect(galleryClient).toContain('const defaultDensity = compactLibrary ? \'3\' : \'5\'')
        expect(galleryClient).toContain('const closeDensityMenu = restoreFocus =>')
        expect(galleryClient).toContain('distanceFromBottom >= rowHeight * 10 || hasScrolledPastNewestMonth')
        expect(galleryClient).toContain('distanceFromBottom > lineHeight * 3')
        expect(galleryClient).toContain('scrollControls.hidden = !showTop && !showBottom')
        expect(galleryClient).toContain('(max-width: 80rem), (hover: none) and (pointer: coarse)')
        expect(galleryClient).toContain('libraryMenuToggle?.addEventListener(\'click\'')
        expect(galleryClient).toContain('window.addEventListener(\'resize\'')
        expect(galleryClient).toContain('sharedSection.hidden = true')
        expect(gallery).toContain('class="loading-indicator"')
        expect(gallery).not.toContain('Loading…')
        expect(gallery).not.toContain('Your uploaded files and share links.')
        expect(gallery).not.toContain('aria-label="Hanasand CDN"')
        expect(gallery).toContain('class="photo-viewer"')
        expect(() => new Function(galleryClient)).not.toThrow()
        expect(galleryClient).toContain('preview.src = fileUrl(file.id, true)')
        expect(galleryClient).toContain('viewer.showModal()')
        expect(galleryClient).toContain('viewerImage.src = url')
        expect(galleryClient).toContain('const movePhoto = step =>')
        expect(galleryClient).toContain('?limit=100&offset=')
        expect(gallery).toContain('Load more')
        expect(galleryClient).toContain('location.replace(\'/login?returnTo=\'')
        expect(upload).not.toContain('https://hanasand.com/upload')
        expect(gallery).not.toContain('https://hanasand.com/gallery')
        expect(uploadHeaders['Cache-Control']).toBe('private, no-store')
        expect(galleryHeaders['Cache-Control']).toBe('private, no-store')
        expect(loginHeaders['Cache-Control']).toBe('private, no-store')
    })

    test('serves the published shared chrome CSS and brand asset', async () => {
        const chrome = await asset(getHanasandChromeStylesheet)
        const logo = await asset(getHanasandLogo)

        expect(chrome.headers['Content-Type']).toBe('text/css')
        expect(chrome.headers['Cache-Control']).toBe('public, max-age=86400')
        expect(chrome.body.toString()).toContain('.hanasand-header')
        expect(logo.headers['Content-Type']).toBe('image/png')
        expect(logo.headers['Cache-Control']).toBe('public, max-age=86400')
        expect(logo.body.length).toBeGreaterThan(0)
    })

    test('login redirects to hosted Identity with a safe CDN return URL', async () => {
        for (const [returnTo, expected] of [
            ['/gallery?sort=date&view=images', 'https://cdn.hanasand.com/gallery?sort=date&view=images'],
            ['/upload', 'https://cdn.hanasand.com/upload'],
            ['//attacker.example/path', 'https://cdn.hanasand.com/gallery'],
            ['https://attacker.example/path', 'https://cdn.hanasand.com/gallery'],
            ['/\\attacker.example/path', 'https://cdn.hanasand.com/gallery'],
            ['javascript:alert(1)', 'https://cdn.hanasand.com/gallery'],
            [undefined, 'https://cdn.hanasand.com/gallery'],
        ] as const) {
            const result = await page(getLoginPage, { query: { returnTo } })
            const target = new URL(result.redirectUrl)
            expect(target.origin).toBe('https://identity.hanasand.com')
            expect(target.pathname).toBe('/login')
            expect(target.searchParams.get('returnTo')).toBe(expected)
            expect(result.html).toBe('')
            expect(result.headers['Cache-Control']).toBe('private, no-store')
        }
    })

    test('signed-out gallery visits redirect before serving library HTML', async () => {
        const result = await page(getGalleryPage)
        expect(result.redirectUrl).toBe('https://identity.hanasand.com/login?returnTo=https%3A%2F%2Fcdn.hanasand.com%2Fgallery')
        expect(result.html).toBe('')
        expect(result.headers['Cache-Control']).toBe('private, no-store')
    })

    test('serves the shared picker and image metadata assets', async () => {
        const picker = await script(getUploadPickerScript)
        const exifReader = await script(getExifReaderScript)

        expect(() => new Function(picker)).not.toThrow()
        expect(() => new Function(exifReader)).not.toThrow()
        expect(picker).toContain('this.selectedFiles.concat(incoming)')
        expect(picker).not.toContain('No files selected')
        expect(picker).toContain('.drop-side { display: grid; min-height: 11rem;')
        expect(picker).toContain('or choose files to upload')
        expect(picker).not.toContain('or choose files from the other panel')
        expect(picker).toContain('.panel { grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); }')
        expect(picker).toContain('gpslatitude')
        expect(picker).toContain('datetimeoriginal')
        expect(picker).toContain('tags.pngText')
        expect(picker).toContain('if (location) meta.append(this.metadataItem(\'location\', \'Location\', location))')
        expect(picker).toContain('document.createElementNS(\'http://www.w3.org/2000/svg\', \'svg\')')
        expect(picker).not.toContain('Date and location come from embedded metadata')
        expect(picker).not.toContain('unavailable')
        expect(picker).not.toContain('accept="image/*"')
        expect(exifReader.length).toBeGreaterThan(100_000)
    })
})
