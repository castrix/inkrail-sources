import { listedChapterCount, metadata } from './catalog'
import { clean, numberId, origin } from './links'
import { request } from './network'

type Ref = { id: number; order: number; title?:string; name?:string }
type Params = { id:string }

// Use the reader's own 100-chapter ranges. Reject incomplete directories
// so a temporary gap can never replace a complete local index.
export async function chapters({id}:Params, context?:{signal?:AbortSignal}) {
  const listed = listedChapterCount(numberId(id))
  let total = 0
  let next = 1
  const ordered = new Map<number, Ref>()
  const ids = new Set<string>()
  const controller = new AbortController()
  const signal = context?.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal
  const early = new Map<number,Promise<Ref[]>>()
  async function readRange(start:number,end:number) {
    const url = origin + '/api/chapters/' + numberId(id) + '?start=' + start + '&end=' + end
    const response = await request(url,signal)
    const body = await response.json() as {chapters?:Ref[]}
    if (!Array.isArray(body.chapters)) throw Error('WTR-LAB chapter list unavailable.')
    return body.chapters
  }
  async function loadRange() {
    while (next <= total && !signal.aborted) {
      const start = next
      next += 100
      const end = Math.min(start + 99,total)
      const refs = await (early.get(start) ?? readRange(start,end))
      for (const ref of refs) {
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
    signal.throwIfAborted()
    const details = metadata({id})
    // Start up to four full ranges alongside the title, leaving one slot for
    // its metadata. Only the verified title sets the final chapter count.
    for (let start = 1; start + 99 <= Math.min(listed,400); start += 100) {
      const range = readRange(start,start+99)
      early.set(start,range)
      // The consumer awaits the original promise once metadata is available.
      void range.catch(() => undefined)
    }
    const book = await details
    total = book.chapterCount
    if (!Number.isSafeInteger(total) || total <= 0 || total > 100_000) throw Error('WTR-LAB has no available chapter directory.')
    if (total < early.size * 100) {
      // A stale catalog may overstate the count. Ignore superseded ranges
      // and request the actual final partial range with exact boundaries.
      await Promise.all(early.values())
      for (const start of early.keys()) if (start + 99 > total) early.delete(start)
    }
    await Promise.all(Array.from({length:Math.min(5,Math.ceil(total/100))},loadRange))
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
