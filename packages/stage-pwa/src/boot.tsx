// The app itself; main.tsx loads it once the kept settings are back in localStorage (#1162).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'react-grid-layout/css/styles.css'
// The designs' fonts ship with the app (#1077): no request to Google, the same faces offline on stage.
// Each file covers a unicode range and loads only when a page uses it.
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource/ibm-plex-mono/700.css'
import '@fontsource-variable/manrope'
import '@fontsource-variable/archivo'
import '@fontsource-variable/space-grotesk'
import './index.css'
import './i18n'
import App from './App.tsx'
import { installBackGuard } from './lib/backNavigation'
import { lockViewport } from './lib/lockViewport'
import { installWheelScrollFallback } from './lib/wheelScrollFallback'
import { initTheme } from './store/useThemeStore'
import { installConsoleCapture } from './lib/debugLog'
import { startLongFrameMonitor } from './lib/longFrameMonitor'
import { startDeviceVitals } from './lib/deviceVitals'
import { startLeadCheck } from './lib/leadCheck'
import { scheduleBootScreenLimit } from './lib/bootScreen'

initTheme()
// The start screen (index.html) never stays longer than its limit, whatever the app waits for.
scheduleBootScreenLimit()
lockViewport()
// Touchpad two-finger scrolling where the Android WebView ignores it (#1099).
installWheelScrollFallback()
installBackGuard()

// Live-Debug-Console (#14): mirror console output and uncaught errors into the in-app log.
installConsoleCapture()
// Long frames with their cause, when switched on (docs/26).
startLongFrameMonitor()
// This device's condition for Diagnose and the Geräte tab (2026-11-06).
startDeviceVitals()
// How much Play lead this device needs - reported, Bühne warns when the band's is too short.
startLeadCheck()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
