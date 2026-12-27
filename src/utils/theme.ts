import type { FastifyRequest } from 'fastify'

export type Theme = 'light' | 'dark'

const preferencesCookie = 'hanasand_theme_preferences'
const legacyCookie = 'theme'

export function getCdnTheme(req: FastifyRequest): Theme {
    const cookies = new Map<string, string[]>()
    for (const part of req.headers.cookie?.split(';') || []) {
        const separator = part.indexOf('=')
        if (separator < 0) continue
        const key = part.slice(0, separator).trim()
        try {
            const values = cookies.get(key) || []
            values.push(decodeURIComponent(part.slice(separator + 1).trim()))
            cookies.set(key, values)
        } catch {
            // Invalid values are ignored; the default is the current CDN dark theme.
        }
    }

    let preference: Theme | undefined
    for (const value of cookies.get(preferencesCookie) || []) {
        try {
            const parsed = JSON.parse(value) as Record<string, unknown> | null
            if (parsed?.cdn === 'light' || parsed?.cdn === 'dark') preference = parsed.cdn
        } catch {
            // Ignore malformed duplicate values while retaining any valid preference.
        }
    }
    if (preference) return preference

    const legacy = cookies.get(legacyCookie)?.at(-1)
    return legacy === 'light' ? 'light' : 'dark'
}

export function themeControl(theme: Theme) {
    const next = theme === 'dark' ? 'light' : 'dark'
    const icon = next === 'light' ? '☼' : '☾'
    return `<button class="theme-toggle" type="button" data-theme-toggle
aria-label="Switch to ${next} mode" title="Switch to ${next} mode">${icon}</button>`
}

export const themeControlScript = `<script>
document.querySelectorAll('[data-theme-toggle]').forEach(button => {
    const updateLabel = () => {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
        button.textContent = next === 'light' ? '☼' : '☾'
        button.setAttribute('aria-label', 'Switch to ' + next + ' mode')
        button.title = 'Switch to ' + next + ' mode'
    }
    updateLabel()
    button.addEventListener('click', () => {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
        document.documentElement.dataset.theme = next
        const preferences = {}
        document.cookie.split(';').map(value => value.trim())
            .filter(value => value.startsWith('hanasand_theme_preferences='))
            .forEach(cookie => {
                try {
                    const parsed = JSON.parse(decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1)))
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) Object.assign(preferences, parsed)
                } catch { /* Ignore malformed duplicates but keep any valid sibling preferences. */ }
            })
        preferences.cdn = next
        document.cookie = 'hanasand_theme_preferences=' + encodeURIComponent(JSON.stringify(preferences))
            + '; Path=/; Domain=.hanasand.com; Max-Age=31536000; SameSite=Lax; Secure'
        updateLabel()
    })
})
</script>`
