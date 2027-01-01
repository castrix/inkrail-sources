import { fetchTwkanMetadata, fetchTwkanDirectory } from '../../src/sources'
import { catalog } from './catalog'
import { parseTwkanChapter, parseTwkanNovelId } from '../../src/parsers/twkan'
import { fetchHtml } from '../../src/transport'
import { asset } from '../../src/asset'
import { openManualTwkanSession, manualTwkanStatus, closeManualTwkanSession, hasManualTwkanWindow, twkanVerificationTab } from '../../src/browser'
export default {
 search: catalog,
 browse: catalog,
 metadata: ({ id, forceRefresh }) => fetchTwkanMetadata(id, undefined, forceRefresh),
 chapters: async ({ id }) => (await fetchTwkanDirectory(id)).parsed,
 chapter: async ({ url }) => parseTwkanChapter((await fetchHtml(url, { forceBrowser: hasManualTwkanWindow(), timeout: 12_000 })).html),
 resolve: ({ url }) => ({ id: parseTwkanNovelId(url) }),
 verificationTab: twkanVerificationTab,
 browser: ({ action, verificationUrl, viewport }) => {
   if (action === 'open') return openManualTwkanSession(verificationUrl,viewport)
   if (action === 'close') return closeManualTwkanSession()
   return manualTwkanStatus()
 },
 asset
}
