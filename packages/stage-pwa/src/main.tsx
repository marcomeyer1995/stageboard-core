import { restoreDurableStorage } from './lib/durableStorage'

// The settings kept natively in the Android app (#1162) go back into localStorage before any module reads it - the app's stores
// read localStorage when they are created, so the app is loaded only afterwards.
void restoreDurableStorage().then(() => import('./boot'))
