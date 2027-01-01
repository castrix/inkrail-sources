// Compiled only into the offline test executable. No real credentials or traffic.
using System;
using System.IO;
using System.Text;
using Microsoft.Web.WebView2.Core;

internal sealed partial class NovelViewer {
    partial void InstallFixture(CoreWebView2Environment env) {
        Shown+=delegate {
            BeginInvoke(new Action(delegate {
                if(magicBar==null || !magicBar.Visible || !magicField.UseSystemPasswordChar ||
                    magicBar.Bounds.IntersectsWith(surface.Bounds))throw new Exception("Invalid toolbar layout");
                const string link="https://wtr-lab.com/auth/magic-link?token=fixture_0123456789abcdef";
                if(MagicPath(link+"&target=%2F%2Fevil.invalid")!=null || MagicPath(link+"&token=extra")!=null ||
                   MagicPath(link.Replace("wtr-lab.com","wtr-lab.com.other.invalid"))!=null ||
                   MagicPath(link+"\\&target=%2Fen%2Fnovel-list")==null)throw new Exception("Invalid magic URL handling");
                magicField.Text="https://other.invalid/";
                magicButton.PerformClick();
                if(magicLabel.Text!="Invalid link")throw new Exception("Bad URL accepted");
                magicField.Text=link+"&target=%2Fen%2Fnovel-list";
                using(var image=new System.Drawing.Bitmap(magicBar.Width,magicBar.Height)){
                    magicBar.DrawToBitmap(image,magicBar.ClientRectangle);
                    image.Save(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"toolbar.png"));
                }
                magicButton.PerformClick();
                if(magicField.TextLength!=0 || magicField.CanUndo)throw new Exception("Field not cleared");
            }));
        };
        browser.WebResourceRequested+=(o,e)=>{
            if(e.Response!=null)return;
            var request=e.Request;
            var url=new Uri(request.Uri);
            string location=url.AbsolutePath;
            string type="text/html; charset=utf-8", body="";
            int code=200;
            if(!Allowed(request.Uri))code=403;
            else if(location=="/auth/magic-link") {
                if(url.Query=="?token=fixture_0123456789abcdef&target=%2Fen%2Fnovel-list")
                    body=@"<script>localStorage.setItem('test','ok');location.replace('/en/novel-list')</script>";
                else code=400;
            }
            else if(location=="/en/auth/login") {
                body=@"<form><input type='email'><button type='submit'>Continue with Email</button></form>
                <script>
                const form=document.querySelector('form');
                form.onsubmit=e=>{
                  e.preventDefault();
                  if(form.querySelector('input').value==='sample@example.invalid'){
                    form.innerHTML='<input type=password><button type=submit>Sign in</button>';
                  }else if(form.querySelector('input').value==='demo-only'){
                    localStorage.setItem('test','ok');
                    location.href='/en/novel-list';
                  }
                };
                </script>";
            } else if(location=="/en/novel-list") {
                body=@"<a href='/en/novel/8/test'>Example</a><script>
                window.fetch=async url=>({ok:true,json:async()=>localStorage.getItem('test')?{user:{id:1},session:{}}:null});
                </script>";
            } else if(location=="/en/novel/8/test/chapter-2") {
                body=@"<div id='chapter-2'><div class='chapter-body'></div></div>
                <script id='__NEXT_DATA__' type='application/json'>{""props"":{""pageProps"":{""serie"":{""chapter"":{""id"":44,""title"":""Test""}}}}}</script>
                <script>fetch('/api/reader/get',{method:'POST',body:JSON.stringify({chapter_no:2})}).then(async r=>{
                  if(r.ok && localStorage.getItem('test'))document.querySelector('.chapter-body').innerHTML='<div data-line=1>Demo line.</div>';
                  else document.querySelector('.chapter-body').innerHTML='<div>Security Check Required</div>';
                })</script>";
            } else if(location=="/api/reader/get")body="OK";
            else code=404;
            e.Response=env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(body)),code,"Fixture","Content-Type: "+type+"\r\nCache-Control: no-store");
        };
    }
}
