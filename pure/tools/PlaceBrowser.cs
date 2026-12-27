// One-shot positioning for LiveWall's own short-lived browser launch pages.
// Build with .NET Framework 4 csc.exe /target:exe /platform:x64 /optimize+.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal static class PlaceBrowser
{
    const string Prefix = "LiveWall-";
    const int MarkerSize = 41;
    const uint NoFocus = 0x0004 | 0x0010 | 0x0200 | 0x4000; // NOZORDER | NOACTIVATE | NOOWNERZORDER | ASYNCWINDOWPOS
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int Left, Top, Right, Bottom; }
    delegate bool EnumCallback(IntPtr handle, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback, IntPtr param);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder name, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder title, int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref Rect rect, uint flags);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int awareness);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, uint attr, out Rect frame, int bytes);

    sealed class Target
    {
        public string Marker;
        public Rect Bounds;
        public IntPtr Handle;
        public uint ProcessId;
        public bool Restoring, Finished, Placed;
        public long RequestedAt = -1;
    }

    static Target Parse(string raw)
    {
        if (raw.Length > 85 || !Regex.IsMatch(raw, @"\A[a-f0-9]{32}:-?[0-9]{1,6}:-?[0-9]{1,6}:[0-9]{1,5}:[0-9]{1,5}\z")) return null;
        string[] p = raw.Split(':');
        int x = int.Parse(p[1], CultureInfo.InvariantCulture), y = int.Parse(p[2], CultureInfo.InvariantCulture);
        int w = int.Parse(p[3], CultureInfo.InvariantCulture), h = int.Parse(p[4], CultureInfo.InvariantCulture);
        if (w < 1 || h < 1 || w > 32768 || h > 32768) return null;
        return new Target { Marker = Prefix + p[0], Bounds = new Rect { Left=x, Top=y, Right=x+w, Bottom=y+h } };
    }

    // Reject unrelated titles after just the fixed prefix. Never collect suffixes,
    // URLs, account information or titles for logging or external use.
    static string Match(IntPtr h, string browser, out uint pid)
    {
        pid = 0;
        if (!IsWindowVisible(h) || GetWindow(h, 4 /* GW_OWNER */) != IntPtr.Zero) return null;
        var text = new StringBuilder(64);
        if (GetClassName(h, text, 64) != 18 || text.ToString() != "Chrome_WidgetWin_1") return null;
        if (GetWindowText(h, text, Prefix.Length + 1) != Prefix.Length || text.ToString() != Prefix) return null;
        int n = GetWindowText(h, text, MarkerSize + 4);
        if (n != MarkerSize && !(n == MarkerSize+3 && text[MarkerSize]==' ' && text[MarkerSize+2]==' ' &&
            (text[MarkerSize+1]=='-' || text[MarkerSize+1]=='\u2013' || text[MarkerSize+1]=='\u2014'))) return null;
        if (GetWindowThreadProcessId(h, out pid)==0 || pid==0) return null;
        try {
            using (var process=Process.GetProcessById((int)pid)) {
                if (!String.Equals(process.ProcessName, browser, StringComparison.OrdinalIgnoreCase)) return null;
            }
        } catch { return null; }
        return text.ToString(0, MarkerSize);
    }

    static Rect Frame(IntPtr h, Rect outer)
    {
        Rect f;
        try {
            if (DwmGetWindowAttribute(h, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out f, 16) == 0 &&
                f.Left >= outer.Left && f.Top >= outer.Top && f.Right <= outer.Right && f.Bottom <= outer.Bottom &&
                f.Left-outer.Left <= 48 && f.Top-outer.Top <= 48 && outer.Right-f.Right <= 48 && outer.Bottom-f.Bottom <= 48) return f;
        } catch (DllNotFoundException) { }
        return outer;
    }

    static void Place(Target t, IntPtr h, string browser, long now)
    {
        uint pid;
        if (Match(h, browser, out pid) != t.Marker) return;
        if (t.Handle != IntPtr.Zero && (t.Handle != h || t.ProcessId != pid)) { t.Finished = true; return; }
        t.Handle = h;
        t.ProcessId = pid;
        if (IsZoomed(h) || IsIconic(h)) {
            if (!t.Restoring && t.RequestedAt < 0) {
                t.Restoring = true;
                ShowWindowAsync(h, 4 /* SW_SHOWNOACTIVATE */);
            }
            return;
        }
        Rect outer;
        if (!GetWindowRect(h, out outer)) return;
        Rect frame = Frame(h, outer), b = t.Bounds;
        if (t.RequestedAt >= 0) {
            t.Placed = Math.Abs(frame.Left-b.Left) <= 16 && Math.Abs(frame.Top-b.Top) <= 16 &&
                       Math.Abs(frame.Right-b.Right) <= 16 && Math.Abs(frame.Bottom-b.Bottom) <= 16;
            t.Finished = t.Placed || now-t.RequestedAt >= 600;
            return;
        }
        int x = b.Left - (frame.Left-outer.Left), y = b.Top - (frame.Top-outer.Top);
        int w = b.Right + (outer.Right-frame.Right) - x, height = b.Bottom + (outer.Bottom-frame.Bottom) - y;
        if (Match(h, browser, out pid) != t.Marker || t.ProcessId != pid) return;
        t.RequestedAt = now;
        if (!SetWindowPos(h, IntPtr.Zero, x, y, w, height, NoFocus)) t.Finished = true;
    }

    static void Run(string[] args, List<int> placed)
    {
        if (args.Length < 2 || args.Length > 10 || (args[0] != "chrome" && args[0] != "msedge")) return;
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDpiAwareness(2); }
        catch (EntryPointNotFoundException) { SetProcessDpiAwareness(2); }
        var targets = new List<Target>();
        var requested = new Dictionary<string,Target>(StringComparer.Ordinal);
        for (int i=1; i<args.Length; i++) {
            var t = Parse(args[i]);
            if (t == null || requested.ContainsKey(t.Marker)) return;
            if (MonitorFromRect(ref t.Bounds, 0) == IntPtr.Zero) t.Finished=true;
            targets.Add(t);
            requested.Add(t.Marker, t);
        }
        var timer = Stopwatch.StartNew();
        while (timer.ElapsedMilliseconds < 5000 && targets.Exists(t=>!t.Finished)) {
            var hits = new Dictionary<Target,IntPtr>();
            bool complete=EnumWindows(delegate(IntPtr h, IntPtr param) {
                uint pid;
                string marker = Match(h, args[0], out pid);
                Target target;
                if (marker != null && requested.TryGetValue(marker, out target) && !target.Finished) {
                    if (hits.ContainsKey(target)) target.Finished=true; // Ambiguous: never position either.
                    else hits.Add(target,h);
                }
                return true;
            }, IntPtr.Zero);
            if (!complete) break;
            foreach (var hit in hits) {
                if (!hit.Key.Finished) Place(hit.Key, hit.Value, args[0], timer.ElapsedMilliseconds);
            }
            if (targets.Exists(t=>!t.Finished)) Thread.Sleep(100);
        }
        for (int i=0; i<targets.Count; i++) if (targets[i].Placed) placed.Add(i);
    }

    static int Main(string[] args)
    {
        var placed = new List<int>();
        try { Run(args, placed); }
        catch { placed.Clear(); }
        Console.WriteLine("{\"placed\":[" + String.Join(",",placed) + "]}");
        return 0;
    }
}
