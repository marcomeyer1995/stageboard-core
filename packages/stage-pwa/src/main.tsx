import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'react-grid-layout/css/styles.css'
import './index.css'
import './i18n'
import App from './App.tsx'
import { installBackGuard } from './lib/backNavigation'
import { lockViewport } from './lib/lockViewport'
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
