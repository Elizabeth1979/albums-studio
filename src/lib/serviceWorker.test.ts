import source from '../../public/sw.js?raw'
import { describe, expect, it, vi } from 'vitest'

type FetchEvent = { request: Request; respondWith: (answer: Promise<Response>) => void }

/** Runs public/sw.js against stand-ins for the browser, and answers its fetches with `reply`. */
function serviceWorker(reply: Response) {
  const listeners = new Map<string, (event: FetchEvent) => void>()
  const stored: string[] = []
  const cache = { put: vi.fn(async (request: Request) => void stored.push(request.url)) }
  const scope = {
    addEventListener: (type: string, listener: (event: FetchEvent) => void) => listeners.set(type, listener),
    location: { origin: 'https://albums.test' },
  }
  const caches = { match: async () => undefined, open: async () => cache }

  new Function('self', 'caches', 'fetch', source)(
    scope,
    caches,
    async () => reply,
  )

  return {
    stored,
    async get(path: string) {
      let answer: Promise<Response> | undefined
      listeners.get('fetch')?.({
        request: new Request(`https://albums.test${path}`),
        respondWith: (given) => (answer = given),
      })
      return answer
    },
  }
}

describe('the service worker', () => {
  it('caches a hashed script', async () => {
    const worker = serviceWorker(new Response('code', { headers: { 'Content-Type': 'text/javascript' } }))

    await worker.get('/assets/index-Bx81kQ2a.js')

    expect(worker.stored).toEqual(['https://albums.test/assets/index-Bx81kQ2a.js'])
  })

  it('never caches the page under an asset’s name', async () => {
    // The host answers an asset from an older build with the page itself and a
    // 200. Cached, that page stood in for the script for good.
    const worker = serviceWorker(new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }))

    const answer = await worker.get('/assets/index-Bx81kQ2a.js')

    expect((await answer)?.status).toBe(200)
    expect(worker.stored).toEqual([])
  })
})
