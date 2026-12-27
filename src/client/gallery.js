/* global CSS, window, document, location, navigator, fetch, Option, URLSearchParams, clearTimeout, setTimeout, localStorage, IntersectionObserver, ResizeObserver */
(() => {
    const page = document.querySelector('#photo-library')
    if (!page) return
    window.history.scrollRestoration = 'manual'

    const header = document.querySelector('.gallery-page > header')
    if (header) {
        const updateHeaderHeight = () => page.style.setProperty(
            '--gallery-header-height', `${header.getBoundingClientRect().height}px`,
        )
        updateHeaderHeight()
        new ResizeObserver(updateHeaderHeight).observe(header)
    }

    const root = document.querySelector('#files')
    const skeletonStyles = document.createElement('style')
    skeletonStyles.textContent = `
        .photo-card::before {
            position: absolute; z-index: 0; inset: 0;
            background: linear-gradient(110deg, #191919 32%, #1d1d1d 44%, #262626 50%, #1d1d1d 56%, #191919 68%);
            background-size: 300% 100%; content: ''; animation: photo-skeleton-shimmer 2s ease-in-out infinite;
        }
        @keyframes photo-skeleton-shimmer {
            from { background-position: 100% 0; }
            to { background-position: 0 0; }
        }
        .photo-card.preview-loaded::before { display: none; }
        .photo-card.preview-failed::before { animation: none; background: #191919; }
        .photo-card .preview { position: relative; z-index: 1; opacity: 0; transition: opacity .18s ease, transform .18s ease; }
        .photo-card.preview-loaded .preview { opacity: 1; }
        :root[data-theme="light"] .photo-card::before {
            background: linear-gradient(110deg, #e7e9ec 32%, #e3e5e8 44%, #dfe1e4 50%, #e3e5e8 56%, #e7e9ec 68%);
            background-size: 300% 100%;
        }
        @media (prefers-reduced-motion: reduce) { .photo-card::before { animation: none; } }
    `
    document.head.append(skeletonStyles)
    const title = document.querySelector('.gallery-page > header .hanasand-header__links a[href="/gallery"]')
        || document.querySelector('#view-title')
    const dateTimeline = document.querySelector('#date-timeline')
    const monthLabel = document.querySelector('#current-month')
    const loadMore = document.querySelector('#load-more')
    const albumTarget = document.querySelector('#album-target')
    const addButton = document.querySelector('#add-to-album')
    const manageButton = document.querySelector('#manage-album')
    const selectionCount = document.querySelector('#selection-count')
    const viewer = document.querySelector('#photo-viewer')
    const viewerImage = document.querySelector('#viewer-image')
    const viewerVideo = document.querySelector('#viewer-video')
    const viewerInfo = document.querySelector('#viewer-info')
    const viewerCount = document.querySelector('#viewer-count')
    const dialog = document.querySelector('#album-form')
    const searchInput = document.querySelector('#photo-search')
    const densitySelect = document.querySelector('#grid-density')
    const densityToggle = document.querySelector('#grid-density-toggle')
    const densityMenu = document.querySelector('#grid-density-menu')
    const densityOptions = [...(densityMenu?.querySelectorAll('[data-density]') || [])]
    const densityControl = document.querySelector('.grid-density-control')
    const scrollControls = document.querySelector('#gallery-scroll-controls')
    const scrollToTop = document.querySelector('#scroll-to-top')
    const scrollToBottom = document.querySelector('#scroll-to-bottom')
    let scrollIdleTimer = 0
    const selectionActions = document.querySelector('#selection-actions')
    const selectionToggle = document.querySelector('#toggle-selection')
    const trashSelected = document.querySelector('#trash-selected')
    const restoreSelected = document.querySelector('#restore-selected')
    const deleteSelected = document.querySelector('#delete-selected')
    const viewerStatus = document.querySelector('#viewer-status')
    const librarySidebar = document.querySelector('#photo-library-sidebar')
    const libraryMenuToggle = document.querySelector('#library-menu-toggle')
    const librarySidebarToggle = document.querySelector('#library-sidebar-toggle')
    const publicToken = page.dataset.publicToken || ''
    const isPublic = Boolean(publicToken)
    const setGridDensity = value => {
        const density = ['1', '3', '5'].includes(value) ? value : '3'
        root?.style.setProperty('--photo-columns', density)
        if (densitySelect) densitySelect.value = density
        densityToggle?.setAttribute('aria-label', `Images per row: ${density}`)
        densityOptions.forEach(option => option.setAttribute('aria-checked', String(option.dataset.density === density)))
        try { localStorage.setItem('cdn-gallery-density', density) } catch { /* Storage may be disabled. */ }
    }
    const compactLibrary = window.matchMedia('(max-width: 80rem), (hover: none) and (pointer: coarse)').matches
    const defaultDensity = compactLibrary ? '3' : '5'
    try { setGridDensity(localStorage.getItem('cdn-gallery-density') || defaultDensity) } catch { setGridDensity(defaultDensity) }
    densitySelect?.addEventListener('change', () => setGridDensity(densitySelect.value))
    if (densitySelect && window.matchMedia('(max-width: 48rem)').matches) setGridDensity('3')
    const closeDensityMenu = restoreFocus => {
        if (!densityMenu || densityMenu.hidden) return
        densityMenu.hidden = true
        densityToggle?.setAttribute('aria-expanded', 'false')
        if (restoreFocus) densityToggle?.focus()
    }
    densityToggle?.addEventListener('click', () => {
        if (!densityMenu) return
        const opening = densityMenu.hidden
        densityMenu.hidden = !opening
        densityToggle.setAttribute('aria-expanded', String(opening))
        if (opening) (densityOptions.find(option => option.getAttribute('aria-checked') === 'true') || densityOptions[0])?.focus()
    })
    densityMenu?.addEventListener('click', event => {
        const option = event.target.closest('[data-density]')
        if (!option) return
        setGridDensity(option.dataset.density)
        closeDensityMenu(true)
    })
    densityMenu?.addEventListener('keydown', event => {
        const index = densityOptions.indexOf(document.activeElement)
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault()
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? densityOptions.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + densityOptions.length) % densityOptions.length
            densityOptions[next]?.focus()
        } else if (event.key === 'Escape') {
            event.preventDefault()
            closeDensityMenu(true)
        } else if (event.key === 'Tab') closeDensityMenu(false)
    })
    document.addEventListener('pointerdown', event => {
        if (!densityMenu?.hidden && !densityControl?.contains(event.target)) closeDensityMenu(false)
    })
    window.addEventListener('resize', () => closeDensityMenu(false))
    document.addEventListener('scroll', () => closeDensityMenu(false), true)
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeDensityMenu(false)
    })
    const updateScrollControls = () => {
        if (!scrollControls) return
        const scroller = document.scrollingElement || document.documentElement
        const lineHeight = Number.parseFloat(window.getComputedStyle(page).lineHeight) || 24
        const distanceFromBottom = Math.max(0, scroller.scrollHeight - window.innerHeight - window.scrollY)
        const grid = root?.querySelector('.photo-grid')
        const firstCard = grid?.querySelector('.photo-card')
        const rowHeight = firstCard
            ? firstCard.getBoundingClientRect().height + (Number.parseFloat(window.getComputedStyle(grid).rowGap) || 0)
            : lineHeight
        const groups = [...(root?.querySelectorAll('.photo-group[data-month-key]') || [])]
        const newestMonth = groups.reduce((newest, group) => group.dataset.monthKey > newest ? group.dataset.monthKey : newest, '')
        const visibleGroup = groups.find(group => group.getBoundingClientRect().bottom > lineHeight * 3)
        const hasScrolledPastNewestMonth = Boolean(newestMonth && visibleGroup?.dataset.monthKey < newestMonth)
        const awayFromTop = window.scrollY > lineHeight * 3
        const farFromBottom = distanceFromBottom >= rowHeight * 10 || hasScrolledPastNewestMonth
        const showTop = awayFromTop && farFromBottom
        const showBottom = distanceFromBottom > lineHeight * 3
        if (scrollToTop) scrollToTop.hidden = !showTop
        if (scrollToBottom) scrollToBottom.hidden = !showBottom
        scrollControls.hidden = !showTop && !showBottom
    }
    window.addEventListener('scroll', () => {
        const currentScrollY = window.scrollY
        if (currentScrollY !== previousScrollY) {
            galleryScrollDirection = currentScrollY < previousScrollY ? 'up' : 'down'
            previousScrollY = currentScrollY
            if (Date.now() - lastDirectionalPreloadAt >= 250) {
                lastDirectionalPreloadAt = Date.now()
                preloadDirectionalPreviews(galleryScrollDirection)
            }
        }
        clearTimeout(scrollIdleTimer)
        scrollIdleTimer = setTimeout(preloadViewportPreviews, 140)
        updateScrollControls()
    }, { passive: true })
    window.addEventListener('resize', updateScrollControls, { passive: true })
    if (root && typeof ResizeObserver !== 'undefined') new ResizeObserver(updateScrollControls).observe(root)
    scrollToTop?.addEventListener('pointerenter', () => { void prepareOldestPhotos() })
    scrollToTop?.addEventListener('focus', () => { void prepareOldestPhotos() })
    scrollToTop?.addEventListener('click', () => { void jumpToOldestPhoto() })
    scrollToBottom?.addEventListener('click', () => window.scrollTo({
        top: document.scrollingElement?.scrollHeight || document.documentElement.scrollHeight,
        behavior: 'smooth',
    }))
    updateScrollControls()
    const setSidebarOpen = open => {
        if (!librarySidebar) return
        const phone = window.matchMedia('(max-width: 48rem)').matches
        const tabletQuery = '(min-width: 48.001rem) and (max-width: 80rem), '
            + '(hover: none) and (pointer: coarse) and (min-width: 48.001rem)'
        const tablet = window.matchMedia(tabletQuery).matches
        const desktop = !phone && !tablet
        const expanded = desktop ? open : open && (phone || tablet)
        librarySidebar.classList.toggle('is-open', phone && expanded)
        page.classList.toggle('sidebar-expanded', tablet && expanded)
        page.classList.toggle('sidebar-collapsed', desktop && !expanded)
        if (libraryMenuToggle) {
            const label = expanded ? 'Close library navigation' : 'Browse library'
            libraryMenuToggle.setAttribute('aria-expanded', String(phone && expanded))
            libraryMenuToggle.setAttribute('aria-label', label)
            libraryMenuToggle.title = label
        }
        if (librarySidebarToggle) {
            const label = expanded ? 'Collapse sidebar' : 'Expand sidebar'
            librarySidebarToggle.setAttribute('aria-expanded', String(expanded))
            librarySidebarToggle.setAttribute('aria-label', label)
            librarySidebarToggle.title = label
        }
        if (desktop) {
            try { localStorage.setItem('cdn-gallery-sidebar-collapsed', String(!expanded)) } catch { /* Storage may be disabled. */ }
        }
    }
    const phoneViewport = window.matchMedia('(max-width: 48rem)').matches
    const tabletViewport = window.matchMedia('(min-width: 48.001rem) and (max-width: 80rem), '
        + '(hover: none) and (pointer: coarse) and (min-width: 48.001rem)').matches
    let desktopSidebarOpen = true
    try { desktopSidebarOpen = localStorage.getItem('cdn-gallery-sidebar-collapsed') !== 'true' } catch { /* Storage may be disabled. */ }
    setSidebarOpen(!phoneViewport && !tabletViewport ? desktopSidebarOpen : false)
    window.addEventListener('resize', () => {
        const phone = window.matchMedia('(max-width: 48rem)').matches
        const toggle = phone ? libraryMenuToggle : librarySidebarToggle
        const open = toggle?.getAttribute('aria-expanded') === 'true'
        setSidebarOpen(open)
    })
    libraryMenuToggle?.addEventListener('click', () => {
        const open = libraryMenuToggle.getAttribute('aria-expanded') !== 'true'
        setSidebarOpen(open)
    })
    librarySidebarToggle?.addEventListener('click', () => {
        const open = librarySidebarToggle.getAttribute('aria-expanded') !== 'true'
        setSidebarOpen(open)
    })
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !dialog?.open
            && (window.matchMedia('(max-width: 48rem)').matches
                || window.matchMedia('(min-width: 48.001rem) and (max-width: 80rem), '
                    + '(hover: none) and (pointer: coarse) and (min-width: 48.001rem)').matches)) {
            setSidebarOpen(false)
        }
    })
    document.addEventListener('click', event => {
        if (dialog?.open || !albumMenu.hidden || !window.matchMedia('(max-width: 48rem)').matches
            || !librarySidebar?.classList.contains('is-open')) return
        if (!librarySidebar.contains(event.target) && !libraryMenuToggle?.contains(event.target)) setSidebarOpen(false)
    })
    const state = {
        files: [], allFiles: [], recentFiles: [], albums: [], activeAlbum: null,
        libraryTotal: 0, libraryComplete: false, loadMoreFailed: false,
        view: 'library', selected: new Set(), selecting: false, offset: 0, recentOffset: 0, trashOffset: 0,
        albumOffset: 0, photos: [], photoIndex: 0, search: '', month: '', months: [], searchRequest: 0,
    }
    let oldestPreparation = null
    let previousScrollY = window.scrollY
    let galleryScrollDirection = 'down'
    let lastDirectionalPreloadAt = 0
    const fileUrl = (id, thumbnail = false) => '/api/files/' + encodeURIComponent(id)
        + (thumbnail ? '?variant=thumbnail' : '')
    const appendQuery = (url, params) => params.size
        ? `${url}${url.includes('?') ? '&' : '?'}${params}` : url
    const withSearch = url => {
        const filters = new URLSearchParams()
        if (state.search) filters.set('search', state.search)
        if (!isPublic && state.view === 'favorites') filters.set('favorites', 'true')
        if (!isPublic) filters.set('media',
            state.view === 'images' || state.view === 'videos' ? state.view : 'all')
        return appendQuery(url, filters)
    }
    const withFilters = url => {
        const filteredUrl = withSearch(url)
        if (!state.month) return filteredUrl
        return appendQuery(filteredUrl, new URLSearchParams({ month: state.month }))
    }
    let leavingForLogin = false
    let activeSessionCheck = null
    const redirectToLogin = () => {
        if (leavingForLogin) return
        leavingForLogin = true
        const returnTo = location.pathname + location.search + location.hash
        location.replace('/login?returnTo=' + encodeURIComponent(returnTo))
    }
    const checkActiveSession = () => {
        if (isPublic || leavingForLogin) return Promise.resolve()
        if (activeSessionCheck) return activeSessionCheck
        activeSessionCheck = fetch('/api/auth/session', {
            credentials: 'same-origin', cache: 'no-store',
        }).then(async response => {
            if (response.status === 401) return redirectToLogin()
            if (!response.ok) return
            const auth = await response.json()
            if (auth?.id) window.cdnAuthUser = auth
        }).catch(() => {}).finally(() => { activeSessionCheck = null })
        return activeSessionCheck
    }
    if (!isPublic) {
        window.setInterval(() => { void checkActiveSession() }, 60_000)
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void checkActiveSession()
        })
        window.addEventListener('focus', () => { void checkActiveSession() })
    }
    let sessionRecovery = null
    const recoverSession = () => {
        if (sessionRecovery) return sessionRecovery
        sessionRecovery = (async () => {
            for (const delay of [0, 250, 750]) {
                if (delay) await new Promise(resolve => setTimeout(resolve, delay))
                try {
                    const response = await fetch('/api/auth/session', {
                        credentials: 'same-origin', cache: 'no-store',
                    })
                    if (response.ok) {
                        const auth = await response.json()
                        if (auth?.id) window.cdnAuthUser = auth
                        return auth?.id ? 'valid' : 'unavailable'
                    }
                    if (response.status !== 401) return 'unavailable'
                } catch {
                    return 'unavailable'
                }
            }
            return 'expired'
        })().finally(() => { sessionRecovery = null })
        return sessionRecovery
    }
    const api = async (url, options = {}) => {
        const request = () => fetch(url, {
            credentials: 'same-origin', cache: 'no-store', ...options,
        })
        let response = await request()
        if (response.status === 401 && !isPublic && url !== '/api/auth/session') {
            const session = await recoverSession()
            if (session === 'valid') response = await request()
            else if (session === 'expired') {
                redirectToLogin()
                throw Error('Sign in required.')
            } else {
                throw Error('Could not verify your sign-in. Please try again.')
            }
        }
        const result = await response.json().catch(() => null)
        if (!response.ok) {
            throw Error(result?.error || 'The photo library could not be loaded.')
        }
        return result
    }
    const libraryPageSize = 100
    const libraryMetadataUrl = (offset, includeTotal = true) => withFilters(
        `/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}/metadata?limit=${libraryPageSize}`
            + `&sort=newest&offset=${offset}${includeTotal ? '' : '&includeTotal=false'}`,
    )
    const formatDate = value => {
        if (!value) return ''
        const date = new Date(value)
        return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(undefined, {
            day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
        }).format(date)
    }
    const photoDate = file => {
        const value = file.photo_taken_at || file.source_modified_at
        if (!value) return null
        const date = new Date(value)
        if (Number.isNaN(date.getTime()) || !file.photo_taken_at) return Number.isNaN(date.getTime()) ? null : date
        const offset = Number(file.photo_taken_offset_minutes)
        return Number.isFinite(offset) ? new Date(date.getTime() + offset * 60_000) : date
    }
    const formatTakenDate = file => {
        if (!file.photo_taken_at) return ''
        const date = photoDate(file)
        return !date ? '' : new Intl.DateTimeFormat(undefined, {
            day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
            timeZone: 'UTC',
        }).format(date)
    }
    const formatSize = value => {
        const bytes = Number(value)
        if (!Number.isFinite(bytes) || bytes < 0) return ''
        if (bytes < 1024) return `${bytes} B`
        const units = ['KB', 'MB', 'GB', 'TB']
        let size = bytes / 1024
        let unit = 0
        while (size >= 1024 && unit < units.length - 1) {
            size /= 1024
            unit++
        }
        return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(size)} ${units[unit]}`
    }
    const groupDate = file => {
        const date = photoDate(file)
        if (!date) return 'Date unknown'
        const year = file.photo_taken_at ? date.getUTCFullYear() : date.getFullYear()
        return new Intl.DateTimeFormat(undefined, {
            month: 'long', ...(year === new Date().getFullYear() ? {} : { year: 'numeric' }),
            ...(file.photo_taken_at ? { timeZone: 'UTC' } : {}),
        }).format(date)
    }
    const monthKey = file => {
        const date = photoDate(file)
        return !date
            ? '' : `${file.photo_taken_at ? date.getUTCFullYear() : date.getFullYear()}-${String(
                (file.photo_taken_at ? date.getUTCMonth() : date.getMonth()) + 1,
            ).padStart(2, '0')}`
    }
    const renderTimeline = files => {
        dateTimeline.replaceChildren()
        const dated = files.map(file => ({ file, date: photoDate(file) }))
            .filter(item => item.date && !Number.isNaN(item.date.getTime()))
        const months = state.months.length ? state.months
            : [...new Set(dated.map(item => monthKey(item.file)).filter(Boolean))]
                .map(month_key => ({ month_key }))
        if (!months.length) { dateTimeline.hidden = true; monthLabel.hidden = true; return }
        const navigation = document.createElement('nav')
        navigation.className = 'timeline-rail'
        navigation.setAttribute('aria-label', 'Jump to month')
        const labelFor = key => new Intl.DateTimeFormat(undefined, {
            month: 'long', year: 'numeric', timeZone: 'UTC',
        }).format(new Date(`${key}-01T00:00:00Z`))
        for (const { month_key: key } of months) {
            const button = document.createElement('button')
            button.type = 'button'; button.className = 'timeline-tick'; button.title = labelFor(key)
            button.setAttribute('aria-label', `Go to ${labelFor(key)}`); button.setAttribute('aria-current', 'false')
            button.addEventListener('click', () => {
                const target = [...root.querySelectorAll('.photo-group')].find(group => group.dataset.monthKey === key)
                if (target) { state.month = ''; target.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
                else { state.month = key; searchLibrary(state.search) }
            })
            navigation.append(button)
        }
        dateTimeline.append(navigation); dateTimeline.hidden = false; monthLabel.hidden = false
        const updateCurrentMonth = () => {
            const groups = [...root.querySelectorAll('.photo-group[data-month-key]')]
            const current = groups.find(group => group.getBoundingClientRect().bottom > 170) || groups.at(-1)
            const key = current?.dataset.monthKey
            if (!key) return
            const date = new Date(`${key}-01T00:00:00Z`)
            monthLabel.textContent = new Intl.DateTimeFormat(undefined, {
                month: 'long', ...(date.getUTCFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }), timeZone: 'UTC',
            }).format(date)
            navigation.querySelectorAll('.timeline-tick').forEach((button, index) => {
                const active = months[index]?.month_key === key
                button.setAttribute('aria-current', active ? 'date' : 'false'); button.classList.toggle('is-current', active)
            })
        }
        if (state.month) monthLabel.textContent = labelFor(state.month); else updateCurrentMonth()
        if (renderTimeline.observer) renderTimeline.observer.disconnect()
        renderTimeline.observer = new IntersectionObserver(updateCurrentMonth, { rootMargin: '-150px 0px -70% 0px', threshold: 0 })
        for (const group of root.querySelectorAll('.photo-group[data-month-key]')) renderTimeline.observer.observe(group)
        window.addEventListener('scroll', updateCurrentMonth, { passive: true })
    }
    const locationLabel = file => {
        const coordinates = file.latitude !== null && file.latitude !== undefined
            && file.longitude !== null && file.longitude !== undefined
            && Number.isFinite(Number(file.latitude)) && Number.isFinite(Number(file.longitude))
            ? `${Number(file.latitude).toFixed(4)}, ${Number(file.longitude).toFixed(4)}` : ''
        return [file.location_label, coordinates].filter(Boolean).join(' · ')
    }
    const showError = message => {
        root.setAttribute('aria-busy', 'false')
        root.replaceChildren()
        const paragraph = document.createElement('p')
        paragraph.className = 'muted'
        paragraph.textContent = message
        root.append(paragraph)
        page.setAttribute('aria-busy', 'false')
    }
    const updateSelection = () => {
        if (isPublic) return
        const count = state.selected.size
        selectionCount.hidden = !count
        selectionCount.textContent = count ? `${count} selected` : ''
        page.classList.toggle('selection-mode', state.selecting || count > 0)
        if (selectionToggle) {
            selectionToggle.textContent = state.selecting || count ? 'Done' : 'Select'
            selectionToggle.setAttribute('aria-pressed', String(state.selecting || count > 0))
        }
        if (trashSelected) {
            trashSelected.hidden = !count || state.view === 'trash'
            trashSelected.disabled = [...state.selected].some(id =>
                state.files.find(file => file.id === id)?.owner !== window.cdnAuthUser?.id)
        }
        if (restoreSelected) restoreSelected.hidden = !count || state.view !== 'trash'
        if (deleteSelected) deleteSelected.hidden = !count || state.view !== 'trash'
        if (selectionActions) selectionActions.hidden = count === 0 || state.albums.length === 0 || state.view === 'trash'
        addButton.disabled = count === 0 || !albumTarget.value
    }
    const matchingPhotoCount = () => state.month
        ? Number(state.months.find(item => item.month_key === state.month)?.photo_count || 0)
        : state.months.reduce((total, item) => total + Number(item.photo_count || 0), 0)
    const updateUserLoadMore = () => {
        if (state.view === 'library') {
            loadMore.hidden = true
            return
        }
        const offset = state.view === 'recent' ? state.recentOffset : state.offset
        const total = state.view === 'recent' ? matchingPhotoCount() : state.libraryTotal || matchingPhotoCount()
        loadMore.hidden = offset >= total
    }
    const appendMeta = (container, icon, label, value) => {
        if (!value) return
        const line = document.createElement('p')
        line.textContent = `${icon} ${label}: ${value}`
        container.append(line)
    }
    selectionToggle?.addEventListener('click', () => {
        state.selecting = !(state.selecting || state.selected.size)
        if (!state.selecting) state.selected.clear()
        updateSelection()
        renderFiles()
    })
    async function changeFiles(ids, action) {
        if (!ids.length) return
        if (action === 'permanent' && !window.confirm(`Permanently delete ${ids.length} item(s)? This cannot be undone.`)) return
        for (const id of ids) {
            const suffix = action === 'restore' ? '/restore' : action === 'permanent' ? '/permanent' : ''
            await api(`/api/files/${encodeURIComponent(id)}${suffix}`, { method: action === 'restore' ? 'POST' : 'DELETE' })
            state.selected.delete(id)
        }
        await searchLibrary(state.search)
        await loadAlbums()
        updateSelection()
        showAlbumStatus(action === 'restore' ? 'Restored to your library.'
            : action === 'permanent' ? 'Permanently deleted.' : 'Moved to Trash. You can restore it for 30 days.')
    }
    trashSelected?.addEventListener('click', () => changeFiles([...state.selected], 'trash')
        .catch(error => showAlbumStatus(error.message, true)))
    restoreSelected?.addEventListener('click', () => changeFiles([...state.selected], 'restore')
        .catch(error => showAlbumStatus(error.message, true)))
    deleteSelected?.addEventListener('click', () => changeFiles([...state.selected], 'permanent')
        .catch(error => showAlbumStatus(error.message, true)))
    const preparedMedia = new Set()
    async function waitForMedia(url, stillNeeded) {
        const deadline = Date.now() + 12 * 60 * 1000
        while (stillNeeded()) {
            if (preparedMedia.has(url)) return true
            const response = await fetch(url, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' })
            if (response.ok && response.status !== 202) { preparedMedia.add(url); return true }
            if (response.headers.get('X-Media-State') === 'failed' || Date.now() >= deadline
                || ![202, 429, 503].includes(response.status)) {
                throw Error('This video could not be prepared. You can download the original.')
            }
            const delay = Math.max(2, Math.min(60, Number(response.headers.get('Retry-After')) || 3))
            await new Promise(resolve => setTimeout(resolve, delay * 1000))
        }
        return false
    }
    const imagePreviewObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue
            const preview = entry.target
            imagePreviewObserver.unobserve(preview)
            preview.loading = 'eager'
            preview.src = preview.dataset.previewUrl
            delete preview.dataset.previewUrl
        }
    }, { rootMargin: '450px 0px 450px 0px' })
    const loadVideoPreview = preview => {
        videoPreviewObserver.unobserve(preview)
        const url = preview.dataset.videoPoster
        return waitForMedia(url, () => preview.isConnected).then(ready => {
            if (!ready || !preview.isConnected) return
            preview.src = url
            return preview.decode().catch(() => {})
        }).catch(() => { preview.alt = 'Video preview unavailable' })
    }
    const videoPreviewObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue
            loadVideoPreview(entry.target)
        }
    }, { rootMargin: '500px 0px 500px 0px' })
    let viewerRequest = 0
    const openPhoto = index => {
        state.photoIndex = index
        const request = ++viewerRequest
        const file = state.photos[index]
        const url = fileUrl(file.id)
        const isVideo = /^video\/(mp4|webm|ogg|quicktime)$/i.test(file.type)
        viewerImage.hidden = isVideo
        viewerVideo.hidden = !isVideo
        viewerVideo.pause()
        viewerVideo.removeAttribute('src')
        viewerStatus.hidden = true
        if (isVideo) {
            const playback = file.type.toLowerCase() === 'video/quicktime' ? url + '?variant=playback' : url
            viewerStatus.textContent = 'Preparing video…'
            viewerStatus.hidden = false
            waitForMedia(playback, () => request === viewerRequest).then(ready => {
                if (!ready || request !== viewerRequest) return
                viewerVideo.src = playback
                viewerVideo.load()
                viewerStatus.hidden = true
            }).catch(error => {
                if (request === viewerRequest) viewerStatus.textContent = error.message
            })
        } else {
            viewerImage.src = url
            viewerImage.alt = file.name
        }
        viewerCount.textContent = `${index + 1} of ${state.photos.length}`
        const heading = document.createElement('h2')
        heading.textContent = file.name
        viewerInfo.replaceChildren(heading)
        appendMeta(viewerInfo, '◷', 'Taken', formatTakenDate(file))
        appendMeta(viewerInfo, '◉', 'Location', locationLabel(file))
        appendMeta(viewerInfo, '▤', 'Size', formatSize(file.size_bytes))
        appendMeta(viewerInfo, '◷', 'Uploaded', formatDate(file.uploaded_at))
        const download = document.createElement('a')
        download.className = 'viewer-download'
        download.href = url
        download.download = file.name
        download.textContent = 'Download original'
        viewerInfo.append(download)
        if (!viewer.open) viewer.showModal()
    }
    const movePhoto = step => {
        if (!state.photos.length) return
        openPhoto((state.photoIndex + step + state.photos.length) % state.photos.length)
    }
    document.querySelector('#viewer-close')?.addEventListener('click', () => viewer.close())
    document.querySelector('#viewer-prev')?.addEventListener('click', () => movePhoto(-1))
    document.querySelector('#viewer-next')?.addEventListener('click', () => movePhoto(1))
    viewer?.addEventListener('click', event => { if (event.target === viewer) viewer.close() })
    viewer?.addEventListener('close', () => {
        viewerRequest++
        viewerVideo.pause()
        viewerVideo.removeAttribute('src')
        viewerVideo.load()
    })
    viewerVideo?.addEventListener('error', () => {
        if (!viewer.open || viewerVideo.hidden || !viewerVideo.getAttribute('src')) return
        viewerStatus.textContent = 'This video cannot be played here. You can download the original.'
        viewerStatus.hidden = false
    })
    viewer?.addEventListener('keydown', event => {
        if (event.target === viewerVideo) return
        if (event.key === 'ArrowLeft') movePhoto(-1)
        if (event.key === 'ArrowRight') movePhoto(1)
    })

    const albumStatus = document.querySelector('#album-status')
    const showAlbumStatus = (message, failed = false) => {
        if (!albumStatus) return
        albumStatus.textContent = message
        albumStatus.hidden = false
        albumStatus.setAttribute('role', failed ? 'alert' : 'status')
    }
    const albumMenu = document.createElement('div')
    albumMenu.id = 'album-context-menu'
    albumMenu.className = 'album-context-menu'
    albumMenu.setAttribute('role', 'menu')
    albumMenu.hidden = true
    if (!isPublic) document.body.append(albumMenu)
    let menuTrigger = null
    const closeAlbumMenu = (restoreFocus = true) => {
        albumMenu.hidden = true
        menuTrigger?.setAttribute('aria-expanded', 'false')
        if (restoreFocus && menuTrigger?.isConnected) menuTrigger.focus()
        menuTrigger = null
    }
    const openAlbumMenu = (album, x, y, trigger) => {
        closeAlbumMenu(false)
        menuTrigger = trigger
        trigger.setAttribute('aria-expanded', 'true')
        albumMenu.replaceChildren()
        albumMenu.setAttribute('aria-label', `Actions for ${album.name}`)
        const owner = album.owner === window.cdnAuthUser?.id
        const actions = [
            ['Open album', () => openAlbum(album.id)],
            ...(owner ? [['Rename…', () => renameAlbum(album)]] : []),
            [album.is_pinned ? 'Unpin album' : 'Pin album', async () => {
                await api(`/api/albums/${encodeURIComponent(album.id)}/pin`, {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ isPinned: !album.is_pinned }),
                })
                await loadAlbums()
                showAlbumStatus(album.is_pinned ? 'Album unpinned.' : 'Album pinned for your account.')
                document.querySelector(`[data-album-id="${CSS.escape(album.id)}"] .album-actions`)?.focus()
            }],
            ...(owner ? [
                ['Share…', () => shareAlbum(album.id)],
                ['Delete album…', () => confirmAlbumDeletion(album), true],
            ] : []),
        ]
        for (const [label, action, destructive] of actions) {
            if (destructive) {
                const separator = document.createElement('div')
                separator.setAttribute('role', 'separator')
                albumMenu.append(separator)
            }
            const button = document.createElement('button')
            button.type = 'button'
            button.setAttribute('role', 'menuitem')
            button.tabIndex = -1
            button.textContent = label
            if (destructive) button.className = 'danger'
            button.addEventListener('click', () => {
                closeAlbumMenu()
                Promise.resolve().then(action).catch(error => showAlbumStatus(error.message, true))
            })
            albumMenu.append(button)
        }
        albumMenu.hidden = false
        albumMenu.style.left = '0px'
        albumMenu.style.top = '0px'
        const rect = albumMenu.getBoundingClientRect()
        albumMenu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`
        albumMenu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`
        albumMenu.querySelector('button')?.focus()
    }
    albumMenu.addEventListener('keydown', event => {
        const items = [...albumMenu.querySelectorAll('[role="menuitem"]')]
        const index = items.indexOf(document.activeElement)
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault()
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
            items[next]?.focus()
        } else if (event.key === 'Escape' || event.key === 'Tab') {
            if (event.key === 'Escape') event.preventDefault()
            closeAlbumMenu()
        }
        event.stopPropagation()
    })
    document.addEventListener('pointerdown', event => {
        if (!albumMenu.hidden && !albumMenu.contains(event.target)) closeAlbumMenu(false)
    })
    window.addEventListener('resize', () => closeAlbumMenu(false))
    document.addEventListener('scroll', event => {
        if (!albumMenu.contains(event.target)) closeAlbumMenu(false)
    }, true)

    const positionAlbumActions = row => {
        const bounds = row.getBoundingClientRect()
        const sidebar = librarySidebar.getBoundingClientRect()
        const left = Math.min(sidebar.right + 8, window.innerWidth - 54)
        const center = bounds.top + bounds.height / 2
        row.style.setProperty('--album-left', left + 'px')
        row.style.setProperty('--album-gap', Math.max(0, left - bounds.right + 2) + 'px')
        row.style.setProperty('--album-center', (center < sidebar.top || center > sidebar.bottom
            ? -100 : Math.min(window.innerHeight - 24, Math.max(24, center))) + 'px')
    }
    const repositionAlbumActions = () => {
        librarySidebar?.querySelectorAll('.album-row:hover, .album-row:focus-within').forEach(positionAlbumActions)
    }
    librarySidebar?.addEventListener('scroll', repositionAlbumActions, { passive: true })
    window.addEventListener('resize', repositionAlbumActions)

    const renderSidebar = () => {
        const owned = document.querySelector('#owned-albums')
        const shared = document.querySelector('#shared-albums')
        if (!owned || !shared) return
        owned.replaceChildren()
        shared.replaceChildren()
        const sharedSection = document.querySelector('#shared-albums-section')
        if (sharedSection) sharedSection.hidden = true
        const ownedSection = owned.closest('.library-section')
        ownedSection?.classList.toggle('has-owned-albums', state.albums.some(
            album => album.owner === window.cdnAuthUser?.id,
        ))
        albumTarget.replaceChildren(new Option('Add to album', ''))
        for (const album of state.albums) {
            const button = document.createElement('button')
            button.type = 'button'
            button.className = 'album-nav'
            button.setAttribute('aria-label', album.name)
            button.title = album.name
            const icon = document.createElement('span')
            icon.setAttribute('aria-hidden', 'true')
            icon.textContent = album.is_pinned ? '⌖' : '▱'
            if (album.is_pinned) button.setAttribute('aria-label', `${album.name}, pinned`)
            const label = document.createElement('span')
            label.className = 'library-nav-label'
            label.textContent = album.name
            const count = document.createElement('span')
            count.className = 'count'
            count.textContent = album.photo_count
            button.append(icon, label, count)
            button.setAttribute('aria-current', state.activeAlbum?.id === album.id ? 'page' : 'false')
            button.addEventListener('click', () => {
                if (window.matchMedia('(max-width: 48rem)').matches) setSidebarOpen(false)
                openAlbum(album.id)
            })
            const row = document.createElement('div')
            row.className = 'album-row'
            row.dataset.albumId = album.id
            row.addEventListener('pointerenter', () => positionAlbumActions(row))
            row.addEventListener('focusin', () => positionAlbumActions(row))
            const actions = document.createElement('button')
            actions.type = 'button'
            actions.className = 'album-actions'
            actions.textContent = '⋯'
            actions.title = `Actions for ${album.name}`
            actions.setAttribute('aria-label', `Actions for ${album.name}`)
            actions.setAttribute('aria-haspopup', 'menu')
            actions.setAttribute('aria-expanded', 'false')
            actions.setAttribute('aria-controls', 'album-context-menu')
            const openActions = () => {
                const rect = actions.getBoundingClientRect()
                openAlbumMenu(album, rect.left, rect.bottom, actions)
            }
            actions.addEventListener('click', openActions)
            actions.addEventListener('keydown', event => {
                if (event.key === 'ArrowDown') { event.preventDefault(); openActions() }
            })
            button.addEventListener('keydown', event => {
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault()
                    const rect = button.getBoundingClientRect()
                    openAlbumMenu(album, rect.left, rect.bottom, button)
                }
            })
            row.addEventListener('contextmenu', event => {
                event.preventDefault()
                openAlbumMenu(album, event.clientX, event.clientY, actions)
            })
            row.append(button, actions)
            const isOwned = album.owner === window.cdnAuthUser?.id
            ;(isOwned ? owned : shared).append(row)
            if (!isOwned && sharedSection) sharedSection.hidden = false
            albumTarget.add(new Option(album.name, album.id))
        }
        updateSelection()
    }

    const oldestFirst = () => !isPublic && state.view === 'library'
    const renderFiles = ({ newest = false, preservePosition = false } = {}) => {
        const chronological = oldestFirst()
        const anchor = chronological && preservePosition
            ? [...root.querySelectorAll('.photo-card')].find(card => {
                const rect = card.getBoundingClientRect()
                return rect.bottom > 0 && rect.top < window.innerHeight
            }) : null
        const anchorId = anchor?.dataset.fileId
        const anchorTop = anchor?.getBoundingClientRect().top
        if (chronological && preservePosition) updateUserLoadMore()
        root.style.overflowAnchor = chronological ? 'none' : ''
        const sentinel = document.querySelector('#scroll-sentinel')
        if (chronological) root.before(loadMore, sentinel)
        else root.after(loadMore, sentinel)
        loadMore.textContent = chronological ? 'Load older photos' : 'Load more'
        loadMore.hidden = chronological
        videoPreviewObserver.disconnect()
        imagePreviewObserver.disconnect()
        if (state.view === 'trash') { renderTrash(); return }
        root.setAttribute('aria-busy', 'false')
        page.setAttribute('aria-busy', 'false')
        root.replaceChildren()
        const dateValue = file => photoDate(file)?.getTime() ?? Number.NEGATIVE_INFINITY
        const filtered = state.files.filter(file => /^image\/(jpeg|png|gif|webp|avif|heic|heif)$/i.test(file.type)
            || /^video\/(mp4|webm|ogg|quicktime)$/i.test(file.type))
            .sort((a, b) => chronological
                ? dateValue(a) - dateValue(b) || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
                : dateValue(b) - dateValue(a))
        state.photos = filtered
        renderTimeline(filtered)
        if (!filtered.length) {
            const empty = document.createElement('p')
            empty.className = 'muted'
            const emptyLabels = {
                recent: 'No recent uploads.', favorites: 'No favorites yet.',
                images: 'No images yet.', videos: 'No videos yet.',
            }
            empty.textContent = state.search ? 'No matching photos.'
                : state.activeAlbum ? 'This album is empty.' : emptyLabels[state.view] || 'No photos yet.'
            root.append(empty)
            return
        }
        const groups = []
        for (const file of filtered) {
            const key = `${groupDate(file)}\u0000${chronological ? '' : locationLabel(file)}`
            // Keep adjacent groups together without moving a later visit to a place backward in time.
            if (groups.at(-1)?.[0] !== key) groups.push([key, []])
            groups.at(-1)[1].push(file)
        }
        for (const [key, files] of groups) {
            const [dateLabel, placeLabel] = key.split('\u0000')
            const section = document.createElement('section')
            section.className = 'photo-group'
            section.dataset.monthKey = monthKey(files[0])
            const heading = document.createElement('div')
            heading.className = 'photo-group-heading'
            const dateHeading = document.createElement('h3')
            dateHeading.textContent = dateLabel
            dateHeading.style.fontWeight = '400'
            dateHeading.style.color = document.documentElement.dataset.theme === 'light' ? '#626970' : '#b8b8b8'
            heading.append(dateHeading)
            if (placeLabel) {
                const place = document.createElement('span')
                place.textContent = `⌖ ${placeLabel}`
                heading.append(place)
            }
            const grid = document.createElement('div')
            grid.className = 'photo-grid'
            for (const file of files) {
                const card = document.createElement('article')
                card.className = 'photo-card'
                card.dataset.fileId = file.id
                const open = document.createElement('button')
                open.type = 'button'
                open.className = 'photo-open'
                open.setAttribute('aria-label', `View ${file.name}`)
                const isVideo = /^video\/(mp4|webm|ogg|quicktime)$/i.test(file.type)
                const preview = document.createElement('img')
                preview.className = 'preview'
                preview.addEventListener('load', () => card.classList.add('preview-loaded'), { once: true })
                preview.addEventListener('error', () => {
                    card.classList.add('preview-failed')
                    preview.removeAttribute('src')
                }, { once: true })
                if (isVideo) {
                    preview.dataset.videoPoster = fileUrl(file.id, true)
                    videoPreviewObserver.observe(preview)
                } else {
                    preview.dataset.previewUrl = fileUrl(file.id, true)
                    imagePreviewObserver.observe(preview)
                }
                preview.decoding = 'async'
                preview.loading = 'lazy'
                preview.alt = ''
                if (isVideo) {
                    preview.muted = true
                    preview.playsInline = true
                    preview.preload = 'metadata'
                }
                open.append(preview)
                const photoIndex = state.photos.indexOf(file)
                open.addEventListener('click', () => {
                    if (state.selecting || state.selected.size) {
                        if (state.selected.has(file.id)) state.selected.delete(file.id)
                        else state.selected.add(file.id)
                        updateSelection()
                        renderFiles()
                    } else openPhoto(photoIndex)
                })
                card.append(open)
                if (!isPublic && file.owner === window.cdnAuthUser?.id) {
                    const favorite = document.createElement('button')
                    favorite.className = 'photo-favorite'
                    favorite.type = 'button'
                    favorite.textContent = file.is_favorite ? '♥' : '♡'
                    favorite.setAttribute(
                        'aria-label', file.is_favorite ? `Remove ${file.name} from favorites` : `Add ${file.name} to favorites`,
                    )
                    favorite.setAttribute('aria-pressed', file.is_favorite ? 'true' : 'false')
                    favorite.addEventListener('click', async event => {
                        event.stopPropagation()
                        const result = await api(`/api/files/${encodeURIComponent(file.id)}/favorite`, {
                            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ favorite: !file.is_favorite }),
                        })
                        file.is_favorite = result.favorite
                        if (state.view === 'favorites' && !file.is_favorite) {
                            state.allFiles = state.allFiles.filter(item => item.id !== file.id)
                            state.files = state.allFiles
                            state.offset = Math.max(0, state.offset - 1)
                            state.months = await api(withSearch(
                                `/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}/timeline`,
                            ))
                            updateUserLoadMore()
                            renderFiles()
                        } else {
                            favorite.textContent = file.is_favorite ? '♥' : '♡'
                            favorite.setAttribute('aria-label', file.is_favorite
                                ? `Remove ${file.name} from favorites` : `Add ${file.name} to favorites`)
                            favorite.setAttribute('aria-pressed', file.is_favorite ? 'true' : 'false')
                        }
                    })
                    card.append(favorite)
                    const trash = document.createElement('button')
                    trash.type = 'button'
                    trash.className = 'photo-trash'
                    trash.setAttribute('aria-label', `Move ${file.name} to Trash`)
                    trash.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">'
                        + '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 10v8m4-8v8"/></svg>'
                    trash.addEventListener('click', () => changeFiles([file.id], 'trash')
                        .catch(error => showAlbumStatus(error.message, true)))
                    card.append(trash)
                }
                if (!isPublic) {
                    const checkbox = document.createElement('input')
                    checkbox.type = 'checkbox'
                    checkbox.className = 'photo-select'
                    checkbox.checked = state.selected.has(file.id)
                    card.classList.toggle('is-selected', checkbox.checked)
                    checkbox.setAttribute('aria-label', `Select ${file.name}`)
                    const selectionIndicator = document.createElement('span')
                    selectionIndicator.className = 'photo-select-indicator'
                    selectionIndicator.setAttribute('aria-hidden', 'true')
                    checkbox.addEventListener('click', event => event.stopPropagation())
                    checkbox.addEventListener('change', () => {
                        if (checkbox.checked) state.selected.add(file.id)
                        else state.selected.delete(file.id)
                        card.classList.toggle('is-selected', checkbox.checked)
                        updateSelection()
                    })
                    card.append(checkbox)
                    card.append(selectionIndicator)
                    const canRemove = state.activeAlbum && (state.activeAlbum.role === 'owner'
                        || (state.activeAlbum.role === 'contributor' && file.added_by === window.cdnAuthUser?.id))
                    if (canRemove) {
                        const remove = document.createElement('button')
                        remove.className = 'album-remove'
                        remove.type = 'button'
                        remove.textContent = '−'
                        remove.setAttribute('aria-label', `Remove ${file.name} from album`)
                        remove.addEventListener('click', async () => {
                            if (!window.confirm(`Remove ${file.name} from this album? The original stays in your library.`)) return
                            const albumId = encodeURIComponent(state.activeAlbum.id)
                            await api(`/api/albums/${albumId}/items/${encodeURIComponent(file.id)}`, { method: 'DELETE' })
                            state.files = state.files.filter(item => item.id !== file.id)
                            state.albumOffset = Math.max(0, state.albumOffset - 1)
                            state.activeAlbum.total = Math.max(0, state.activeAlbum.total - 1)
                            loadMore.hidden = state.albumOffset >= state.activeAlbum.total
                            renderFiles()
                        })
                        card.append(remove)
                    }
                }
                grid.append(card)
            }
            section.append(heading, grid)
            root.append(section)
        }
        if (chronological && newest) {
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
        } else if (anchorId) {
            const replacement = root.querySelector(`[data-file-id="${CSS.escape(anchorId)}"]`)
            if (replacement) window.scrollBy({ top: replacement.getBoundingClientRect().top - anchorTop, behavior: 'instant' })
        }
    }

    async function prepareOldestPhotos() {
        if (isPublic || !window.cdnAuthUser || !['library', 'favorites', 'images', 'videos'].includes(state.view)) return
        if (oldestPreparation) return oldestPreparation
        oldestPreparation = (async () => {
            while (!state.libraryComplete && ['library', 'favorites', 'images', 'videos'].includes(state.view)) {
                const request = state.searchRequest
                const next = await api(libraryMetadataUrl(state.offset, state.view !== 'library'))
                if (request !== state.searchRequest) break
                if (!next.items?.length) {
                    state.libraryComplete = true
                    updateUserLoadMore()
                    break
                }
                state.offset += next.items.length
                state.libraryTotal = next.total
                state.libraryComplete = next.items.length < next.limit
                state.allFiles.push(...next.items)
                state.files = state.allFiles
                updateUserLoadMore()
                renderFiles({ preservePosition: true })
            }
            await preloadDirectionalPreviews('up', true)
        })().finally(() => { oldestPreparation = null })
        return oldestPreparation
    }

    async function jumpToOldestPhoto() {
        if (scrollToTop) scrollToTop.disabled = true
        try {
            await prepareOldestPhotos()
            const firstPhoto = root?.querySelector('.photo-card')
            if (firstPhoto) {
                const headerHeight = header?.getBoundingClientRect().height || 0
                const top = firstPhoto.getBoundingClientRect().top + window.scrollY - headerHeight - 12
                window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
            }
        } catch {
            const firstPhoto = root?.querySelector('.photo-card')
            if (firstPhoto) {
                const headerHeight = header?.getBoundingClientRect().height || 0
                const top = firstPhoto.getBoundingClientRect().top + window.scrollY - headerHeight - 12
                window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
            }
        } finally {
            if (scrollToTop) scrollToTop.disabled = false
        }
    }

    function preloadDirectionalPreviews(direction, oldestOnly = false) {
        if (!root) return Promise.resolve()
        const candidates = [...root.querySelectorAll('img[data-preview-url], img[data-video-poster]')]
            .map(preview => {
                const rect = preview.getBoundingClientRect()
                const inDirection = direction === 'up'
                    ? rect.bottom > -1000 && rect.top < window.innerHeight + 100
                    : rect.top < window.innerHeight + 1000 && rect.bottom > -100
                return { preview, rect, inDirection }
            })
            .filter(item => oldestOnly || item.inDirection)
            .sort((a, b) => {
                if (oldestOnly) return a.rect.top - b.rect.top
                const distance = rect => direction === 'up'
                    ? Math.max(0, -rect.bottom) : Math.max(0, rect.top - window.innerHeight)
                return distance(a.rect) - distance(b.rect)
            })
            .slice(0, oldestOnly ? 16 : 8)
        const pending = []
        for (const { preview } of candidates) {
            if (preview.dataset.previewUrl) {
                imagePreviewObserver.unobserve(preview)
                preview.src = preview.dataset.previewUrl
                delete preview.dataset.previewUrl
                pending.push(preview.decode().catch(() => {}))
            } else if (preview.dataset.videoPoster) pending.push(loadVideoPreview(preview))
        }
        return Promise.all(pending)
    }

    function preloadViewportPreviews() {
        if (!root) return
        const visible = [...root.querySelectorAll('img[data-preview-url], img[data-video-poster]')]
            .map(preview => ({ preview, rect: preview.getBoundingClientRect() }))
            .filter(({ rect }) => rect.bottom > 0 && rect.top < window.innerHeight)
            .sort((a, b) => Math.abs(a.rect.top + a.rect.height / 2 - window.innerHeight / 2)
                - Math.abs(b.rect.top + b.rect.height / 2 - window.innerHeight / 2))
            .slice(0, 12)
        for (const { preview } of visible) {
            if (preview.dataset.previewUrl) {
                imagePreviewObserver.unobserve(preview)
                preview.loading = 'eager'
                preview.src = preview.dataset.previewUrl
                delete preview.dataset.previewUrl
            } else if (preview.dataset.videoPoster) void loadVideoPreview(preview)
        }
    }

    function renderTrash() {
        root.replaceChildren()
        root.setAttribute('aria-busy', 'false')
        page.setAttribute('aria-busy', 'false')
        dateTimeline.hidden = true
        const note = document.createElement('p')
        note.className = 'muted'
        note.textContent = state.files.length ? 'Items in Trash are permanently deleted after 30 days.' : 'Trash is empty.'
        root.append(note)
        const grid = document.createElement('div')
        grid.className = 'photo-grid'
        for (const file of state.files) {
            const card = document.createElement('article')
            card.className = 'photo-card is-trash'
            const preview = document.createElement('img')
            preview.className = 'preview'
            preview.loading = 'lazy'
            preview.alt = file.name
            preview.src = fileUrl(file.id, true) + '&trash=1'
            preview.addEventListener('error', () => { preview.hidden = true })
            const label = document.createElement('div')
            label.className = 'trash-file-name'
            label.textContent = `${file.name} · ${Math.max(0, Math.ceil((Date.parse(file.expires_at) - Date.now()) / 86400000))} days left`
            const actions = document.createElement('div')
            actions.className = 'trash-actions'
            for (const [action, name] of [['restore', 'Restore'], ['permanent', 'Delete permanently']]) {
                const button = document.createElement('button')
                button.type = 'button'
                button.textContent = name
                button.addEventListener('click', () => changeFiles([file.id], action)
                    .catch(error => showAlbumStatus(error.message, true)))
                actions.append(button)
            }
            const checkbox = document.createElement('input')
            checkbox.type = 'checkbox'
            checkbox.className = 'photo-select'
            checkbox.checked = state.selected.has(file.id)
            checkbox.setAttribute('aria-label', `Select ${file.name}`)
            const indicator = document.createElement('span')
            indicator.className = 'photo-select-indicator'
            indicator.setAttribute('aria-hidden', 'true')
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) state.selected.add(file.id)
                else state.selected.delete(file.id)
                card.classList.toggle('is-selected', checkbox.checked)
                updateSelection()
            })
            card.classList.toggle('is-selected', checkbox.checked)
            card.append(preview, label, actions, checkbox, indicator)
            grid.append(card)
        }
        root.append(grid)
    }
    const openAlbum = async id => {
        state.month = ''
        state.selecting = false
        const request = ++state.searchRequest
        try {
            const album = await api(withFilters(`/api/albums/${encodeURIComponent(id)}?limit=100&offset=0`))
            if (request !== state.searchRequest) return
            state.activeAlbum = album
            state.months = album.timeline || []
            state.view = 'album'
            state.files = album.items
            state.albumOffset = album.items.length
            state.selected.clear()
            title.textContent = album.name
            manageButton.hidden = album.role !== 'owner'
            loadMore.hidden = album.items.length >= album.total
            renderSidebar()
            updateSelection()
            renderFiles()
        } catch (error) { if (request === state.searchRequest) showError(error.message) }
    }

    const dialogForm = (heading, fields, onSubmit, options = {}) => {
        const returnTarget = document.activeElement
        const returnAlbumId = options.albumId || returnTarget?.closest('[data-album-id]')?.dataset.albumId
        dialog.addEventListener('close', () => {
            const replacement = returnAlbumId
                ? document.querySelector(`[data-album-id="${CSS.escape(returnAlbumId)}"] .album-actions`) : null
            const target = replacement || (returnTarget?.isConnected ? returnTarget : document.querySelector('#create-album'))
            target?.focus()
        }, { once: true })
        dialog.replaceChildren()
        const form = document.createElement('form')
        const titleNode = document.createElement('h2')
        titleNode.textContent = heading
        titleNode.id = 'album-dialog-title'
        dialog.setAttribute('aria-labelledby', titleNode.id)
        form.append(titleNode)
        for (const field of fields) form.append(field)
        const error = document.createElement('p')
        error.className = 'muted dialog-status'
        error.setAttribute('role', 'status')
        error.hidden = true
        const actions = document.createElement('div')
        actions.className = 'dialog-actions'
        const cancel = document.createElement('button')
        cancel.type = 'button'
        cancel.textContent = 'Cancel'
        cancel.addEventListener('click', () => dialog.close())
        const submit = document.createElement('button')
        submit.type = 'submit'
        submit.className = options.destructive ? 'danger' : 'primary'
        submit.textContent = options.submitText || 'Save'
        actions.append(cancel, submit)
        form.append(error, actions)
        form.addEventListener('submit', async event => {
            event.preventDefault()
            submit.disabled = true
            error.hidden = true
            try { if (await onSubmit(form) !== false) dialog.close() } catch (cause) {
                error.textContent = cause.message
                error.setAttribute('role', 'alert')
                error.hidden = false
            }
            finally { submit.disabled = false }
        })
        dialog.append(form)
        dialog.showModal()
        if (options.destructive) cancel.focus()
    }
    const field = (labelText, name, type = 'text') => {
        const label = document.createElement('label')
        label.append(document.createTextNode(labelText))
        const input = document.createElement('input')
        input.name = name
        input.type = type
        input.required = true
        label.append(input)
        return label
    }
    document.querySelector('#create-album')?.addEventListener('click', () => {
        const name = field('Album name', 'name')
        dialogForm('New album', [name], async form => {
            const album = await api('/api/albums', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: form.elements.name.value }),
            })
            state.albums.unshift(album)
            renderSidebar()
            await openAlbum(album.id)
        })
    })
    albumTarget?.addEventListener('change', updateSelection)
    addButton?.addEventListener('click', async () => {
        if (!albumTarget.value || !state.selected.size) return
        const id = albumTarget.value
        await api(`/api/albums/${encodeURIComponent(id)}/items`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileIds: [...state.selected] }),
        })
        state.selected.clear()
        await loadAlbums()
        updateSelection()
        if (state.activeAlbum?.id === id) await openAlbum(id)
    })
    const renameAlbum = album => {
        const name = field('Album name', 'name')
        name.querySelector('input').value = album.name
        name.querySelector('input').maxLength = 120
        dialogForm(`Rename “${album.name}”`, [name], async form => {
            const updated = await api(`/api/albums/${encodeURIComponent(album.id)}`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: form.elements.name.value }),
            })
            if (state.activeAlbum?.id === album.id) {
                state.activeAlbum.name = updated.name
                title.textContent = updated.name
            }
            await loadAlbums()
            showAlbumStatus('Album renamed.')
        })
        name.querySelector('input').select()
    }
    const confirmAlbumDeletion = album => {
        const description = document.createElement('p')
        description.textContent = `Delete “${album.name}”? Its photos will stay in your library. Shared access to this album will end.`
        dialogForm('Delete album', [description], async () => {
            await api(`/api/albums/${encodeURIComponent(album.id)}`, { method: 'DELETE' })
            state.albums = state.albums.filter(item => item.id !== album.id)
            renderSidebar()
            if (state.activeAlbum?.id === album.id) {
                state.activeAlbum = null
                state.view = 'library'
                state.selected.clear()
                title.textContent = 'Library'
                manageButton.hidden = true
                const [metadata, months] = await Promise.all([
                    api(libraryMetadataUrl(0, false)),
                    api(withSearch(`/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}/timeline`)),
                ])
                state.allFiles = metadata.items
                state.files = metadata.items
                state.months = months
                state.offset = metadata.items.length
                state.libraryTotal = metadata.total
                state.libraryComplete = metadata.items.length < metadata.limit
                updateUserLoadMore()
                renderFiles()
            }
            showAlbumStatus('Album deleted. Its photos remain in your library.')
        }, { submitText: 'Delete album', destructive: true, albumId: album.id })
    }
    const shareAlbum = async id => {
        const album = await api(`/api/albums/${encodeURIComponent(id)}?limit=1`)
        if (album.role !== 'owner') throw Error('Only the album owner can change sharing.')
        const description = document.createElement('p')
        description.textContent = `Share “${album.name}” with a Hanasand account, or enable a public link.`
        const invite = field('Hanasand account ID', 'userId')
        invite.querySelector('input').required = false
        invite.querySelector('input').maxLength = 80
        const role = document.createElement('label')
        role.append(document.createTextNode('Access'))
        const select = document.createElement('select')
        select.name = 'role'
        select.add(new Option('View photos', 'viewer'))
        select.add(new Option('Add photos', 'contributor'))
        role.append(select)
        const share = document.createElement('label')
        const toggle = document.createElement('input')
        toggle.type = 'checkbox'
        toggle.name = 'isPublic'
        toggle.checked = album.is_public
        share.append(toggle, document.createTextNode(' Allow anyone with a link to view'))
        const linkWarning = document.createElement('p')
        linkWarning.className = 'muted'
        linkWarning.textContent = 'Removing someone’s account access does not block a public link. '
            + 'Turn off public sharing to disable the link.'
        const linkRow = document.createElement('div')
        const linkLabel = field('Public link', 'publicLink')
        const linkInput = linkLabel.querySelector('input')
        linkInput.required = false
        linkInput.readOnly = true
        const copy = document.createElement('button')
        copy.type = 'button'
        copy.textContent = 'Copy link'
        copy.addEventListener('click', async () => {
            try {
                if (!navigator.clipboard) throw Error('Clipboard unavailable')
                await navigator.clipboard.writeText(linkInput.value)
                copy.textContent = 'Copied'
            } catch {
                linkInput.focus()
                linkInput.select()
                copy.textContent = 'Select and copy the link'
            }
        })
        linkRow.append(linkLabel, copy)
        const updateLink = () => {
            linkRow.hidden = !album.is_public || !album.public_token
            linkInput.value = linkRow.hidden ? '' : `${location.origin}/shared/${encodeURIComponent(album.public_token)}`
            copy.textContent = 'Copy link'
        }
        updateLink()
        const members = document.createElement('div')
        const renderMembers = () => {
            members.replaceChildren()
            for (const member of album.members || []) {
                const row = document.createElement('p')
                row.textContent = `${member.user_id} · ${member.role === 'contributor' ? 'Can add photos' : 'Can view'} `
                const remove = document.createElement('button')
                remove.type = 'button'
                remove.className = 'danger'
                remove.textContent = 'Remove access'
                remove.setAttribute('aria-label', `Remove access for ${member.user_id}`)
                remove.addEventListener('click', async () => {
                    remove.disabled = true
                    try {
                        await api(`/api/albums/${encodeURIComponent(id)}/members/${encodeURIComponent(member.user_id)}`, {
                            method: 'DELETE',
                        })
                        album.members = album.members.filter(item => item.user_id !== member.user_id)
                        renderMembers()
                        invite.querySelector('input').focus()
                    } catch (error) {
                        const status = dialog.querySelector('.dialog-status')
                        status.textContent = error.message
                        status.hidden = false
                        status.setAttribute('role', 'alert')
                        remove.disabled = false
                    }
                })
                row.append(remove)
                members.append(row)
            }
        }
        renderMembers()
        dialogForm('Share album', [description, invite, role, share, linkWarning, linkRow, members], async form => {
            const updated = await api(`/api/albums/${encodeURIComponent(id)}`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ isPublic: form.elements.isPublic.checked }),
            })
            Object.assign(album, updated)
            updateLink()
            const userId = form.elements.userId.value.trim()
            if (userId) {
                const member = await api(`/api/albums/${encodeURIComponent(id)}/members`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId, role: form.elements.role.value }),
                })
                album.members = [...(album.members || []).filter(item => item.user_id !== userId), member]
                form.elements.userId.value = ''
                renderMembers()
            }
            if (state.activeAlbum?.id === id) Object.assign(state.activeAlbum, album)
            await loadAlbums()
            const status = form.querySelector('.dialog-status')
            status.textContent = 'Sharing settings saved.'
            status.setAttribute('role', 'status')
            status.hidden = false
            return false
        }, { submitText: 'Save sharing', albumId: id })
    }
    manageButton?.addEventListener('click', () => {
        if (state.activeAlbum?.role === 'owner') shareAlbum(state.activeAlbum.id)
            .catch(error => showAlbumStatus(error.message, true))
    })
    document.querySelectorAll('.library-nav').forEach(button => button.addEventListener('click', async () => {
        if (window.matchMedia('(max-width: 48rem)').matches) setSidebarOpen(false)
        const request = ++state.searchRequest
        state.loadMoreFailed = false
        state.view = button.dataset.view
        state.month = ''
        state.selecting = false
        state.activeAlbum = null
        state.selected.clear()
        state.libraryTotal = 0
        state.libraryComplete = false
        const viewTitles = {
            library: 'Library', recent: 'Recent', favorites: 'Favorites', images: 'Images', videos: 'Videos', trash: 'Trash',
        }
        title.textContent = viewTitles[state.view] || 'Library'
        document.querySelectorAll('.library-nav').forEach(item => item.setAttribute('aria-current', item === button ? 'page' : 'false'))
        manageButton.hidden = true
        updateSelection()
        root.replaceChildren(Object.assign(document.createElement('span'), {
            className: 'loading-indicator',
        }))
        root.setAttribute('aria-busy', 'true')
        page.setAttribute('aria-busy', 'true')
        try {
            if (state.view === 'trash') { await searchLibrary(state.search); return }
            const recent = state.view === 'recent'
            const filesRequest = recent
                ? api(withFilters(`/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}?sort=uploaded&limit=100&offset=0`))
                : api(libraryMetadataUrl(0, state.view !== 'library'))
            const [filesResult, months] = await Promise.all([
                filesRequest,
                api(withSearch(`/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}/timeline`)),
            ])
            if (request !== state.searchRequest) return
            const files = recent ? filesResult : filesResult.items
            if (recent) {
                state.recentFiles = files
                state.recentOffset = files.length
            } else {
                state.allFiles = files
                state.offset = files.length
                state.libraryTotal = filesResult.total
                state.libraryComplete = files.length < filesResult.limit
            }
            state.months = months
            state.files = files
            updateUserLoadMore()
            renderFiles({ newest: true })
        } catch (error) {
            if (request === state.searchRequest) showError(error.message)
        }
    }))
    let searchTimer
    searchInput?.addEventListener('input', () => {
        clearTimeout(searchTimer)
        const search = searchInput.value.trim().slice(0, 120)
        searchTimer = setTimeout(() => searchLibrary(search), 250)
    })

    async function searchLibrary(search) {
        state.selected.clear()
        state.loadMoreFailed = false
        updateSelection()
        state.search = search
        const request = ++state.searchRequest
        root.replaceChildren(Object.assign(document.createElement('span'), {
            className: 'loading-indicator',
        }))
        root.setAttribute('aria-busy', 'true')
        page.setAttribute('aria-busy', 'true')
        loadMore.hidden = true
        try {
            if (state.view === 'trash') {
                const files = await api(appendQuery('/api/files/trash?limit=100&offset=0', new URLSearchParams({ search })))
                if (request !== state.searchRequest) return
                state.files = files
                state.trashOffset = files.length
                state.months = []
                loadMore.hidden = files.length < 100
            } else if (isPublic) {
                const album = await api(withFilters(`/api/albums/public/${encodeURIComponent(publicToken)}?limit=100&offset=0`))
                if (request !== state.searchRequest) return
                state.activeAlbum = album
                state.files = album.items
                state.albumOffset = album.items.length
                state.months = album.timeline || []
                loadMore.hidden = state.albumOffset >= album.total
            } else if (state.view === 'album' && state.activeAlbum) {
                const album = await api(withFilters(`/api/albums/${encodeURIComponent(state.activeAlbum.id)}?limit=100&offset=0`))
                if (request !== state.searchRequest) return
                state.activeAlbum = album
                state.files = album.items
                state.albumOffset = album.items.length
                state.months = album.timeline || []
                loadMore.hidden = state.albumOffset >= album.total
            } else if (state.view === 'recent') {
                const url = `/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}?sort=uploaded&limit=100&offset=0`
                const [files, months] = await Promise.all([
                    api(withFilters(url)),
                    api(withSearch(`/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}/timeline`)),
                ])
                if (request !== state.searchRequest) return
                state.recentFiles = files
                state.files = files
                state.recentOffset = files.length
                state.months = months
                updateUserLoadMore()
            } else {
                const [metadata, months] = await Promise.all([
                    api(libraryMetadataUrl(0, state.view !== 'library')),
                    api(withSearch(`/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}/timeline`)),
                ])
                if (request !== state.searchRequest) return
                state.allFiles = metadata.items
                state.files = metadata.items
                state.offset = metadata.items.length
                state.libraryTotal = metadata.total
                state.libraryComplete = metadata.items.length < metadata.limit
                state.months = months
                updateUserLoadMore()
            }
            if (request === state.searchRequest) renderFiles({ newest: true })
        } catch (error) {
            if (request === state.searchRequest) showError(error.message)
        }
    }
    const showLoadMoreError = error => {
        state.loadMoreFailed = true
        loadMore.hidden = false
        loadMore.textContent = state.view === 'library' ? 'Retry loading older photos' : error.message
        loadMore.title = error.message
    }
    loadMore?.addEventListener('click', () => {
        state.loadMoreFailed = false
        loadMore.hidden = state.view === 'library'
        loadMore.removeAttribute('title')
        loadMoreFiles().catch(showLoadMoreError)
    })
    const moreObserver = new IntersectionObserver(entries => {
        const bounds = document.querySelector('#scroll-sentinel')?.getBoundingClientRect()
        const canLoadMore = state.view === 'library' ? !state.libraryComplete : !loadMore.hidden
        if (entries.some(entry => entry.isIntersecting) && bounds?.top < window.innerHeight + 600
            && bounds.bottom > -600 && root.getAttribute('aria-busy') !== 'true' && canLoadMore
            && !state.loadMoreFailed && !loadMore.disabled) {
            loadMoreFiles().catch(showLoadMoreError)
        }
    }, { rootMargin: '600px' })
    const sentinel = document.querySelector('#scroll-sentinel')
    if (sentinel) moreObserver.observe(sentinel)


    async function loadAlbums() {
        state.albums = await api('/api/albums')
        renderSidebar()
    }
    async function loadMoreFiles() {
        const infiniteLibrary = !isPublic && state.view === 'library'
        if (loadMore.disabled || (loadMore.hidden && !infiniteLibrary)
            || (infiniteLibrary && state.libraryComplete)) return
        const request = state.searchRequest
        if (state.view === 'trash') {
            loadMore.disabled = true
            try {
                const files = await api(appendQuery(`/api/files/trash?limit=100&offset=${state.trashOffset}`,
                    new URLSearchParams({ search: state.search })))
                if (request !== state.searchRequest) return
                state.files.push(...files)
                state.trashOffset += files.length
                loadMore.hidden = files.length < 100
                renderFiles()
            } finally { loadMore.disabled = false }
            return
        }
        if (isPublic) {
            loadMore.disabled = true
            try {
                const url = `/api/albums/public/${encodeURIComponent(publicToken)}?limit=100&offset=${state.albumOffset}`
                const next = await api(withFilters(url))
                if (request !== state.searchRequest) return
                state.files.push(...next.items)
                state.albumOffset += next.items.length
                state.activeAlbum = next
                state.months = next.timeline || state.months
                loadMore.hidden = state.albumOffset >= next.total
                renderFiles()
            } finally { loadMore.disabled = false }
            return
        }
        if (!window.cdnAuthUser) return
        if (state.view === 'recent') {
            loadMore.disabled = true
            try {
                const next = await api(
                    withFilters(
                        `/api/files/user/${encodeURIComponent(window.cdnAuthUser.id)}?sort=uploaded&limit=100&offset=${state.recentOffset}`,
                    ),
                )
                if (request !== state.searchRequest) return
                state.recentOffset += next.length
                state.recentFiles.push(...next)
                state.files = state.recentFiles
                updateUserLoadMore()
                renderFiles()
            } finally { loadMore.disabled = false }
            return
        }
        if (state.view === 'album' && state.activeAlbum) {
            loadMore.disabled = true
            try {
                const url = `/api/albums/${encodeURIComponent(state.activeAlbum.id)}?limit=100&offset=${state.albumOffset}`
                const next = await api(withFilters(url))
                if (request !== state.searchRequest) return
                state.files.push(...next.items)
                state.activeAlbum = { ...next, items: state.files }
                state.months = next.timeline || state.months
                state.albumOffset += next.items.length
                loadMore.hidden = state.albumOffset >= next.total
                renderFiles()
            } finally { loadMore.disabled = false }
            return
        }
        loadMore.disabled = true
        try {
            const next = await api(libraryMetadataUrl(state.offset, state.view !== 'library'))
            if (request !== state.searchRequest) return
            if (!next.items.length) {
                state.libraryComplete = true
                updateUserLoadMore()
                return
            }
            state.offset += next.items.length
            state.libraryTotal = next.total
            state.libraryComplete = next.items.length < next.limit
            state.allFiles.push(...next.items)
            state.files = state.allFiles
            updateUserLoadMore()
            renderFiles({ preservePosition: true })
        } finally { loadMore.disabled = false }
    }
    if (isPublic) {
        document.querySelector('.library-sidebar')?.remove()
        page.style.gridTemplateColumns = 'minmax(0,1fr)'
        Promise.all([api(withFilters(`/api/albums/public/${encodeURIComponent(publicToken)}?limit=100&offset=0`))]).then(([album]) => {
            title.textContent = album.name
            state.files = album.items
            state.months = album.timeline || []
            state.albumOffset = album.items.length
            state.activeAlbum = album
            loadMore.hidden = state.albumOffset >= album.total
            renderFiles()
        }).catch(error => showError(error.message))
    } else {
        window.cdnAuth.then(async auth => {
            if (!auth?.id) return location.replace('/login?returnTo=%2Fgallery')
            window.cdnAuthUser = auth
            const request = state.searchRequest
            const [, metadata, months] = await Promise.all([
                loadAlbums(),
                api(libraryMetadataUrl(0, false)),
                api(`/api/files/user/${encodeURIComponent(auth.id)}/timeline`),
            ])
            if (request !== state.searchRequest) return
            state.allFiles = metadata.items
            state.files = metadata.items
            state.months = months
            state.offset = metadata.items.length
            state.libraryTotal = metadata.total
            state.libraryComplete = metadata.items.length < metadata.limit
            updateUserLoadMore()
            renderFiles({ newest: true })
        }).catch(error => showError(error.message || 'The photo library could not be loaded.'))
    }
})()
