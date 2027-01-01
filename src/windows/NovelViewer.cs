// Fixed-origin WebView2 session for Inkrail novels. Only the signed source
// can open the inherited pipes. No listening port or profile import.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

internal sealed partial class NovelViewer : Form {

    string origin, path; bool expanded, selectedWeb;
    readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=36*1024*1024};
    readonly NovelSurface surface=new NovelSurface();
    Panel magicBar;
    TextBox magicField;
    Label magicLabel;
    Button magicButton;
    readonly StreamWriter output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)) { AutoFlush=true };
    readonly StreamReader input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8);
    readonly Timer expiry=new Timer {Interval=10*60*1000};
    CoreWebView2 browser;
    bool presented;
    ulong documentId;
    bool failed;
    int revision;
    bool navigating=true, ended;
    long documentStatus;
    DateTime lastAction=DateTime.UtcNow;
    sealed class Message {
        public int id {get;set;}
        public string op {get;set;}
        public string path {get;set;}
        public string site {get;set;}
        public string value {get;set;}
        public bool expand {get;set;}
        public int width {get;set;}
        public int height {get;set;}
        public int revision {get;set;}
        public int x {get;set;}
        public int y {get;set;}
        public int wheel {get;set;}
        public bool remote {get;set;}
    }
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread] static void Main() {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        using(var viewer=new NovelViewer()) {
            var handle=viewer.Handle;
            viewer.BeginInvoke(new Action(viewer.Serve));
            Application.Run();
        }
    }
    NovelViewer(){
        Text="Inkrail";
        StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;
        AutoScaleMode=AutoScaleMode.None;
        surface.Dock=DockStyle.Fill;
        Controls.Add(surface);
        FormClosing += delegate { End(); };
        expiry.Interval=15000;
        expiry.Tick+=delegate { if((DateTime.UtcNow-lastAction).TotalMinutes > (presented ? 10 : 3)) End(); };
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    void End(){
        if(ended)return;
        ended=true;
        expiry.Stop();
        try{ surface.Detach(); }catch{}
        Application.ExitThread();
    }
    void SizeView(Message msg){
        if(msg.width<320||msg.width>960||msg.height<160||msg.height>1080) throw new ArgumentOutOfRangeException();
        ClientSize=new Size(msg.width,msg.height+(magicBar==null?0:magicBar.Height));
        PerformLayout();
        if(surface.ClientSize!=new Size(msg.width,msg.height)) throw new InvalidOperationException();
    }

    // This is a native control outside the page and the streamed verification
    // surface. Only an explicit click or Enter may navigate the current tab.
    void EnsureMagicBar(){
        if(magicBar!=null || origin!="https://wtr-lab.com")return;
        magicBar=new Panel {Dock=DockStyle.Top,Height=50,BackColor=Color.FromArgb(30,34,39),Font=new Font("Segoe UI",14,GraphicsUnit.Pixel)};
        magicLabel=new Label {Text="Paste magic link",ForeColor=Color.White,TextAlign=ContentAlignment.MiddleLeft};
        magicField=new TextBox {UseSystemPasswordChar=true,MaxLength=2048,AccessibleName="Paste magic link",AutoCompleteMode=AutoCompleteMode.None};
        magicButton=new Button {Text="Use magic link",Enabled=false,FlatStyle=FlatStyle.Flat,BackColor=Color.FromArgb(255,192,150),ForeColor=Color.FromArgb(30,34,39)};
        magicButton.FlatAppearance.BorderSize=0;
        magicBar.Controls.AddRange(new Control[]{magicLabel,magicField,magicButton});
        magicBar.Resize+=delegate{
            int width=magicBar.ClientSize.Width;
            int start=width<500?10:145;
            magicLabel.Visible=width>=500;
            magicLabel.SetBounds(12,0,130,50);
            magicField.SetBounds(start,(50-magicField.Height)/2,Math.Max(60,width-start-145),magicField.Height);
            magicButton.SetBounds(width-135,9,124,32);
        };
        magicField.TextChanged+=delegate{
            magicButton.Enabled=magicField.TextLength>0;
            magicLabel.Text="Paste magic link";
            magicLabel.ForeColor=Color.White;
        };
        magicField.KeyDown+=(o,e)=>{
            if(e.KeyCode!=Keys.Enter)return;
            e.SuppressKeyPress=true;
            UseMagicLink();
        };
        magicButton.Click+=delegate { UseMagicLink(); };
        Controls.Add(magicBar);
        magicBar.SendToBack();
    }
    static string MagicPath(string value){
        if(String.IsNullOrWhiteSpace(value) || value.Length>2048)return null;
        var raw=value.Trim().Replace("\\&","&").Replace("&amp;","&");
        var match=Regex.Match(raw,@"\Ahttps://wtr-lab\.com/auth/magic-link\?([^#\s\\]+)\z",RegexOptions.CultureInvariant|RegexOptions.IgnoreCase);
        if(!match.Success)return null;
        string token=null, target=null;
        foreach(var part in match.Groups[1].Value.Split('&')){
            int at=part.IndexOf('=');
            if(at<1)return null;
            var key=Uri.UnescapeDataString(part.Substring(0,at));
            var item=Uri.UnescapeDataString(part.Substring(at+1));
            if(key=="token" && token==null)token=item;
            else if(key=="target" && target==null)target=item;
            else return null;
        }
        if(target!=null && !Regex.IsMatch(target,@"\A/[a-zA-Z]{2}(?:-[a-zA-Z]{2})?/novel-list/?\z"))return null;
        if(token==null || !Regex.IsMatch(token,@"\A[A-Za-z0-9_-]{16,512}\z"))return null;
        return "/auth/magic-link?token="+token+"&target=%2Fen%2Fnovel-list";
    }
    void UseMagicLink(){
        if(!presented || !Visible || ended || origin!="https://wtr-lab.com")return;
        var address=MagicPath(magicField.Text);
        magicField.Clear();
        magicField.ClearUndo();
        if(address==null){
            magicLabel.Text="Invalid link";
            magicLabel.ForeColor=Color.LightSalmon;
            magicField.Focus();
            return;
        }
        lastAction=DateTime.UtcNow;
        magicLabel.Text="Opening\u2026";
        try { Navigate(address); }
        catch {magicLabel.Text="Try again"; }
    }
    bool Allowed(string address) {
        Uri url;
        return Uri.TryCreate(address,UriKind.Absolute,out url) && url.UserInfo=="" &&
            url.GetLeftPart(UriPartial.Authority)==origin;
    }
    // Only a visible PC window may follow an interactive login redirect.
    // Neither the live viewer nor form submission can operate off WTR-LAB.
    bool LoginProvider(string address) {
        Uri u;
        return presented && Visible && origin=="https://wtr-lab.com" &&
            Uri.TryCreate(address,UriKind.Absolute,out u) && u.Scheme=="https" && u.IsDefaultPort &&
            u.UserInfo=="" && (u.Host=="accounts.google.com" || u.Host=="github.com" || u.Host=="discord.com");
    }
    async Task<object> CheckAccount() {
        if(origin!="https://wtr-lab.com")throw new InvalidOperationException();
        if(navigating || browser.Source=="about:blank")return new {state="loading"};
        if(!Allowed(browser.Source))return new {state="external"};
        if(failed || documentStatus>=400)return new {state="unavailable"};
        var before=revision;
        // Evaluate inside this control only. A boolean state is the only value
        // returned by the page. No session object crosses the browser boundary.
        const string check=@"(async()=>{
          if(location.origin!=='https://wtr-lab.com')return 'unavailable';
          try{
            const r=await fetch('/api/auth/get-session',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6500)});
            if(!r.ok)return 'unavailable';
            const data=await r.json();
            if(data===null || data?.user===null)return 'signed_out';
            return data?.user?.id && data?.session ? 'signed_in' : 'unavailable';
          }catch{return 'unavailable'}
        })()";
        var payload=json.Serialize(new {expression=check,awaitPromise=true,returnByValue=true});
        var response=await browser.CallDevToolsProtocolMethodAsync("Runtime.evaluate",payload);
        if(before!=revision || navigating || !Allowed(browser.Source))return new {state="loading"};
        var result=json.Deserialize<AccountEvaluation>(response);
        var state=result!=null && result.result!=null ? result.result.value : null;
        return new {state=state=="signed_in" || state=="signed_out" ? state : "unavailable"};
    }
    sealed class AccountEvaluation { public AccountValue result {get;set;} }
    sealed class AccountValue { public string value {get;set;} }

    async Task<object> SubmitField(Message msg) {
        if(!presented || origin!="https://wtr-lab.com" || !Allowed(browser.Source) || navigating ||
            new Uri(browser.Source).AbsolutePath!="/en/auth/login" || msg.revision!=revision)
            return new {state="unavailable"};
        bool email=msg.op=="email";
        if(String.IsNullOrEmpty(msg.value) || msg.value.Length>(email?254:512))throw new ArgumentException();
        // Follow the live email-first form. Never submit a registration, reset,
        // OTP or other unrelated form. Leave unexpected steps to the PC user.
        const string submit=@"(({type,value})=>{
          if(location.origin!=='https://wtr-lab.com' || location.pathname!=='/en/auth/login')return false;
          const visible=el=>el && !el.disabled && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden';
          const fields=[...document.querySelectorAll('form input')].filter(el=>el.type===type && visible(el));
          if(fields.length!==1)return false;
          const el=fields[0], form=el.form, action=new URL(form.action);
          const button=[...form.querySelectorAll('button[type=submit]')].find(visible);
          if(el.value || !button || form.target || action.origin!==location.origin || action.pathname!==location.pathname ||
             action.username || action.password || el.autocomplete==='new-password' || button.hasAttribute('formaction'))return false;
          const label=button.innerText.trim();
          if(type==='email' ? !/^continue with email$/i.test(label) : !/^(?:sign in|log in|login|continue|sign in with password)$/i.test(label))return false;
          const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
          set.call(el,value);
          el.dispatchEvent(new Event('input',{bubbles:true}));
          el.dispatchEvent(new Event('change',{bubbles:true}));
          if(!el.checkValidity() || el.value!==value){set.call(el,'');return false}
          // This site handles form submission in JavaScript. Prevent native
          // navigation even if the site's handler is not installed yet.
          form.addEventListener('submit',event=>event.preventDefault(),{once:true});
          form.requestSubmit(button);
          return true;
        })";
        string values=json.Serialize(new {type=email?"email":"password",value=msg.value});
        msg.value=null;
        var submitted=await browser.ExecuteScriptAsync(submit+"("+values+")");
        return new {state=submitted=="true" ? "submitted" : "unavailable"};
    }

    partial void InstallFixture(CoreWebView2Environment environment);
    async Task Open(Message msg) {
        if(browser!=null)throw new InvalidOperationException();
        if(msg.site=="twkan")origin="https://twkan.com";
        else if(msg.site=="wtr-lab")origin="https://wtr-lab.com";
        else throw new ArgumentException();
        Text="Inkrail · "+msg.site.ToUpperInvariant();
        SizeView(msg);
        var folder=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"profile");
        var env=await CoreWebView2Environment.CreateAsync(null,folder);
        var controller=await env.CreateCoreWebView2CompositionControllerAsync(surface.Handle);
        surface.Attach(controller);
        surface.MouseDown+=delegate { if(Visible)controller.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); };
        Activated+=delegate { if(!ended && Visible && (magicBar==null || !magicBar.ContainsFocus))controller.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); };
        browser=controller.CoreWebView2;
        var settings=browser.Settings;
        settings.IsWebMessageEnabled=false;
        settings.AreHostObjectsAllowed=false;
        settings.AreDevToolsEnabled=false;
        settings.AreDefaultContextMenusEnabled=false;
        settings.AreDefaultScriptDialogsEnabled=false;
        settings.IsPasswordAutosaveEnabled=false;
        settings.IsGeneralAutofillEnabled=false;
        settings.AreBrowserAcceleratorKeysEnabled=false;
        browser.PermissionRequested+=(o,e)=>{e.State=CoreWebView2PermissionState.Deny;};
        browser.DownloadStarting+=(o,e)=>{e.Cancel=true;};
        browser.NewWindowRequested+=(o,e)=>{e.Handled=true;};
        browser.LaunchingExternalUriScheme+=(o,e)=>{e.Cancel=true;};
        browser.BasicAuthenticationRequested+=(o,e)=>{e.Cancel=true;};

        browser.NavigationStarting+=(o,e)=>{
            if(!Allowed(e.Uri) && !LoginProvider(e.Uri)){e.Cancel=true;return;}
            documentId=e.NavigationId;
            revision++;
            navigating=true;
            failed=false;
            documentStatus=0;
        };
        browser.NavigationCompleted+=(o,e)=>{
            if(e.NavigationId!=documentId)return;
            navigating=false;
            documentStatus=e.HttpStatusCode;
            failed=!e.IsSuccess && documentStatus==0;
            if(magicBar!=null && magicField.TextLength==0 && path=="/auth/magic-link")
                magicLabel.Text=failed || documentStatus>=400 ? "Check your link" : "Paste magic link";
        };
        browser.SourceChanged+=(o,e)=>{if(!Allowed(browser.Source) && !LoginProvider(browser.Source) && browser.Source!="about:blank") End();};
        browser.ProcessFailed+=(o,e)=>{if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)End();};
        browser.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        browser.WebResourceRequested+=(o,e)=>{
            if(presented || origin!="https://wtr-lab.com")return;
            var r=e.Request;
            var u=new Uri(r.Uri);
            bool ok=u.Scheme=="https" && Regex.IsMatch(u.Host,@"^(?:(?:assets\.|static\.)?wtr-lab\.com|translate-pa\.googleapis\.com|challenges\.cloudflare\.com)$");
            if(Allowed(r.Uri) && r.Method!="GET" && r.Method!="HEAD"){
                ok=false;
                if(u.AbsolutePath=="/api/reader/get" && r.Method=="POST") {
                    try {
                        var stream=r.Content;
                        if(stream!=null) {
                            // WebView2 may supply a read-only, non-seekable COM
                            // stream. Replace the body byte-for-byte after validation.
                            // COMStreamWrapper only supports reads at offset zero.
                            var part=new byte[4096];
                            var copy=new MemoryStream();
                            int count;
                            while(copy.Length<=65536 && (count=stream.Read(part,0,part.Length))>0)copy.Write(part,0,count);
                            var buffer=copy.ToArray();
                            int n=buffer.Length;
                            if(n>0 && n<=65536) {
                                string order=Regex.Match(path??"",@"/chapter-(\d+)$").Groups[1].Value;
                                var parsed=json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(Encoding.UTF8.GetString(buffer,0,n));
                                if(order!="" && parsed!=null && parsed.ContainsKey("chapter_no") && Convert.ToString(parsed["chapter_no"])==order) {
                                    r.Content=new MemoryStream(buffer,0,n,false,true);
                                    ok=true;
                                }
                            }
                        }
                    } catch {ok=false;}
                }
            }
            if(!ok || e.ResourceContext==CoreWebView2WebResourceContext.Media || e.ResourceContext==CoreWebView2WebResourceContext.Font ||
                e.ResourceContext==CoreWebView2WebResourceContext.Image)
                e.Response=env.CreateWebResourceResponse(null,403,"Not loaded","");
        };
        InstallFixture(env);
        expiry.Start();
    }
    void Navigate(string address) {
        if(String.IsNullOrEmpty(address) || !address.StartsWith("/") || !Allowed(origin+address))throw new ArgumentException();
        var target=new Uri(origin+address);
        path=target.AbsolutePath;
        expanded=selectedWeb=false;
        navigating=true;
        failed=false;
        documentStatus=0;
        browser.Navigate(target.AbsoluteUri);
    }
    async Task<object> Inspect(bool snapshot,bool expand) {
        if(navigating)return new {state="loading"};
        if(LoginProvider(browser.Source))return new {state="external"};
        if(failed || !Allowed(browser.Source))return new {state="error"};
        if(documentStatus==429)return new {state="rate_limited"};
        if(documentStatus>=400 && documentStatus!=403)return new {state="error",status=documentStatus};
        int before=revision;
        string script=@"((origin,path,snapshot,expand,selectWeb)=>{
          if(location.origin!==origin)return {state:'error'};
          const visible=el=>el.getClientRects().length && getComputedStyle(el).visibility!=='hidden' && +getComputedStyle(el).opacity>0;
          const check=/just a moment|attention required|checking your browser|security check|performing security verification|verify you are human|captcha/i.test(document.title) ||
            [...document.querySelectorAll('#challenge-running,.cf-chl-widget,.cf-turnstile,iframe[src*=""challenges.cloudflare.com""]')].some(visible);
          const wait={state:'verification'}, ready={state:'ok'};
          if(check)return wait;
          if(origin==='https://twkan.com'){
            if(path.startsWith('/txt/') && (location.pathname.replace(/\/$/,'')!==path.replace(/\/$/,'') || !document.querySelector('#txtcontent0')))return wait;
            if(!snapshot)return ready;
            if(expand){
              const link=[...document.querySelectorAll('a,button,span,div')].find(el=>!el.children.length && /點擊展開全部\d+章節目錄/.test(el.innerText));
              if(link){link.click();return {state:'expanded'}}
            }
            return {state:'ok',html:document.documentElement.outerHTML};
          }
          if(!snapshot && location.pathname.startsWith('/en/auth/')){
            if(document.querySelector('input[autocomplete=one-time-code]') || /verification code|check your (email|inbox)|one.time code/i.test(document.body.innerText))return {state:'two_step'};
            if([...document.querySelectorAll('input[type=password]')].some(visible))return {state:'password'};
            if([...document.querySelectorAll('input[type=email]')].some(visible))return {state:'email'};
            return {state:'two_step'};
          }
          if(!snapshot && (path==='/en/auth/login' || path==='/auth/magic-link'))return {state:'check_account'};
          if(/security check required|please complete the security check/i.test(document.body.innerText))return wait;
          const m=path.match(/\/novel\/(\d+)\/[\w-]+\/chapter-(\d+)$/);
          if(!m){
            if(!snapshot)return document.querySelector('a[href*=""/novel/""]') ? ready : wait;
            if(path.startsWith('/api/chapters/'))return {state:'ok',html:document.body.innerText};
            const data=document.getElementById('__NEXT_DATA__');
            return data?{state:'ok',html:data.outerHTML}:wait;
          }
          const actual=location.pathname.match(/\/novel\/(\d+)\/[\w-]+\/chapter-(\d+)\/?$/);
          if(!actual || actual[1]!==m[1] || actual[2]!==m[2])return wait;
          const root=document.getElementById('chapter-'+m[2]);
          if(!root)return {state:'loading'};
          const rows=[...root.querySelectorAll('.chapter-body > [data-line]')];
          if(!rows.length){
            if(root.querySelector('.turnstile-challenge') || /security check required|complete the challenge/i.test(root.innerText))return wait;
            if(/translation requires registration|unlock chapter|login to read|chapter is locked/i.test(root.innerText)){
              const web=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Web' && visible(b));
              if(snapshot && selectWeb && web && web.getAttribute('aria-pressed')!=='true'){web.click();return {state:'selected'}}
              return wait;
            }
            return {state:'loading'};
          }
          if(!snapshot)return ready;
          const chapter=JSON.parse(document.getElementById('__NEXT_DATA__')?.textContent||'{}').props?.pageProps?.serie?.chapter;
          const lines=rows.map(el=>({text:el.innerText.trim(),heading:el.dataset.line==='0' && !!el.querySelector(':scope > b')}));
          const text=lines.filter(l=>!l.heading).map(l=>l.text).join(' ');
          if(!text.trim() || (text.match(/[\u3400-\u9fff]/g)?.length||0)>=Math.max(2,text.length/10))return {state:'loading'};
          return {state:'ok',chapterId:String(chapter?.id),title:chapter?.title,lines};
        })("+json.Serialize(origin)+","+json.Serialize(path)+","+(snapshot?"true":"false")+","+(expand&&!expanded?"true":"false")+","+(!selectedWeb?"true":"false")+")";
        var response=json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(await browser.ExecuteScriptAsync(script));
        if(navigating || before!=revision || response==null || !Allowed(browser.Source))return new {state="loading"};
        if(documentStatus==403)return new {state="verification"};
        if((string)response["state"]=="expanded")expanded=true;
        if((string)response["state"]=="selected")selectedWeb=true;
        return response;
    }
    async Task<object> HandleRequest(Message msg) {
        if(msg.op=="open"){await Open(msg);return new {ok=true};}
        if(browser==null)throw new InvalidOperationException();
        if(msg.op=="account")return await CheckAccount();
        if(msg.op=="disconnect" && !presented && origin=="https://wtr-lab.com") {
            browser.Stop();
            await browser.Profile.ClearBrowsingDataAsync();
            return new {state="signed_out"};
        }
        if(msg.op=="email" || msg.op=="password")return await SubmitField(msg);
        if(msg.op=="present") {
            if(!msg.remote)EnsureMagicBar();
            SizeView(msg);
            presented=true;
            if(!msg.remote) { if(!Visible)Show(); if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal; Activate(); }
            if(msg.path!=null)Navigate(msg.path);
            return new {state="loading"};
        }
        if(!presented){
            if(msg.op=="navigate"){Navigate(msg.path);return new {state="loading"};}
            if(msg.op=="snapshot")return await Inspect(true,msg.expand);
            throw new InvalidOperationException();
        }
        if(msg.op=="status")return await Inspect(false,false);

        if(msg.op=="size") {
            if(msg.width!=surface.Width || msg.height!=surface.Height) { SizeView(msg);revision++; }
            return new {width=surface.Width,height=surface.Height};
        }
        if(!Allowed(browser.Source)) throw new InvalidOperationException();
        if(msg.op=="frame"){
            var before=revision;
            using(var picture=new MemoryStream()){
                await browser.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg,picture);
                if(ended || before!=revision || picture.Length==0 || picture.Length>1048576 || !Allowed(browser.Source))throw new InvalidOperationException();
                return new {jpeg=Convert.ToBase64String(picture.GetBuffer(),0,(int)picture.Length)};
            }
        }
        if(msg.op=="tap" || msg.op=="scroll"){
            if(msg.revision!=revision || navigating)throw new InvalidOperationException();
            surface.PointerFromOwner(new Point(msg.x,msg.y),msg.op=="tap",msg.wheel);
            return new {ok=true};
        }
        throw new ArgumentException();
    }
    async void Serve(){
        try {
            while(!ended) {
                var line=await Task.Run(()=>input.ReadLine());
                if(line==null || line.Length>16384)break;
                var msg=json.Deserialize<Message>(line);
                if(msg==null||msg.id<1)break;
                if(msg.op=="close") { output.WriteLine(json.Serialize(new {id=msg.id,revision,data=new {ok=true}}));break; }
                lastAction=DateTime.UtcNow;

                try{
                    var data=await HandleRequest(msg);
                    if(!ended)output.WriteLine(json.Serialize(new {id=msg.id,revision,data}));
                } catch(Exception e){
                    output.WriteLine(json.Serialize(new {id=msg.id,revision,error=e.GetType().Name,code=e.HResult}));
                    if(msg.op=="open")break;
                }
            }
        } catch{ /* A closed source pipe must also close its guest. */ }
        finally {End();}
    }
}
