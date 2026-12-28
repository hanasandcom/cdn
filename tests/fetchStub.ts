// Bun exposes preconnect on fetch even when a test only needs a fixed response.
export function fetchStub(respond: () => Promise<Response>): typeof fetch {
    return Object.assign(respond, { preconnect() {} })
}
