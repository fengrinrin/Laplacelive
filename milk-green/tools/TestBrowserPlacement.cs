// Build with Framework64/v4.0.30319/csc.exe /platform:x64 /target:exe.
// TestBrowserPlacement.exe chrome|msedge path-to-PlaceBrowser.exe [path-to-browser-start.html]
// Only fixture windows on a new, never-activated desktop are eligible for closing.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
internal static class TestBrowserPlacement {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Startup {
        public int size;
        public string reserved,desktop,title;
        public int x,y,w,h,xChars,yChars,fill,flags;
        public short show,cb;
        public IntPtr tail,input,output,error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Proc {public IntPtr process,thread; public int pid,tid;}
    [StructLayout(LayoutKind.Sequential)]
    struct Rect {public int left,top,right,bottom;}
    delegate bool Callback(IntPtr h, IntPtr p);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr CreateDesktop(string name,IntPtr d,IntPtr m,int f,int a,IntPtr sec);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desk);
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desk,Callback cb,IntPtr p);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int max);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int max);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr p,IntPtr t,bool inherit,uint flags,IntPtr env,string cwd,ref Startup s,out Proc info);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    static readonly string desktop="LiveWallTest"+Guid.NewGuid().ToString("N");
    static readonly string[] ids={ Guid.NewGuid().ToString("N"),Guid.NewGuid().ToString("N") };
    static IntPtr desk;
    static void Launch(string exe,string args) {
        var s=new Startup { desktop=desktop,size=Marshal.SizeOf(typeof(Startup)) };
        Proc p;
        if(!CreateProcess(exe,new StringBuilder("\""+exe+"\" "+args),IntPtr.Zero,IntPtr.Zero,false,
            0x08000000,IntPtr.Zero,null,ref s,out p)) throw new Win32Exception(Marshal.GetLastWin32Error());
        CloseHandle(p.thread); CloseHandle(p.process);
    }
    static IntPtr Find(string id) {
        string marker="LiveWall-"+id;
        IntPtr hit=IntPtr.Zero;
        int n=0;
        EnumDesktopWindows(desk,delegate(IntPtr h, IntPtr unused) {
            if(!IsWindowVisible(h))return true;
            var text=new StringBuilder(64);
            GetClassName(h,text,64);
            if(text.ToString()!="Chrome_WidgetWin_1")return true;
            GetWindowText(h,text,marker.Length+4);
            string title=text.ToString();
            if(title==marker || title==marker+" - " || title==marker+" \u2013 " || title==marker+" \u2014 "){hit=h;n++;}
            return true;
        },IntPtr.Zero);
        return n==1 ? hit : IntPtr.Zero;
    }
    static int Run(string[] args) {
        if(args.Length<2 || args.Length>3 || (args[0]!="msedge"&&args[0]!="chrome"))return 2;
        bool edge=args[0]=="msedge", real=args.Length>2;
        string exe=Path.Combine(Environment.GetFolderPath(edge?Environment.SpecialFolder.ProgramFilesX86:Environment.SpecialFolder.ProgramFiles),
                    edge?@"Microsoft\Edge\Application\msedge.exe":@"Google\Chrome\Application\chrome.exe");
        string helper=Path.GetFullPath(args[1]);
        if(!File.Exists(exe)||!File.Exists(helper)||(real&&!File.Exists(args[2])))return 2;
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        desk=CreateDesktop(desktop,IntPtr.Zero,IntPtr.Zero,0,0x01ff,IntPtr.Zero);
        if(desk==IntPtr.Zero)throw new Win32Exception(Marshal.GetLastWin32Error());
        string dir=Path.Combine(Path.GetTempPath(),desktop);
        Directory.CreateDirectory(dir);
        string flags="--user-data-dir=\""+Path.Combine(dir,"profile")+"\" --no-first-run --no-default-browser-check "+
            "--disable-background-networking --disable-sync --disable-background-mode --disable-component-update --disable-extensions "+
            "--proxy-server=http://127.0.0.1:1 \"--host-resolver-rules=MAP * ~NOTFOUND\" --new-window ";
        for(int i=0;i<2;i++){
            string path=real?Path.GetFullPath(args[2]):Path.Combine(dir,i+".html");
            if(!real)File.WriteAllText(path,"<!doctype html><title>LiveWall-"+ids[i]+"</title>Placement test");
            string url=new Uri(path).AbsoluteUri+(real?"#"+ids[i]+":"+Uri.EscapeDataString("https://www.youtube.com/watch?v=example0123"):"");
            Launch(exe,flags+"\""+url+"\"");
            var ready=Stopwatch.StartNew();
            while(Find(ids[i])==IntPtr.Zero && ready.ElapsedMilliseconds<(i==1&&real?1450:13000))Thread.Sleep(50);
            if(Find(ids[i])==IntPtr.Zero){Console.WriteLine("Missing fixture "+i);return 3;}
        }
        Launch(helper,args[0]+" "+ids[0]+":20:60:640:480 "+ids[1]+":680:60:640:480");
        var elapsed=Stopwatch.StartNew();
        string summary="";
        bool ok=false;
        while(elapsed.ElapsedMilliseconds<(real?1250:5800)){
            Thread.Sleep(70);ok=true;summary="";
            for(int i=0;i<2;i++){
                Rect r;
                IntPtr h=Find(ids[i]);
                if(h==IntPtr.Zero||!GetWindowRect(h,out r)){ok=false;continue;}
                int x=20+660*i;
                summary+=String.Format(" rect{0}=({1},{2},{3},{4})",i,r.left,r.top,r.right,r.bottom);
                ok &= Math.Abs(r.left-x)<=22 && Math.Abs(r.top-60)<=22 && Math.Abs(r.right-x-640)<=22 && Math.Abs(r.bottom-540)<=22;
            }
            if(ok)break;
        }
        Console.WriteLine(args[0]+(ok?" PASS":" FAIL")+summary);
        return ok?0:4;
    }
    static int Main(string[] args) {
        try{return Run(args);}catch(Exception e){Console.WriteLine(e.Message);return 1;}
        finally{
            if(desk!=IntPtr.Zero){
                foreach(string id in ids){
                    IntPtr h=Find(id);
                    if(h!=IntPtr.Zero)PostMessage(h,0x0010,IntPtr.Zero,IntPtr.Zero);
                }
                CloseDesktop(desk);
            }
        }
    }
}
