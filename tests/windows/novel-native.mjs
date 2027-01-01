import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {build} from 'esbuild'

const sdk=resolve(process.argv[2])
const root=mkdtempSync(resolve('work/novel-windows-fixture-'))
const dir=join(root,'browser-engines','novel')
mkdirSync(dir,{recursive:true})
const pinned=JSON.parse(readFileSync('src/windows/novel-host.json','utf8'))
const hash=f=>createHash('sha256').update(readFileSync(f)).digest('hex')
const core='Microsoft.Web.WebView2.Core.dll'
const exe='Inkrail.Novel.v2.exe'
for(const name of [core,'WebView2Loader.dll']) {
  assert.equal(hash(join(sdk,name)),pinned[name])
  copyFileSync(join(sdk,name),join(dir,name))
}
execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/target:winexe','/platform:x64','/optimize+','/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:'+join(dir,core),'/out:'+join(dir,exe),resolve('src/windows/NovelSurface.cs'),resolve('src/windows/NovelViewer.cs'),resolve('tests/windows/NovelFixture.cs')],{windowsHide:true,stdio:'inherit'})
pinned[exe]=hash(join(dir,exe))
const out=join(root,'fixture.mjs')
await build({entryPoints:['packages/wtr-lab/index.ts'],outfile:out,bundle:true,packages:'external',format:'esm',platform:'node',
  plugins:[{name:'fixture-only',setup(builder){
    builder.onLoad({filter:/novel-host\.json$/},()=>({loader:'json',contents:JSON.stringify(pinned)}))
  }}]})
process.env.DATA_DIR=root
process.env.SCRAPER_DNS_ENABLED='false'
process.env.INKRAIL_SOURCE_CONFIG=JSON.stringify({browserEngine:'Windows WebView2'})
const {default:source}=await import(pathToFileURL(out))
const account=async(action,extra={})=>(await source.browser({action:'account',request:{action,...extra}})).step
const session=(action,extra={})=>source.browser({action,...extra})
const input={id:'44',bookId:'8',url:'https://wtr-lab.com/en/novel/8/test/chapter-2'}
try {
  assert.equal(await account('check'),'signed_out')
  assert.equal(await account('password',{password:'demo-only'}),'unavailable')
  assert.equal(await account('email',{email:'sample@example.invalid'}),'password')
  assert.equal(await account('password',{password:'demo-only'}),'signed_in')
  assert.equal((await session('status')).status,'READY')
  await session('close')
  assert.equal(source.verificationTab(),undefined)
  assert.equal(await account('check'),'signed_in')
  console.log('PASS email, password, signed-in status and isolated persistent profile')
  assert.deepEqual((await source.chapter(input)).paragraphs,['Demo line.'])
  console.log('PASS native reader reuses sign-in after closing')
  assert.equal(await account('disconnect'),'signed_out')
  assert.equal(await account('check'),'signed_out')
  console.log('PASS disconnect')
  assert.equal(await account('magicLink',{token:'bad&target=https://other.invalid'}),'unavailable')
  assert.equal(source.verificationTab(),undefined)
  await session('open',{signIn:true,viewport:{width:390,height:650}})
  const login=source.verificationTab()
  assert.equal(await account('magicLink',{token:'fixture_0123456789abcdef'}),'signed_in')
  assert.equal(source.verificationTab(),login)
  assert.equal((await session('status')).status,'READY')
  await session('close')
  assert.equal(await account('check'),'signed_in')
  assert.deepEqual((await source.chapter(input)).paragraphs,['Demo line.'])
  assert.equal(await account('disconnect'),'signed_out')
  assert.equal(await account('magicLink',{token:'fixture_0123456789abcdef'}),'signed_in')
  assert.equal(await account('disconnect'),'signed_out')
  console.log('PASS magic link from open and closed windows, persistent reader, invalid token rejected')
  await session('open',{signIn:true})
  for(let tries=0;tries<20 && (await session('status')).status!=='READY';tries++)await delay(250)
  assert.equal((await session('status')).accountStep,'signed_in')
  assert.ok(readFileSync(join(dir,'toolbar.png')).length>500)
  await source.verificationTab().setViewportSize({width:360,height:610})
  assert.ok((await source.verificationTab().screenshot()).length>500)
  await session('close')
  assert.equal(await account('check'),'signed_in')
  assert.equal(await account('disconnect'),'signed_out')
  console.log('PASS native paste field and button, masked and cleared, persistent sign-in, narrow viewport')
  await session('open',{verificationUrl:input.url,viewport:{width:390,height:640}})
  await delay(1000)
  assert.equal((await session('status')).status,'VERIFICATION_REQUIRED')
  const tab=source.verificationTab()
  assert.ok((await tab.screenshot()).length>500)
  await session('open',{verificationUrl:input.url,viewport:{width:440,height:680}})
  assert.equal(source.verificationTab(),tab)
  await session('close')
  await assert.rejects(source.chapter(input),/WAITING_FOR_ACCESS/)
  console.log('PASS verification view, tab handoff, closed state and gated reader')
}finally{await session('close')}
