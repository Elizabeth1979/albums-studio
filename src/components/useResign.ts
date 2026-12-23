import { useEffect, useRef } from 'react'
import { RESIGN_AFTER_MS } from '../lib/photos'

/**
 * Calls `resign` shortly before the photo links signed when the screen opened
 * lapse, and again before each new set lapses.
 *
 * Signed links last an hour, so an album left open longer showed broken tiles,
 * viewer and slideshow. Checked each minute and on returning to the tab, because
 * a phone asleep in a pocket runs no timers and wakes long past the hour. A
 * `resign` that fails (returns false or throws) is tried again a minute later.
 */
export function useResign(resign: () => Promise<boolean>) {
  const latest = useRef(resign)
  useEffect(() => {
    latest.current = resign
  })

  useEffect(() => {
    let signedAt = Date.now()
    let running = false

    async function resignIfDue() {
      if (running || document.visibilityState === 'hidden') return
      if (Date.now() - signedAt < RESIGN_AFTER_MS) return
      running = true
      try {
        if (await latest.current()) signedAt = Date.now()
      } catch {
        // Tried again on the next check.
      } finally {
        running = false
      }
    }

    const timer = window.setInterval(() => void resignIfDue(), 60_000)
    const onVisible = () => void resignIfDue()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
}
