import { describe, expect, it } from 'vitest'
import { mobileText } from '../packages/fanqie/mobile-api'
import { androidArgs, decodeResult } from '../packages/fanqie/android'
import { androidLink, appChapterText, type AppChapter } from '../packages/fanqie/parsers'

const bookId = '7600000000000000001'
const chapterId = '7600000000000000002'
const chapter = {
  bookId, itemId: chapterId, title: '第2章 春山', firstPassTime: '1700000000',
  isChapterLock: true, chapterWordNumber: '10', content: '<p>春风&amp;雨</p><p>花</p>'
}
const full = { bookId, chapterId, title: '第 2 章 春山', paragraphs: ['春风&雨', '花开满山坡。'] }

describe('Fanqie mobile reading', () => {
  it('opens the precise chapter via the Android app and rejects non-numeric IDs', () => {
    expect(androidLink(bookId, chapterId)).toBe('dragon1967://reading?bookId=' + bookId + '&chapterId=' + chapterId)
    expect(() => androidLink(bookId, chapterId + '&chapterId=3')).toThrow()
    expect(() => androidLink(bookId + "';id", chapterId)).toThrow()
  })

  it('checks the chapter opening and preserves the original web metadata', () => {
    expect(appChapterText(chapter, '', full)).toEqual({
      titleOriginal: chapter.title, publishedAt: '2023-11-14T22:13:20.000Z', paragraphs: full.paragraphs
    })
  })

  it.each([
    { bookId: chapterId }, { chapterId: bookId }, { title: '第3章 春山' },
    { paragraphs: ['冬风&雨', full.paragraphs[1]] }, { paragraphs: ['春风&雨', '花'] },
    { paragraphs: [...full.paragraphs, '广告'] }, { paragraphs: ['春风&雨', '花开\uFFFD山坡。'] },
    { paragraphs: ['春风&雨', '花开\n山坡。'] }, { paragraphs: ['春风&雨', '花开\ue123山坡。'] },
    { paragraphs: null }, { paragraphs: [6] }, { paragraphs: [] }, { title: null }
  ])('rejects a mismatched or incomplete response %#', changes => {
    expect(() => appChapterText(chapter, '', { ...full, ...changes } as AppChapter)).toThrow('WAITING_FOR_ACCESS')
  })

  it('cannot accept a preview as a successful import even if the listed size matches', () => {
    for (const changes of [{ chapterWordNumber: '5' }, { content: '' }, { chapterWordNumber: 'bad' }, { isChapterLock: false }]) {
      expect(() => appChapterText({ ...chapter, ...changes }, '', full)).toThrow('WAITING_FOR_ACCESS')
    }
    expect(() => appChapterText({ ...chapter, chapterWordNumber: '5' }, '', { ...full, paragraphs: ['春风&雨', '花'] })).toThrow('WAITING_FOR_ACCESS')
  })
})

describe('Fanqie Android helper protocol', () => {
  it('passes only validated IDs and encoded content to the dedicated reader', () => {
    const args = androidArgs({ ...chapter, title: "Quote ' & $()字" }, '')
    expect(args.open).toEqual(['shell', "am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '" +
      androidLink(bookId, chapterId) + "' -p com.dragon.read"])
    expect(args.read.join(' ')).not.toMatch(/[$()&']/)
    expect(Buffer.from(args.read[args.read.indexOf('title') + 1]!, 'base64url').toString()).toBe("Quote ' & $()字")
    expect(() => androidArgs({ ...chapter, itemId: '1;echo' }, '')).toThrow()
    expect(() => androidArgs({ ...chapter, isChapterLock: false }, '')).toThrow()
  })

  it('accepts only a complete successful instrumentation result', () => {
    const frame = 'INSTRUMENTATION_RESULT: chapter=' + Buffer.from(JSON.stringify(full)).toString('base64') + '\r\n'
    expect(decodeResult(frame + 'INSTRUMENTATION_CODE: -1\r\n')).toEqual(full)
    expect(() => decodeResult(frame + 'INSTRUMENTATION_CODE: 0')).toThrow('WAITING_FOR_ACCESS')
    expect(() => decodeResult('INSTRUMENTATION_RESULT: chapter=YQ==\nINSTRUMENTATION_CODE: -1')).toThrow('WAITING_FOR_ACCESS')
  })
})

describe('Fanqie guest HTTP responses', () => {
  const plain = {
    title: full.title, book_id: bookId, item_id: chapterId,
    content: '<p>春风&amp;雨</p><p>花开满山坡。</p>'
  }
  it('accepts independently verified HTML and plain text', () => {
    for (const content of [plain.content, full.paragraphs.join('\n\n')]) {
      expect(mobileText({ code: 0, data: { ...plain, content } }, chapter, '')).toEqual(full)
    }
  })
  it('does not accept arbitrary payloads, status messages or mislabeled text', () => {
    for (const value of [null, {}, { code: 1, data: plain }, ...[
      { content: 'b3BhcXVl' }, { content: '<p>春风&amp;雨</p>' }, { content: '' },
      { item_id: bookId }, { book_id: chapterId }, { title: '第1章' }
    ].map(change => ({ code: 0, data: { ...plain, ...change } }))]) {
      expect(mobileText(value, chapter, '')).toBeUndefined()
    }
  })
})
