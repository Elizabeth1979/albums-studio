import { afterEach, describe, expect, it, vi } from 'vitest'
import { createImageProcessor } from './processor'

class SilentWorker {
  addEventListener() {}
  postMessage() {}
  terminate() {}
}

describe('createImageProcessor', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('settles every request still waiting when it is disposed', async () => {
    // Dropped instead, a waiting request never answered, and whatever awaited
    // it — downloaded photographs included — stayed in memory for good.
    vi.stubGlobal('Worker', SilentWorker)
    vi.stubGlobal('OffscreenCanvas', class {})
    const processor = createImageProcessor()

    const waiting = processor.measure(new Blob(['photo']))
    processor.dispose()

    await expect(waiting).rejects.toThrow('Image processing was stopped.')
  })
})
