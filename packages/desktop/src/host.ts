/** Runs the host inside the desktop app's utility process (#780) - the same node-host the laptop host runs. */
// By path, not by package name: the desktop package ships node-host at the same place relative to this file (scripts/stage.mjs).
import { main } from '../../node-host/dist/index.js'

// The host's own children (the add-on sandbox, yt-dlp's JavaScript runtime) start process.execPath - here Electron, which must then behave
// as plain Node instead of opening a second app. Set here, not in the utility process's environment: there it would break the host itself.
process.env.ELECTRON_RUN_AS_NODE = '1'

await main()
