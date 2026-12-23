import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RESIGN_AFTER_MS } from '../lib/photos'
import { useResign } from './useResign'

describe('useResign', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  async function minutes(count: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(count * 60_000)
    })
  }

  it('signs again before the hour-long links lapse, not before', async () => {
    const resign = vi.fn().mockResolvedValue(true)
    renderHook(() => useResign(resign))

    await minutes(RESIGN_AFTER_MS / 60_000 - 1)
    expect(resign).not.toHaveBeenCalled()

    await minutes(1)
    expect(resign).toHaveBeenCalledTimes(1)

    // The new links get their own hour.
    await minutes(1)
    expect(resign).toHaveBeenCalledTimes(1)
  })

  it('tries again a minute later when signing fails', async () => {
    const resign = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true)
    renderHook(() => useResign(resign))

    await minutes(RESIGN_AFTER_MS / 60_000)
    await minutes(1)

    expect(resign).toHaveBeenCalledTimes(2)
  })
})
