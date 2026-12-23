import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveFile } from './saveFile'

describe('saveFile', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('releases the file only after the browser has had a minute to take it', () => {
    // Released at once, Safari and Firefox can cancel the download.
    vi.useFakeTimers()
    const create = vi.fn(() => 'blob:file')
    const revoke = vi.fn()
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    saveFile(new Blob(['a,b']), 'costs.csv')

    expect(click).toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(revoke).toHaveBeenCalledWith('blob:file')
  })
})
