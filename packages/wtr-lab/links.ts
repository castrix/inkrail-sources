export const origin = 'https://wtr-lab.com'
export const imageOrigin = 'https://img.wtr-lab.com'

export function clean(value: unknown) {
  // Use the same visible form as the site's catalog for alternate names.
  return typeof value === 'string' ? value.replace(/%\{([^|{}]+)\|[^{}]+\}/g, '$1').trim() : ''
}

export function numberId(id: string | number) {
  const value = String(id)
  if (!/^[1-9]\d{0,12}$/.test(value)) throw Error('Invalid WTR-LAB identifier.')
  return value
}

export function novelUrl(id: string, slug = 'novel') {
  // A title can be renamed. The public book URL canonicalizes by raw ID.
  const path = /^[a-z0-9_-]+$/i.test(slug) ? slug : 'novel'
  return origin + '/en/novel/' + numberId(id) + '/' + path
}

export function parseLink(value: string) {
  const link = new URL(value)
  const parts = link.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?novel\/(\d+)\/([\w-]+)(?:\/(?:chapter-(\d+)|continue))?\/?$/i)
  if (link.origin !== origin || link.username || link.password || !parts) throw Error('Paste a WTR-LAB novel or chapter link.')
  return { id: numberId(parts[1]), slug: parts[2], chapter: parts[3] && numberId(parts[3]) }
}

export function imageUrl(src: unknown) {
  if (typeof src !== 'string' || !URL.canParse(src, origin)) return null
  const url = new URL(src, origin)
  if (url.username || url.password || url.origin !== imageOrigin || !url.pathname.startsWith('/cdn/')) return null
  return url.href
}
