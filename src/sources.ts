import { parseTwkanIndex, parseTwkanLanding } from './parsers/twkan'
import type { NovelMetadata, ParsedIndex } from './parsers/types'
import { fetchHtml } from './transport'

const directTitles = new Map<string, { until:number, value:NovelMetadata }>()
export async function fetchTwkanMetadata(novelId: string, landing?:string, refresh = false): Promise<NovelMetadata> {
  // A one-result search redirects to the actual book page. Parse it once
  // and let the subsequent open reuse that same validated record.
  if (landing) {
    try {
      const value = parseTwkanLanding(landing, novelId)
      directTitles.set(novelId,{until:Date.now()+45_000,value})
      if (directTitles.size > 24) directTitles.delete(directTitles.keys().next().value!)
      return value
    } catch { /* An incomplete search response still needs the normal landing page. */ }
  }
  const prior = directTitles.get(novelId)
  if (!refresh && prior && prior.until > Date.now()) return prior.value
  directTitles.delete(novelId)
  const landingUrl = `https://twkan.com/book/${novelId}.html`
  let response = await fetchHtml(landingUrl)
  try {
    return parseTwkanLanding(response.html, novelId)
  } catch {
    response = await fetchHtml(landingUrl, { forceBrowser: true })
    return parseTwkanLanding(response.html, novelId)
  }
}

export async function fetchTwkanDirectory(novelId: string, indexUrl = `https://twkan.com/book/${novelId}/index.html`): Promise<{ parsed: ParsedIndex, transport: string }> {
  let response = await fetchHtml(indexUrl)
  let parsed = parseTwkanIndex(response.html, novelId)
  if (!parsed.complete) {
    const expandedResponse = await fetchHtml(`https://twkan.com/ajax_novels/chapterlist/${novelId}.html`)
    const expanded = parseTwkanIndex(expandedResponse.html, novelId)
    if (expanded.chapters.length >= (parsed.expectedCount || 1)) {
      response = expandedResponse
      parsed = expanded
    } else {
      response = await fetchHtml(indexUrl, { forceBrowser: true, expandDirectory: true })
      parsed = parseTwkanIndex(response.html, novelId)
    }
  }
  if (!parsed.chapters.length) throw new Error('TWKAN index contained no chapters')
  return { parsed, transport: response.transport }
}
