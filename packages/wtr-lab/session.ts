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

export const session = createSourceBrowser({
  name:'wtr-lab', locale:'en-US', verificationPage,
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

export function browser({action, verificationUrl}:{action:string; verificationUrl?:string}) {
  if (action === 'open') return session.open(verificationUrl)
  if (action === 'close') return session.close()
  return session.status()
}
