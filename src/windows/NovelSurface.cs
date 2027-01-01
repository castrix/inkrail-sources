// DirectComposition connects the WebView to this window. Input is delivered
// only to the owned WebView controller. No desktop capture or global input.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Kind = Microsoft.Web.WebView2.Core.CoreWebView2MouseEventKind;
using KeysInView = Microsoft.Web.WebView2.Core.CoreWebView2MouseEventVirtualKeys;

internal sealed class NovelSurface : Panel {
    [ComImport, Guid("c37ea93a-e7aa-450d-b16f-9746cb0407f3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevice {
        void Commit();
        void WaitForCommitCompletion();
        void GetFrameStatistics(IntPtr unused);
        void CreateTargetForHwnd(IntPtr window, [MarshalAs(UnmanagedType.Bool)]bool topmost, out ITarget target);
        void CreateVisual(out IVisual visual);
    }
    [ComImport, Guid("eacdd04c-117e-4e17-88f4-d1b12b0e3d89"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITarget { void SetRoot(IVisual visual); }
    [ComImport, Guid("4d93059d-097b-4651-9a60-f0f25116e2f3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IVisual {}
    [DllImport("dcomp.dll", ExactSpelling=true, PreserveSig=false)]
    static extern void DCompositionCreateDevice(IntPtr graphics, ref Guid iid, [MarshalAs(UnmanagedType.Interface)]out IDevice device);

    IDevice device;
    ITarget target;
    IVisual visual;
    CoreWebView2CompositionController controller;
    bool pressed;

    public void Attach(CoreWebView2CompositionController guest) {
        var iid = typeof(IDevice).GUID;
        DCompositionCreateDevice(IntPtr.Zero, ref iid, out device);
        device.CreateTargetForHwnd(Handle, true, out target);
        device.CreateVisual(out visual);
        target.SetRoot(visual);
        controller = guest;
        guest.AllowExternalDrop = false;
        guest.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
        guest.ShouldDetectMonitorScaleChanges = false;
        guest.RasterizationScale = 1;
        guest.Bounds = ClientRectangle;
        guest.RootVisualTarget = visual;
        guest.IsVisible = true;
        guest.CursorChanged += delegate { Cursor = new Cursor(guest.Cursor); };
        device.Commit();
    }
    public void Detach() {
        if (controller != null) {
            controller.RootVisualTarget = null;
            controller.Close();
            controller = null;
        }
    }
    protected override void OnSizeChanged(EventArgs e) {
        base.OnSizeChanged(e);
        if (controller != null && Width > 0 && Height > 0) controller.Bounds = ClientRectangle;
    }
    protected override void OnMouseMove(MouseEventArgs e) {
        base.OnMouseMove(e);
        if (controller != null) controller.SendMouseInput(Kind.Move, pressed ? KeysInView.LeftButton : KeysInView.None, 0, e.Location);
    }
    protected override void OnMouseDown(MouseEventArgs e) {
        base.OnMouseDown(e);
        if (controller != null && e.Button == MouseButtons.Left) {
            pressed=true;
            controller.SendMouseInput(Kind.LeftButtonDown, KeysInView.LeftButton, 0, e.Location);
        }
    }
    protected override void OnMouseUp(MouseEventArgs e) {
        base.OnMouseUp(e);
        if (pressed && controller != null && e.Button == MouseButtons.Left) {
            pressed=false;
            controller.SendMouseInput(Kind.LeftButtonUp, KeysInView.None, 0, e.Location);
        }
    }
    protected override void OnMouseLeave(EventArgs e) {
        base.OnMouseLeave(e);
        if (controller != null) controller.SendMouseInput(Kind.Leave, KeysInView.None, 0, Point.Empty);
    }
    protected override void OnMouseWheel(MouseEventArgs e) {
        base.OnMouseWheel(e);
        if (controller!=null) controller.SendMouseInput(Kind.Wheel, KeysInView.None, unchecked((uint)e.Delta),e.Location);
    }
    // The server checks the owner, target, frame, age and viewport before
    // forwarding a gesture. Do not store, schedule or replay any input.
    public void PointerFromOwner(Point p, bool tap, int wheel) {
        if (controller == null || pressed || !ClientRectangle.Contains(p)) throw new InvalidOperationException();
        if (tap) {
            controller.SendMouseInput(Kind.LeftButtonDown, KeysInView.LeftButton, 0, p);
            controller.SendMouseInput(Kind.LeftButtonUp, KeysInView.None, 0, p);
        } else {
            if (wheel < -2048 || wheel > 2048) throw new ArgumentOutOfRangeException();
            controller.SendMouseInput(Kind.Wheel, KeysInView.None, unchecked((uint)wheel), p);
        }
    }
}
