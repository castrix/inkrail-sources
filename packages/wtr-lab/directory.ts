import { metadata } from './catalog'
import { clean, numberId, origin } from './links'
import { request } from './network'

type Ref = { id: number; order: number; title?:string; name?:string }
type Params = { id:string }

// Use the reader's own 100-chapter ranges. Reject incomplete directories
// so a temporary gap can never replace a complete local index.
export async function chapters({id}:Params, context?:{signal?:AbortSignal}) {
  const book = await metadata({id})
  const total = book.chapterCount
  if (!Number.isSafeInteger(total) || total <= 0 || total > 100_000) throw Error('WTR-LAB has no available chapter directory.')
  let next = 1
  const ordered = new Map<number, Ref>()
  const ids = new Set<string>()
  const controller = new AbortController()
  const signal = context?.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal
  async function loadRange() {
    while (next <= total && !signal.aborted) {
      const start = next
      next += 100
      const end = Math.min(start + 99,total)
      const url = origin + '/api/chapters/' + numberId(id) + '?start=' + start + '&end=' + end
      const response = await request(url, signal)
      const body = await response.json() as { chapters?:Ref[] }
      if (!Array.isArray(body.chapters)) throw Error('WTR-LAB chapter list unavailable.')
      for (const ref of body.chapters) {
        const key = numberId(ref.id)
        if (!Number.isInteger(ref.order) || ref.order < start || ref.order > end || ordered.has(ref.order) || ids.has(key)) {
          throw Error('WTR-LAB returned inconsistent chapter numbers.')
        }
        ordered.set(ref.order, ref)
        ids.add(key)
      }
    }
  }
  try {
    await Promise.all(Array.from({length:Math.min(3,Math.ceil(total/100))},loadRange))
    signal.throwIfAborted()
    if (ordered.size !== total) throw Error('WTR-LAB returned an incomplete chapter list. Try refreshing the novel.')
    const chapters = Array.from({length:total}, (_,i) => {
      const chapter = ordered.get(i+1)!
      return {
        sourceChapterId:String(chapter.id), sourceUrl:book.sourceUrl + '/chapter-' + chapter.order,
        position:chapter.order, titleOriginal:clean(chapter.title) || clean(chapter.name) || 'Chapter ' + chapter.order, kind:'MAIN' as const
      }
    })
    return { chapters, complete:true, expectedCount:total }
  } finally { controller.abort() }
}
