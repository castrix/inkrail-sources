import { fetchHtml } from '../../src/transport'
import { parseTwkanPage, twkanSearchUrl } from '../../src/parsers/twkan'
import { fetchTwkanMetadata } from '../../src/sources'
import manifest from './manifest.json'

const ranks = new Map([
  ['weekly-popularity', 'weekvisit'], ['recommendations', 'allvote'],
  ['new-books', 'newhot'], ['monthly-votes', 'ticket']
])
// TWKAN's category IDs follow the order in its category picker, starting with All.
const categories = manifest.filters.find(field => field.key === 'category')!.options
const statuses = new Map([['ongoing', '連載'], ['completed', '全本']])

export function rankingUrl(sort: string, category: string, status: string, page: number) {
  const ranking = ranks.get(sort) || 'weekvisit'
  const genre = Math.max(0, categories.indexOf(category))
  const state = status === 'ongoing' ? 0 : status === 'completed' ? 1 : 2
  return `https://twkan.com/novels/${ranking}_${genre}_${state}_${page}.html`
}

export async function catalog({ query = '', page = 1, sort = '', category = 'all', status = 'all' } = {}) {
  const term = query.trim()
  const url = term ? twkanSearchUrl(term, page) : rankingUrl(sort, category, status, page)
  const { html, finalUrl } = await fetchHtml(url)
  const direct = finalUrl?.match(/^https:\/\/(?:www\.)?twkan\.com\/book\/(\d+)\.html(?:[?#]|$)/)?.[1]
  const parsed = parseTwkanPage(html, page)
  const items = direct ? [await fetchTwkanMetadata(direct, html)] : parsed.results
  if (!term && !items.length && !parsed.hasList && category === 'all' && status === 'all' && page === 1) throw new Error('TWKAN did not return a ranking list.')
  // Search has its own order. Apply the two facets to its returned matches while
  // keeping its next-page link, even if this particular page has no matches.
  const results = items.filter(item => !term || (
    (category === 'all' || item.category === category) &&
    (!statuses.has(status) || item.sourceStatus === statuses.get(status))
  )).map(item => ({
    ...item, category: item.category || (categories.includes(category) && category !== 'all' ? category : null),
    indexUrl: `https://twkan.com/book/${item.sourceNovelId}/index.html`, language: 'zh-Hant'
  }))
  return { results, hasNext: !direct && parsed.hasNext }
}
