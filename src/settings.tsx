// The panel's two switches, kept in the plugin's storage (`storage:own`). Both are on until the owner turns them off.
// The worker reads `checkForUpdates` under the same key (CHECK_KEY in src/update.ts).
import { atom } from 'orca'

/** Job token use, account usage lines and finished task tokens. */
export const showUsage = atom('showUsage', true, { persist: 'storage' })
/** The release check of this panel: Orca's catalog copy on disk, or GitHub's tags at most every 6 hours. */
export const checkForUpdates = atom('checkForUpdates', true, { persist: 'storage' })
