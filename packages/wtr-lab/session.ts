import { createNovelSession, nativeNovelEnabled, type AccountRequest } from '../../src/windows/novel-session'
import { createSourceBrowser } from '../../src/source-browser'
import { novelUrl, origin, parseLink } from './links'

export function verificationPage(hint?:string) {
  if (hint) {
    try {
      const link = parseLink(hint)
      if (link.chapter) return novelUrl(link.id,link.slug) + '/chapter-' + link.chapter
    } catch { /* Fall back to a public same-origin page, never an arbitrary address. */ }
  }
  return origin + '/en/novel-list'
}

const chromium = createSourceBrowser({
  name:'wtr-lab', allowRetarget:true, locale:'en-US', verificationPage,
  async ready(page, target) {
    const current = new URL(page.url())
    if (current.origin !== origin) return false
    const chapter = target.match(/\/chapter-(\d+)$/)?.[1]
    if (!chapter) return !!await page.locator('a[href*="/novel/"]').count()
    const expected = parseLink(target)
    const opened = parseLink(current.href)
    return opened.id === expected.id && opened.chapter === chapter &&
      !!await page.locator('#chapter-' + chapter + ' .chapter-body > [data-line]').count()
  }
})

export const nativeSession = nativeNovelEnabled() ? createNovelSession('wtr-lab',verificationPage) : undefined
export const session = nativeSession || chromium
export const browserContext = chromium.context

export function browser({action, verificationUrl, viewport, signIn, request}:{
  action:string; verificationUrl?:string; viewport?:{width:number;height:number}; signIn?:boolean; request?:AccountRequest
}) {
  if(action==='account')return nativeSession && request ? nativeSession.account(request) : {step:'unavailable'}
  if(action==='open' && signIn) {
    if(!nativeSession)throw Error('Windows WebView2 is required for sign-in.')
    return nativeSession.open(undefined,viewport,true)
  }
  if (action === 'open') return session.open(verificationUrl,viewport)
  if (action === 'close') return session.close()
  return session.status()
}
