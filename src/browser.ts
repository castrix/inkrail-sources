import { createNovelSession, nativeNovelEnabled } from './windows/novel-session'
import { createSourceBrowser } from './source-browser'
import { sourceRateLimitError } from './source-rate-limit'

export function twkanVerificationPage(hint?: string) {
  if (typeof hint === 'string' && URL.canParse(hint)) {
    const url = new URL(hint)
    if (url.origin === 'https://twkan.com' && !url.username && !url.password && /^\/txt\/\d+\/\d+\/?$/.test(url.pathname)) {
      return url.origin + url.pathname
    }
  }
  return 'https://twkan.com/'
}

const chromium = createSourceBrowser({
  name:'twkan', allowRetarget:true, locale:'zh-TW', verificationPage:twkanVerificationPage,
  async ready(page, target) {
    if (!target.includes('/txt/')) return true
    const current = new URL(page.url())
    return current.origin + current.pathname === target && !!await page.locator('#txtcontent0').count()
  }
})

const nativeSession=nativeNovelEnabled() ? createNovelSession('twkan',twkanVerificationPage) : undefined
const session=nativeSession || chromium
export const hasManualTwkanWindow = session.hasManualWindow
export const openManualTwkanSession = session.open
export const closeManualTwkanSession = session.close
export const manualTwkanStatus = session.status
export const twkanVerificationTab = session.verificationTab

export async function fetchRendered(url: string, expandDirectory = false) {
  if(nativeSession) {
    const page=await nativeSession.read(url,expandDirectory)
    if(!page.html)throw Error('WAITING_FOR_ACCESS')
    return page.html
  }
  const browser = await chromium.context(true)
  if (hasManualTwkanWindow() && (await manualTwkanStatus()).status === 'VERIFICATION_REQUIRED') {
    throw new Error('WAITING_FOR_ACCESS')
  }
  const page = await browser.newPage()
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    const title = await page.title()
    const rendered = await page.content()
    if (/Just a moment|Attention Required/i.test(title) || /Verify you are human|id=["']challenge-running|cf-chl-widget/i.test(rendered)) {
      throw new Error('WAITING_FOR_ACCESS')
    }
    if (expandDirectory) {
      const expand = page.getByText(/點擊展開全部\d+章節目錄/)
      if (await expand.count()) {
        await expand.click()
        await page.waitForTimeout(500)
      }
    }
    return await page.content()
  } finally {
    await page.close()
  }
}

export async function fetchRenderedBinary(url: string, headers: Record<string, string> = {}) {
  const browser = await chromium.context(true)
  const response = await browser.request.get(url, { headers, timeout: 45_000 })
  if (response.status() === 429) throw sourceRateLimitError(response.headers()['retry-after'] || null)
  if (!response.ok()) throw new Error(`Browser asset download returned HTTP ${response.status()}`)
  return Buffer.from(await response.body())
}

export async function fetchRenderedText(url: string, headers: Record<string, string> = {}) {
  const browser = await chromium.context(true)
  const response = await browser.request.get(url, { headers, timeout: 45_000 })
  if (response.status() === 429) throw sourceRateLimitError(response.headers()['retry-after'] || null)
  const text = await response.text()
  if (!response.ok()) throw new Error(`Browser source request returned HTTP ${response.status()}`)
  if (/Just a moment|Attention Required|Verify you are human|captcha/i.test(text)) throw new Error('WAITING_FOR_ACCESS')
  return text
}
