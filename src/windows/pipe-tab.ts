import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
export type Size = {width:number;height:number}
type Point = {x:number;y:number}
export type ViewResult = {html?:string; path?:string; data?:string; status?:number; mime?:string; range?:string; state?:string; accountPage?:boolean; width?:number; height?:number; jpeg?:string; image?:string}
type Pending = {resolve:(v:ViewResult)=>void; reject:(err:Error)=>void; timer:NodeJS.Timeout}
const changed = () => Object.assign(new Error('The browser changed.'), {code:'VIEW_CHANGED'})
const ended = () => Object.assign(new Error('The browser is closed.'), {code:'VIEW_ENDED'})

// Implements the small surface used by the existing owner-bound stream.
export abstract class PipeTab extends EventEmitter {
  private proc:ChildProcessWithoutNullStreams
  private sequence=0
  private pending=new Map<number,Pending>()
  protected revision=-1
  private closed=false
  protected size:Size
  private cursor?:Point
  protected address:string
  protected constructor(child:ChildProcessWithoutNullStreams,url:URL,viewport?:Size) {
    super()
    this.address=url.href
    this.size=viewport || {width:600,height:780}
    this.proc=child
    child.stderr.resume()
    child.once('error',()=>this.end())
    child.once('exit',()=>this.end())
    child.stdin.on('error',()=>this.end())
    child.stdout.setEncoding('utf8')
    let fragments:string[]=[],length=0
    child.stdout.on('data',(chunk:string)=>{
      let start=0
      while(start < chunk.length && !this.closed) {
        const at=chunk.indexOf('\n',start)
        const piece=chunk.slice(start,at<0?chunk.length:at)
        length+=piece.length
        if (length>36*1024*1024) return this.end()
        fragments.push(piece)
        if(at<0)break
        const line=fragments.join('')
        length=0;fragments=[];start=at+1
        try {
          const msg=JSON.parse(line)
          if(!Number.isSafeInteger(msg.revision) || msg.revision<this.revision) return this.end()
          if(msg.revision!==this.revision) {
            this.revision=msg.revision
            this.emit('framenavigated',this)
          }
          const pending=this.pending.get(msg.id)
          if(!pending) continue
          clearTimeout(pending.timer)
          this.pending.delete(msg.id)
          if(msg.error) pending.reject(changed())
          else pending.resolve(msg.data)
        }catch {this.end()}
      }
    })
  }
  protected end() {
    if(this.closed)return
    this.closed=true
    for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(ended())}
    this.pending.clear()
    this.proc.stdin.end()
    this.emit('close')
  }
  protected call<T=ViewResult>(op:string, params:Record<string,unknown>={},timeout=5000):Promise<T>{
    if(this.closed || this.pending.size>=8) return Promise.reject(ended())
    const id=++this.sequence
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        this.pending.delete(id)
        reject(ended())
        this.end()
      },timeout)
      timer.unref()
      this.pending.set(id,{resolve: value => resolve(value as T),reject,timer})
      this.proc.stdin.write(JSON.stringify({id,op,...params})+'\n')
    })
  }
  async close() {
    if(this.closed)return
    try {await this.call('close')} catch{} finally{this.end()}
  }
  isClosed(){return this.closed}
  url(){return this.address}
  mainFrame(){return this}
  viewportSize(){return this.size}
  async setViewportSize(size:Size){
    const next=await this.call('size',{width:size.width,height:size.height})
    if(next.width!==size.width || next.height!==size.height) throw changed()
    this.size=size
  }
  status(){return this.call('status')}
  async screenshot(){
    const {jpeg}=await this.call('frame')
    if(!jpeg || typeof jpeg!=='string' || !jpeg.startsWith('/9j/') || jpeg.length>1398104) throw changed()
    return Buffer.from(jpeg,'base64')
  }
  // Only the existing live view can deliver owner gestures. A navigation
  // invalidates the current frame and its input, including in-flight taps.
  mouse={
    click:async (x:number,y:number)=>this.call('tap',{revision:this.revision,x,y}),
    move:async (x:number,y:number)=>{this.cursor={x,y}},
    wheel:async (_dx:number,dy:number)=>{
      const p=this.cursor
      this.cursor=undefined
      if(!p || !Number.isFinite(dy)) throw changed()
      await this.call('scroll',{...p,revision:this.revision,wheel:Math.max(-2048,Math.min(2048,Math.round(-dy)))})
    }
  }
}
