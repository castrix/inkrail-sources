import { afterAll, beforeAll, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import type { Browser } from 'playwright'
import { readPage } from '../packages/wtr-lab/reader'

// All requests are fulfilled from these synthetic fixtures, including the
// optional public Web tab. No account or external website is used.
let browser: Browser
const ref={id:'44',bookId:'8',url:'https://wtr-lab.com/en/novel/8/rail/chapter-2'}
const ready='<div data-line="0"><b>Second station</b></div><div data-line="1">First <strong>line</strong>.</div><div data-line="2">Last line.</div>'
const html = (content:string,id=44) => `<script type="application/json" id="__NEXT_DATA__">${JSON.stringify({props:{pageProps:{serie:{chapter:{id,title:'Next stop'}}}}})}</script>
<div id="chapter-2"><div class="chapter-body">${content}</div></div>
<div id="chapter-3"><div class="chapter-body"><div data-line="1">An adjacent chapter.</div></div></div>`

beforeAll(async () => {
  const from=process.env.INKRAIL_TEST_HOST
  const playwright: typeof import('playwright') = from ? createRequire(resolve(from,'package.json'))('playwright') : await import('playwright')
  browser=await playwright.chromium.launch({headless:true})
},30000)
afterAll(async ()=>{await browser?.close()})

async function read(body:string) {
  const context=await browser.newContext({serviceWorkers:'block'})
  try {
    await context.route('**/*',route=>route.request().url()===ref.url ?
      route.fulfill({body, contentType:'text/html; charset=utf-8'}) : route.abort())
    return await readPage(await context.newPage(),ref)
  } finally { await context.close() }
}

it('extracts just the requested chapter even when the page includes another', async () => {
  expect(await read(html(ready))).toEqual({titleOriginal:'Second station',paragraphs:['First line.','Last line.'],publishedAt:null})
})

it('uses the public Web tab when available without touching the unlock control',async () => {
  const buttons='<button onclick="document.querySelector(\'.chapter-body\').innerHTML=preview.innerHTML">Web</button>' +
    '<button onclick="document.body.remove()">Unlock</button><template id="preview">'+ready+'</template>'
  const chapter=await read(html('<div>AI Translation Requires Registration</div>')+buttons)
  expect(chapter.paragraphs).toHaveLength(2)
})

it('only accepts translated lines and waits for the reader to replace its placeholders', async () => {
  const content='<div data-line="0"><b>The platform</b></div><div data-line="1">等待翻譯的文字。</div>'
  const chapter=await read(html(content)+'<script>setTimeout(()=>document.querySelector(\'[data-line="1"]\').textContent="Translated.",100)</script>')
  expect(chapter.paragraphs).toEqual(['Translated.'])
})

it('never treats a gate, stale ID or login prompt as a downloaded chapter',async () => {
  await expect(read(html('<div class="turnstile-challenge">Security check required</div>'))).rejects.toThrow('WAITING_FOR_ACCESS')
  await expect(read(html('<div>AI Translation Requires Registration</div>'))).rejects.toThrow('WAITING_FOR_ACCESS')
  await expect(read(html(ready,45))).rejects.toThrow(/changed/)
})
