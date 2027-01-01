import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { scraperDnsStatus } from '../scraper-dns'
import { sourceRateLimitError } from '../source-rate-limit'
import { dataRoot } from '../storage'
import { PipeTab, type Size } from './pipe-tab'
import pins from './novel-host.json'

const origins = { 'wtr-lab':'https://wtr-lab.com', twkan:'https://twkan.com' }
type Site = keyof typeof origins
type Result = { state:string; html?:string; chapterId?:string; title?:string; lines?:Array<{text:string; heading:boolean}> }
const directory = () => resolve(dataRoot(),'browser-engines','novel')
const loginPath='/en/auth/login?callbackUrl=%2Fen%2Fnovel-list'
export type AccountRequest = {action:'magicLink';token:string} | {action:'check'|'disconnect'} | {action:'email';email:string} | {action:'password';password:string}
const desktop = {width:900,height:800}
const executable = 'Inkrail.Novel.v2.exe'
export function nativeNovelEnabled() {
  const config = JSON.parse(process.env.INKRAIL_SOURCE_CONFIG || '{}')
  return process.platform === 'win32' && process.arch === 'x64' && config.browserEngine === 'Windows WebView2'
}

class NovelTab extends PipeTab {
  static async create(site:Site) {
    const cwd = directory()
    if (!Object.keys(pins).every(name => existsSync(resolve(cwd, name)))) {
      throw Error('Install the Windows novel helper or choose Chromium in Source settings.')
    }
    for (const [name,sha] of Object.entries(pins)) {
      if(createHash('sha256').update(readFileSync(resolve(cwd,name))).digest('hex') !== sha) throw Error('Browser installation changed.')
    }
    const env:NodeJS.ProcessEnv={}
    for(const name of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles','ProgramFiles(x86)','ProgramData']) {
      if(process.env[name]) env[name]=process.env[name]
    }
    const dns=await scraperDnsStatus()
    if(dns.enabled) {
      if(!Number.isInteger(dns.proxyPort) || !dns.proxyPort || dns.proxyPort>65535 || dns.proxyPort<1) throw Error('Source DNS unavailable.')
      env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--proxy-server=http://127.0.0.1:'+dns.proxyPort
    }
    const child=spawn(resolve(cwd,executable),[], {cwd,env,windowsHide:true,stdio:'pipe'})
    const tab=new NovelTab(child,new URL(origins[site]),desktop)
    try { await tab.call('open',{site,...desktop},20000); return tab }
    catch(error){tab.end();throw error}
  }
  async present(path?:string,viewport?:Size) {
    const size=viewport || desktop
    await this.call('present',{path,...size,remote:!!viewport})
    this.size=size
  }
  account(){return this.call<Result>('account',{},9500)}
  disconnect(){return this.call<Result>('disconnect',{},15000)}
  submit(op:'email'|'password',value:string){return this.call<Result>(op,{value,revision:this.revision})}
  navigate(path:string){return this.call('navigate',{path})}
  snapshot(expand:boolean){return this.call<Result>('snapshot',{expand},8500)}
}

export function createNovelSession(site:Site, verificationPage:(hint?:string)=>string) {
  let manual:NovelTab|undefined, target:string|undefined
  const pathFor=(address:string)=>{
    const url=new URL(address)
    if(url.origin!==origins[site] || url.username || url.password) throw Error('Invalid source URL.')
    return url.pathname+url.search
  }
  const verificationTab=()=>manual && !manual.isClosed() ? manual : undefined
  const hasManualWindow=()=>!!verificationTab()
  const state=(status:'CLOSED'|'READY'|'VERIFICATION_REQUIRED'|'ERROR')=>({status,canClose:hasManualWindow()})
  let changing=false, privateForm=false, readers=0, accountVerified=false
  const busy=()=>Object.assign(Error('A browser action is in progress.'),{code:'BROWSER_BUSY'})
  async function status(){
    const tab=verificationTab()
    if(!tab)return state('CLOSED')
    try {
      let result=(await tab.status()).state || 'error'
      if(result==='check_account' && site==='wtr-lab' && target!==loginPath){
        target=loginPath
        accountVerified=false
      }
      if(target===loginPath) {
        if(result==='check_account' || result==='ok') {
          if(!accountVerified)accountVerified=(await tab.account()).state==='signed_in'
          result=accountVerified?'signed_in':'signed_out'
        } else accountVerified=false
        if(tab!==verificationTab())return state('CLOSED')
        const accountStep=['error','rate_limited'].includes(result)?'unavailable':result
        return {...state(accountStep==='signed_in'?'READY':accountStep==='unavailable'?'ERROR':'VERIFICATION_REQUIRED'),accountStep}
      }
      return state(result==='ok'?'READY':result==='error' || result==='rate_limited'?'ERROR':'VERIFICATION_REQUIRED')
    }catch{return state(tab.isClosed()?'CLOSED':'ERROR')}
  }
  async function present(path:string,viewport?:Size) {
    let tab=verificationTab()
    if(!tab) {
      tab=manual=await NovelTab.create(site)
      target=undefined
    }
    if(target!==path)accountVerified=false
    await tab.present(target!==path ? path : undefined,viewport)
    target=path
    return tab
  }
  async function open(hint?:string,viewport?:Size,signIn=false) {
    if(changing)throw busy()
    changing=true
    try{
      if(signIn && site!=='wtr-lab')throw Error('Unsupported sign-in.')
      const path=signIn?loginPath:pathFor(verificationPage(hint))
      await present(path,viewport)
      return await status()
    }finally{changing=false}
  }
  async function closeTab(){
    const tab=manual
    manual=undefined;target=undefined;accountVerified=false
    await tab?.close()
    return state('CLOSED')
  }
  async function close(){
    if(changing)throw busy()
    changing=true
    try{return await closeTab()}finally{changing=false}
  }

  // Only an explicit owner request enters the account flow. A login page
  // must not be mistaken for a chapter, or the catalog for a signed-in user.
  async function account(request:AccountRequest){
    if(site!=='wtr-lab')return {step:'unavailable'}
    if(changing || (readers && request.action==='disconnect'))return {step:'busy'}
    changing=true
    let temporary:NovelTab|undefined
    try{
      if(request.action==='magicLink'){
        if(typeof request.token!=='string' || !/^[A-Za-z0-9_-]{16,512}$/.test(request.token))return {step:'unavailable'}
        // Fixed HTTPS origin and return path. The tab identity, status replies
        // and any subsequent PC handoff never contain the one-use token.
        privateForm=true
        accountVerified=false
        const tab=verificationTab() || (manual=await NovelTab.create(site))
        target=loginPath
        await tab.present('/auth/magic-link?token='+encodeURIComponent(request.token)+'&target=%2Fen%2Fnovel-list',tab.viewportSize())
        const until=Date.now()+18000
        let nextCheck=0
        while(Date.now()<until){
          await delay(300)
          const result=await tab.status()
          if(result.state==='loading')continue
          if(result.state==='external')return {step:'external'}
          if(result.state==='error' || result.state==='rate_limited')return {step:'unavailable'}
          if(Date.now()<nextCheck)continue
          const checked=await tab.account()
          if(checked.state==='signed_in'){
            accountVerified=true
            return {step:'signed_in'}
          }
          if(result.state==='verification')return {step:'verification'}
          if(result.state==='email' || result.state==='password')return {step:'signed_out'}
          nextCheck=Date.now()+2000
        }
        return {step:'unavailable'}
      }
      if(request.action==='disconnect'){
        await closeTab()
        temporary=await NovelTab.create(site)
        return {step:(await temporary.disconnect()).state}
      }
      if(request.action==='check'){
        let tab=verificationTab()
        if(!tab) {
          tab=temporary=await NovelTab.create(site)
          await tab.navigate('/en/novel-list')
        }
        const until=Date.now()+16000
        while(Date.now()<until){
          const result=await tab.account()
          if(result.state!=='loading') {
            accountVerified=result.state==='signed_in'
            return {step:result.state}
          }
          await delay(200)
        }
        return {step:'unavailable'}
      }
      if(request.action!=='email' && request.action!=='password')return {step:'unavailable'}
      const current=verificationTab()
      if(current && target!==loginPath)return {step:'busy'}
      if(request.action==='password' && !current)return {step:'unavailable'}
      privateForm=true
      const tab=current || await present(loginPath,{width:420,height:720})
      const until=Date.now()+15000
      let step=(await tab.status()).state
      while(step==='loading' && Date.now()<until) {
        await delay(250)
        step=(await tab.status()).state
      }
      if(step!==request.action)return {step:step==='check_account'?(await tab.account()).state:step}
      const value=request.action==='email'?request.email:request.password
      if(!value || typeof value!=='string')return {step:'unavailable'}
      const submitted=await tab.submit(request.action,value)
      if(submitted.state!=='submitted')return {step:'unavailable'}
      const end=Date.now()+10500
      while(Date.now()<end){
        await delay(400)
        const next=(await tab.status()).state
        if(next===step || next==='loading')continue
        if(next==='check_account')return {step:(await tab.account()).state}
        return {step:next}
      }
      return {step:'invalid_credentials'}
    }finally{
      await temporary?.close()
      privateForm=false
      changing=false
    }
  }
  // Separate inaccessible background controllers share only this source's
  // WebView2 profile. They cannot replace the owner's verification view.
  async function read(address:string,expand=false,signal?:AbortSignal){
    const path=pathFor(address)
    signal?.throwIfAborted()
    if(hasManualWindow() && (await status()).status!=='READY')throw Error('WAITING_FOR_ACCESS')
    if(changing)throw Error('WAITING_FOR_ACCESS')
    readers++
    const tab=await NovelTab.create(site).catch(e=>{readers--;throw e})
    const cancel=()=>{void tab.close()}
    signal?.addEventListener('abort',cancel,{once:true})
    try {
      signal?.throwIfAborted()
      await tab.navigate(path)
      const until=Date.now()+28000
      while(Date.now()<until){
        signal?.throwIfAborted()
        const result=await tab.snapshot(expand)
        if(result.state==='ok')return result
        if(result.state==='rate_limited')throw sourceRateLimitError(null)
        if(result.state==='verification')throw Error('WAITING_FOR_ACCESS')
        if(result.state==='error')throw Error('Browser page unavailable.')
        await delay(result.state==='expanded'?550:250,undefined,{signal})
      }
      throw Error('WAITING_FOR_ACCESS')
    }finally{
      signal?.removeEventListener('abort',cancel)
      await tab.close()
      readers--
    }
  }
  return {open,close,status,verificationTab:()=>privateForm?undefined:verificationTab(),hasManualWindow,read,account}
}
