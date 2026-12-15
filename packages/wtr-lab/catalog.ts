import { load } from 'cheerio'
import manifest from './manifest.json'
import { clean, imageUrl, novelUrl, numberId, origin } from './links'
import { request } from './network'

type Row = {
  raw_id: number; slug: string; status: number; genres: number[]; tags: number[]
  data: {title: string; author?: string; description?: string; image?: string}
  author?: string; chapter_count: number; raw_chapter_count?: number; updated_at?: string; char_count?: number
}
type Tag = { value: number; label: string }
type SearchPage = { series: Row[]; count: string | number; tags?: { ungrouped?: Tag[] } }
type BookPage = { serie: { serie_data: Row }; tags?: { title:string }[] }
type Filters = { page?:number; query?:string; sort?:string; order?:string; status?:string; minRating?:string
  genre?:string; excludeGenre?:string; minChapters?:string; minReviews?:string; tag?:string; excludeTag?:string }
const orderBy = new Map([
  ['weekly-views','weekly_rank'], ['daily-views','daily_rank'], ['monthly-views','monthly_rank'],
  ['recently-added','date'], ['last-updated','update'], ['rating','rating'], ['weighted-rating','weighted'],
  ['reviews','total_rate'], ['chapters','chapter'], ['name','name']
])
// Genre IDs are the site's one-based positions. Entry zero is the All option.
const genres = manifest.filters.find(field => field.key === 'genre')!.options!
const statusNames = ['Ongoing','Completed','Hiatus']
const tags = new Map<number, string>()
const tagIds = new Map<string, number>()
// Finder results already contain the canonical path. Using it saves the
// generic /novel redirect while still validating the returned book ID.
const catalogPaths = new Map<string,{href:string,until:number,count:number}>()
export function listedChapterCount(id:string) {
  const row = catalogPaths.get(id)
  return row && row.until > Date.now() && Number.isSafeInteger(row.count) && row.count <= 100_000 ? row.count : 0
}

async function pageData<T>(url: string, signal?:AbortSignal): Promise<T> {
  const html = await (await request(url,signal)).text()
  const json = load(html)('script#__NEXT_DATA__').text()
  if (!json) {
    if (/Just a moment|Verify you are human/i.test(html)) throw Error('WAITING_FOR_ACCESS')
    throw Error('WTR-LAB page data is unavailable.')
  }
  const props = JSON.parse(json)?.props?.pageProps
  if (!props) throw Error('WTR-LAB did not return a catalog or novel.')
  return props
}

function summary(row: Row, labels: string[]) {
  const id = numberId(row.raw_id)
  const sourceUrl = novelUrl(id, row.slug)
  const titleOriginal = clean(row.data?.title)
  if (!titleOriginal) throw Error('WTR-LAB did not provide a book title.')
  const categories = (row.genres || []).map(n => genres[n]).filter(Boolean)
  const chapterCount = Number(row.chapter_count)
  return {
    sourceNovelId:id, sourceUrl, indexUrl:sourceUrl, titleOriginal, language:'en',
    author:clean(row.data.author) || clean(row.author) || null,
    coverUrl:imageUrl(row.data.image), category:categories.join(', ') || null,
    sourceStatus:statusNames[row.status] || null, chapterCount,
    tags:[...new Set(labels.filter(Boolean))]
  }
}

async function finder(params: URLSearchParams, signal?:AbortSignal) {
  const result = await pageData<SearchPage>(origin + '/en/novel-finder?' + params, signal)
  if (!Array.isArray(result.series) || !Number.isFinite(Number(result.count))) throw Error('WTR-LAB returned an invalid novel list.')
  // Every finder page includes its public tag dictionary. Reuse it for
  // clickable metadata and custom tag searches, without a per-title fetch.
  for (const tag of result.tags?.ungrouped || []) {
    if (!tag.label || !Number.isInteger(tag.value)) continue
    tags.set(tag.value, tag.label)
    tagIds.set(tag.label.toLowerCase(), tag.value)
  }
  return result
}

export async function catalog(options: Filters = {}, context?: {signal?:AbortSignal}) {
  const page = options.page || 1
  const params = new URLSearchParams({
    orderBy:orderBy.get(options.sort || 'weekly-views') || 'weekly_rank',
    order:options.order === 'ascending' ? 'asc' : 'desc',
    release_status:'released', page:String(page)
  })
  if (clean(options.query)) params.set('text',clean(options.query))
  if (options.status && ['ongoing','completed','hiatus'].includes(options.status)) params.set('status', options.status)
  for (const [key, value] of [['minc', options.minChapters], ['minr', options.minRating], ['minrc', options.minReviews]]) {
    if (value && /^\d{1,6}(?:\.\d)?$/.test(value)) params.set(key!, value)
  }
  const genre = genres.indexOf(options.genre || '')
  const excluded = genres.indexOf(options.excludeGenre || '')
  if (genre > 0 && genre === excluded) throw Error('Choose different genres to include and exclude.')
  if (genre > 0) params.set('gi',String(genre))
  if (excluded > 0) params.set('ge',String(excluded))
  const includeTag = clean(options.tag).toLowerCase()
  const excludeTag = clean(options.excludeTag).toLowerCase()
  if (includeTag || excludeTag) {
    if (includeTag === excludeTag) throw Error('Choose different tags to include and exclude.')
    if (!tagIds.size) await finder(new URLSearchParams('page=1'), context?.signal)
    for (const [key,value] of [['ti',includeTag],['te',excludeTag]]) {
      if (!value) continue
      const id = tagIds.get(value)
      if (!id) throw Error('WTR-LAB could not find that tag. Use the full tag name.')
      params.set(key!,String(id))
    }
  }
  const { series, count } = await finder(params,context?.signal)
  const results = series.filter(row => row.raw_id && row.data?.title).map(row => {
    const labels = (row.tags || []).map(id => tags.get(id)).filter((name): name is string => !!name)
    const item = summary(row, labels.slice(0,8))
    catalogPaths.delete(item.sourceNovelId)
    catalogPaths.set(item.sourceNovelId, {href:item.sourceUrl,count:item.chapterCount,until:Date.now()+120_000})
    if (catalogPaths.size > 128) catalogPaths.delete(catalogPaths.keys().next().value!)
    return item
  })
  return { results, hasNext: series.length > 0 && page * 10 < Number(count) }
}

const recent = new Map<string, { until:number; promise:Promise<Awaited<ReturnType<typeof readBook>>> }>()
async function readBook(id:string) {
  const recentPath = catalogPaths.get(id)
  const fallback = novelUrl(id)
  const url = recentPath && recentPath.until > Date.now() ? recentPath.href : fallback
  const { serie, tags } = await pageData<BookPage>(url).catch(error => {
    if (url === fallback || ![404,410].includes(error?.statusCode)) throw error
    catalogPaths.delete(id)
    return pageData<BookPage>(fallback)
  })
  const row = serie?.serie_data
  if (!row || String(row.raw_id) !== id) throw Error('WTR-LAB returned a different novel.')
  return {
    ...summary(row, (tags || []).map(t => clean(t.title))),
    description:clean(row.data.description) || null,
    sourceUpdatedAt:row.updated_at && Number.isFinite(Date.parse(row.updated_at)) ? new Date(row.updated_at).toISOString() : null,
    wordCountLabel:row.char_count ? row.char_count.toLocaleString('en-US') + ' characters' : null
  }
}

// Inkrail opens metadata and the chapter directory concurrently.
export function metadata({id, forceRefresh}:{id:string; forceRefresh?:boolean}) {
  numberId(id)
  const cached = recent.get(id)
  if (!forceRefresh && cached && cached.until > Date.now()) return cached.promise
  if (recent.size >= 32) recent.delete(recent.keys().next().value!)
  const promise = readBook(id)
  recent.set(id,{until:Date.now()+45_000,promise})
  promise.catch(() => { if (recent.get(id)?.promise === promise) recent.delete(id) })
  return promise
}
