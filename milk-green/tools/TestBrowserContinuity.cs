// Integration fixture: run one anonymous, muted YouTube page on a separate
// desktop. Close only the new top-level browser window with this exact PID.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
class TestBrowserContinuity {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Startup {
        public int size; public string reserved,desktop,title;
        public int x,y,w,h,xChars,yChars,fill,flags;
        public short show,cb;
        public IntPtr tail,input,output,error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Proc {public IntPtr process,thread; public int pid,tid;}
    delegate bool Callback(IntPtr h, IntPtr p);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr CreateDesktop(string name,IntPtr d,IntPtr m,int f,int a,IntPtr sec);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desk);
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desk,Callback cb,IntPtr p);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int max);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int max);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr p,IntPtr t,bool inherit,uint flags,IntPtr env,string cwd,ref Startup s,out Proc info);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    static readonly string desktop="LiveWallGuest"+Guid.NewGuid().ToString("N");
    static bool Owned(IntPtr h,int pid){int current;return h!=IntPtr.Zero&&GetWindowThreadProcessId(h,out current)!=0&&pid==current;}
    static int Main(string[] args) {
        if(args.Length!=2 || (args[0]!="msedge"&&args[0]!="chrome")||args[1]!="https://www.youtube.com/@NASA/live")return 2;
        bool edge=args[0]=="msedge";
        string exe=Path.Combine(Environment.GetFolderPath(edge?Environment.SpecialFolder.ProgramFilesX86:Environment.SpecialFolder.ProgramFiles),
                    edge?@"Microsoft\Edge\Application\msedge.exe":@"Google\Chrome\Application\chrome.exe");
        string profile=Path.Combine(Path.GetTempPath(),desktop);
        Directory.CreateDirectory(profile);
        var d=CreateDesktop(desktop,IntPtr.Zero,IntPtr.Zero,0,0x01ff,IntPtr.Zero);
        if(d==IntPtr.Zero)return 3;
        var s=new Startup { desktop=desktop,size=Marshal.SizeOf(typeof(Startup)) };
        var command=new StringBuilder("\""+exe+"\" --user-data-dir=\""+profile+"\" --mute-audio --no-first-run --no-default-browser-check "+
            "--disable-background-networking --disable-sync --disable-background-mode --disable-component-update --disable-extensions --new-window \""+args[1]+"\"");
        Proc p;
        if(!CreateProcess(exe,command,IntPtr.Zero,IntPtr.Zero,false,0x08000000,IntPtr.Zero,null,ref s,out p)) {CloseDesktop(d);return 4;}
        CloseHandle(p.thread);
        IntPtr own=IntPtr.Zero;
        bool loaded=false;
        try{
            var timer=Stopwatch.StartNew();
            while(timer.ElapsedMilliseconds<20000&&!loaded){
                Thread.Sleep(100);
                EnumDesktopWindows(d,delegate(IntPtr h,IntPtr unused){
                    if(!Owned(h,p.pid)||!IsWindowVisible(h))return true;
                    var t=new StringBuilder(256);
                    GetClassName(h,t,64);
                    if(t.ToString()!="Chrome_WidgetWin_1")return true;
                    own=h;
                    GetWindowText(h,t,256);
                    loaded=t.ToString().IndexOf("YouTube",StringComparison.OrdinalIgnoreCase)>=0;
                    return !loaded;
                },IntPtr.Zero);
            }
            if(!loaded)return 5;
            Console.WriteLine("OPEN");Console.Out.Flush();
            Thread.Sleep(5500);
            if(!Owned(own,p.pid)||!PostMessage(own,0x10,IntPtr.Zero,IntPtr.Zero))return 6;
            timer.Restart();
            while(Owned(own,p.pid)&&timer.ElapsedMilliseconds<10000)Thread.Sleep(100);
            if(Owned(own,p.pid))return 7;
            Console.WriteLine("CLOSED");Console.Out.Flush();
            return 0;
        }finally{
            if(Owned(own,p.pid))PostMessage(own,0x10,IntPtr.Zero,IntPtr.Zero);
            CloseHandle(p.process);CloseDesktop(d);
        }
    }
}
