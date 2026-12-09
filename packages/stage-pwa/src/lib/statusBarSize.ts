import { useEffect } from 'react'
import { useStatusBarPrefsStore } from '../store/useStatusBarPrefsStore'

/** Puts this device's status bar size on <html> as --sb-status-bar-scale (index.css) - also while
 * the bar itself is hidden, so the space kept in its place has the same height. */
export function useStatusBarSizeVar(): void {
  const sizePercent = useStatusBarPrefsStore((state) => state.sizePercent)
  useEffect(() => {
    document.documentElement.style.setProperty('--sb-status-bar-scale', String(sizePercent / 100))
  }, [sizePercent])
}
