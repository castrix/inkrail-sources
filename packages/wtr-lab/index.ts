import { catalog, metadata } from './catalog'
import { chapters } from './directory'
import { asset } from './network'
import { parseLink } from './links'
import { chapter } from './reader'
import { browser } from './session'

export default {
  search:catalog, browse:catalog, metadata, chapters, chapter, asset, browser,
  resolve({ url }:{ url:string }) { return { id:parseLink(url).id } }
}
