import type { Page } from 'playwright'
import { clean, novelUrl, numberId, origin, parseLink } from './links'
import { session, browserContext, nativeSession } from './session'
import { sourceRateLimitError } from '../../src/source-rate-limit'

type Chapter = { bookId:string; id:string; url:string }

export function readerTarget({bookId, id, url}:Chapter) {
  const link = parseLink(url)
  numberId(id)
  if (!link.chapter || link.id !== numberId(bookId)) throw Error('Chapter does not belong to this WTR-LAB novel.')
  return { url:novelUrl(link.id,link.slug) + '/chapter-' + link.chapter, order:link.chapter }
}

const hosts = new Set(['wtr-lab.com', 'assets.wtr-lab.com', 'static.wtr-lab.com', 'translate-pa.googleapis.com', 'challenges.cloudflare.com'])

export async function readPage(page:Page, input:Chapter) {
  const { url, order } = readerTarget(input)
  const root = '#chapter-' + order
  const rows = root + ' .chapter-body > [data-line]'
  const gate = root + ' .turnstile-challenge, #challenge-running, .cf-turnstile'
  const chapter = page.locator(root)
  // A single reader view may preload its neighbours. Only request the selected
  // chapter, and never submit an unlock, login or account action for the reader.
  await page.route('**/*',route => {
    const req = route.request()
    const target = new URL(req.url())
    if (target.protocol !== 'https:' || !hosts.has(target.hostname) ||
        ['font','image','media'].includes(req.resourceType())) return route.abort()
    if (target.origin === origin && req.method() !== 'GET' && req.method() !== 'HEAD') {
      if (target.pathname !== '/api/reader/get') return route.abort()
      try { if (String(req.postDataJSON()?.chapter_no) !== order) return route.abort() }
      catch { return route.abort() }
    }
    return route.fallback()
  })
  page.on('popup', popup => { void popup.close().catch(() => {}) })
  const response = await page.goto(url,{waitUntil:'domcontentloaded',timeout:18_000})
  if (response?.status() === 429) throw sourceRateLimitError(response.headers()['retry-after'] || null)
  if (response?.status() === 403 || /Just a moment|Verify you are human/i.test(await page.title())) throw Error('WAITING_FOR_ACCESS')
  if (!response?.ok()) throw Error('WTR-LAB chapter page unavailable.')
  const opened = parseLink(page.url())
  if (opened.chapter !== order || opened.id !== input.bookId) throw Error('Unexpected WTR-LAB chapter redirect.')
  const ref = await page.locator('#__NEXT_DATA__').first().textContent({timeout:3000})
  const record = JSON.parse(ref || '{}').props?.pageProps?.serie?.chapter
  if (!record?.id || String(record.id) !== input.id) throw Error('The WTR-LAB chapter changed. Refresh the novel first.')

  // Prefer the site's normal selection. If this translation requires an
  // account or tickets, the public Web tab may still be available.
  const locked = chapter.getByText(/translation requires registration|unlock chapter|login to read|chapter is locked/i).first()
  const content = page.locator(rows).first()
  const challenge = page.locator(gate).first()
  await content.or(challenge).or(locked).first().waitFor({state:'attached',timeout:12_000}).catch(() => {})
  if (await challenge.count()) throw Error('WAITING_FOR_ACCESS')
  if (!await content.count() && await locked.count()) {
    const web = page.getByRole('button',{name:'Web',exact:true}).first()
    if (!await web.isVisible() || await web.getAttribute('aria-pressed') === 'true') throw Error('WAITING_FOR_ACCESS')
    await web.click({timeout:2500})
    await content.or(challenge).first().waitFor({state:'attached',timeout:9_000}).catch(() => {})
  }
  if (await challenge.count() || (await locked.count() && !await content.count())) throw Error('WAITING_FOR_ACCESS')
  if (!await content.count()) throw Error('WTR-LAB chapter text is unavailable.')
  // Web translation replaces the original lines asynchronously. Never store
  // the untranslated placeholder as English, or the next chapter in the feed.
  await page.waitForFunction(selector => {
    const lines = Array.from(document.querySelectorAll<HTMLElement>(selector))
    const text = lines.slice(lines.length > 1 ? 1 : 0).map(el => el.innerText).join(' ')
    return text.trim() && (text.match(/[\u3400-\u9fff]/g)?.length || 0) < Math.max(2,text.length / 10)
  }, rows, {timeout:10_000}).catch(() => { throw Error('WTR-LAB did not finish the English translation.') })
  const lines = await page.locator(rows).evaluateAll(nodes => nodes.map(node => ({
    text:(node as HTMLElement).innerText.trim(),
    heading:node.getAttribute('data-line') === '0' && !!node.querySelector(':scope > b')
  })))
  return chapterText(lines,record.title,order)
}

function chapterText(lines:Array<{text:string;heading:boolean}>,title:unknown,order:string) {
  const titleOriginal = clean(lines[0]?.heading && lines[0].text) || clean(title) || 'Chapter ' + order
  const paragraphs = lines.filter(line => !line.heading).map(line => line.text).filter(Boolean)
  if (!paragraphs.length) throw Error('WTR-LAB returned an empty chapter.')
  return { titleOriginal, paragraphs, publishedAt:null }
}

export async function chapter(input:Chapter, context?:{signal?:AbortSignal}) {
  readerTarget(input)
  context?.signal?.throwIfAborted()
  if (session.hasManualWindow() && (await session.status()).status === 'VERIFICATION_REQUIRED') throw Error('WAITING_FOR_ACCESS')
  if(nativeSession) {
    const {url,order}=readerTarget(input)
    const result=await nativeSession.read(url,false,context?.signal)
    if(result.chapterId!==input.id) throw Error('The WTR-LAB chapter changed. Refresh the novel first.')
    return chapterText(result.lines || [],result.title,order)
  }
  const page = await (await browserContext(true)).newPage()
  const cancel = () => { void page.close().catch(() => {}) }
  context?.signal?.addEventListener('abort', cancel, {once:true})
  try {
    context?.signal?.throwIfAborted()
    return await readPage(page,input)
  } finally {
    context?.signal?.removeEventListener('abort',cancel)
    await page.close().catch(() => {})
  }
}
