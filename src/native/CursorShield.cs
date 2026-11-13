// CursorShield: keeps the real mouse cursor out of the Cheating Daddy window (Windows).
//
// Screen sharing draws the real cursor wherever it is, even when an app hides it. So the real cursor never goes into
// the app window: when it would enter, it is held still just outside the window's edge (that is all a viewer of the
// shared screen ever sees), and the mouse movement, clicks and wheel are passed to the app instead, which draws its
// own cursor inside its capture-protected window. When the drawn cursor leaves the window, the real cursor reappears
// at that exit point and carries on from there.
//
// Talks to the app over stdin/stdout, one line per message.
//   in:  "rect <left> <top> <right> <bottom>"  the window in physical screen pixels (right/bottom exclusive)
//        "on" / "off"                         shield the window or not (setting, window hidden, click-through...)
//        "beat"                               the app is alive; without one for 2 s the cursor is released
//        "release"                            give the cursor back now (at the exit side it is on)
//   out: "enter x y", "move x y", "down L|R|M x y", "up L|R|M x y", "wheel dy x y", "hwheel dx x y",
//        "leave x y", "ready", "error <text>"     (x, y: where the drawn cursor is, physical screen pixels)
//
// Safety: the low-level hook is removed when this process ends (the app closing ends it through stdin), so the
// mouse can never stay captured.
//
// Build (C# 5, ships with Windows):
//   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize /target:exe /out:CursorShield.exe CursorShield.cs

using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

static class CursorShield
{
    const int WH_MOUSE_LL = 14;
    const int WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204,
        WM_RBUTTONUP = 0x0205, WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208, WM_MOUSEWHEEL = 0x020A,
        WM_XBUTTONDOWN = 0x020B, WM_XBUTTONUP = 0x020C, WM_MOUSEHWHEEL = 0x020E;
    const int EDGE = 2; // the drawn cursor leaves through the outermost 2 pixels, so a window at a screen edge can be left too

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int x; public int y; }
    [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
    delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int idHook, HookProc fn, IntPtr hMod, uint threadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint threadId, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint attach, uint to, bool on);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, int flags, IntPtr extra);

    static IntPtr appWindow = IntPtr.Zero;

    // A click in the window must make it the active window, as a real click would (so typing goes into it). Windows
    // only lets a program take the foreground in some cases; joining the input of the current foreground thread is
    // the standard way, with a harmless Alt tap as the fallback.
    static void Activate()
    {
        IntPtr target = appWindow;
        if (target == IntPtr.Zero) return;
        IntPtr front = GetForegroundWindow();
        if (front == target) return;
        uint me = GetCurrentThreadId();
        uint frontThread = GetWindowThreadProcessId(front, IntPtr.Zero);
        bool attached = frontThread != 0 && frontThread != me && AttachThreadInput(me, frontThread, true);
        SetForegroundWindow(target);
        BringWindowToTop(target);
        if (attached) AttachThreadInput(me, frontThread, false);
        if (GetForegroundWindow() != target)
        {
            keybd_event(0x12, 0, 0, IntPtr.Zero);
            keybd_event(0x12, 0, 2, IntPtr.Zero);
            SetForegroundWindow(target);
        }
    }
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);

    static readonly object gate = new object();
    static int left, top, right, bottom; // the window, right/bottom exclusive
    static bool haveRect, enabled, inside;
    static int parkX, parkY; // where the real cursor is held
    static int vx, vy;       // the drawn cursor
    static long lastBeat;
    static readonly Stopwatch clock = Stopwatch.StartNew();
    static readonly BlockingCollection<string> output = new BlockingCollection<string>();
    static HookProc hookProc; // kept alive: the hook calls it
    static IntPtr hook = IntPtr.Zero;
    static uint hookThread;

    static void Send(string line) { output.Add(line); }

    static bool InRect(int x, int y)
    {
        return haveRect && x >= left && x < right && y >= top && y < bottom;
    }

    static bool InCore(int x, int y)
    {
        return haveRect && x >= left + EDGE && x < right - EDGE && y >= top + EDGE && y < bottom - EDGE;
    }

    // the drawn cursor stays on the screen; true when it was pushed against a screen edge
    static bool ClampToScreen(ref int x, ref int y)
    {
        int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
        bool clamped = false;
        if (x < sx) { x = sx; clamped = true; }
        if (y < sy) { y = sy; clamped = true; }
        if (x > sx + sw - 1) { x = sx + sw - 1; clamped = true; }
        if (y > sy + sh - 1) { y = sy + sh - 1; clamped = true; }
        return clamped;
    }

    // Gives the cursor back. The real cursor moves to the exit point (just outside the window when possible).
    static void Leave(int x, int y)
    {
        inside = false;
        int ex = x, ey = y;
        if (InRect(ex, ey))
        {
            // still inside (a screen edge, or a release): step out through the nearest side that is on the screen
            int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
            int dl = ex - left, dr = right - 1 - ex, dt = ey - top, db = bottom - 1 - ey;
            int best = int.MaxValue;
            if (left - 1 >= sx && dl < best) { best = dl; }
            if (right < sx + sw && dr < best) { best = dr; }
            if (top - 1 >= sy && dt < best) { best = dt; }
            if (bottom < sy + sh && db < best) { best = db; }
            if (best == dl && left - 1 >= sx) ex = left - 1;
            else if (best == dr && right < sx + sw) ex = right;
            else if (best == dt && top - 1 >= sy) ey = top - 1;
            else if (best == db && bottom < sy + sh) ey = bottom;
        }
        SetCursorPos(ex, ey);
        Send("leave " + x + " " + y);
    }

    static IntPtr OnMouse(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode < 0) return CallNextHookEx(hook, nCode, wParam, lParam);
        MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
        int message = wParam.ToInt32();
        lock (gate)
        {
            bool alive = clock.ElapsedMilliseconds - lastBeat < 2000;
            if (!inside)
            {
                if (message == WM_MOUSEMOVE && enabled && alive && InCore(info.pt.x, info.pt.y))
                {
                    // the cursor would enter the window: hold it where it is and draw it inside instead
                    POINT now;
                    GetCursorPos(out now);
                    if (InRect(now.x, now.y))
                    {
                        // it is already over the window (it appeared there): park it just outside the nearest side
                        vx = now.x; vy = now.y;
                        inside = true;
                        Leave(now.x, now.y);
                        GetCursorPos(out now);
                    }
                    parkX = now.x; parkY = now.y;
                    vx = info.pt.x; vy = info.pt.y;
                    inside = true;
                    Send("enter " + vx + " " + vy);
                    return (IntPtr)1;
                }
                return CallNextHookEx(hook, nCode, wParam, lParam);
            }

            if (!enabled || !alive)
            {
                Leave(vx, vy);
                return CallNextHookEx(hook, nCode, wParam, lParam);
            }

            switch (message)
            {
                case WM_MOUSEMOVE:
                    // the system moved the cursor by this much from where it is held
                    vx += info.pt.x - parkX;
                    vy += info.pt.y - parkY;
                    // pushing against a screen edge also leaves (the window may reach past the screen there)
                    bool pushed = ClampToScreen(ref vx, ref vy);
                    if (pushed || !InCore(vx, vy)) Leave(vx, vy);
                    else Send("move " + vx + " " + vy);
                    return (IntPtr)1;
                case WM_LBUTTONDOWN:
                    ThreadPool.QueueUserWorkItem(delegate { Activate(); });
                    Send("down L " + vx + " " + vy);
                    return (IntPtr)1;
                case WM_LBUTTONUP: Send("up L " + vx + " " + vy); return (IntPtr)1;
                case WM_RBUTTONDOWN:
                    ThreadPool.QueueUserWorkItem(delegate { Activate(); });
                    Send("down R " + vx + " " + vy);
                    return (IntPtr)1;
                case WM_RBUTTONUP: Send("up R " + vx + " " + vy); return (IntPtr)1;
                case WM_MBUTTONDOWN: Send("down M " + vx + " " + vy); return (IntPtr)1;
                case WM_MBUTTONUP: Send("up M " + vx + " " + vy); return (IntPtr)1;
                case WM_XBUTTONDOWN:
                case WM_XBUTTONUP: return (IntPtr)1;
                case WM_MOUSEWHEEL: Send("wheel " + (short)(info.mouseData >> 16) + " " + vx + " " + vy); return (IntPtr)1;
                case WM_MOUSEHWHEEL: Send("hwheel " + (short)(info.mouseData >> 16) + " " + vx + " " + vy); return (IntPtr)1;
            }
        }
        return CallNextHookEx(hook, nCode, wParam, lParam);
    }

    static void ReadCommands()
    {
        try
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                string[] p = line.Trim().Split(' ');
                lock (gate)
                {
                    if (p[0] == "rect" && p.Length == 5)
                    {
                        left = int.Parse(p[1]); top = int.Parse(p[2]); right = int.Parse(p[3]); bottom = int.Parse(p[4]);
                        haveRect = right > left && bottom > top;
                    }
                    else if (p[0] == "on") { enabled = true; lastBeat = clock.ElapsedMilliseconds; }
                    else if (p[0] == "off") { enabled = false; if (inside) Leave(vx, vy); }
                    else if (p[0] == "beat") lastBeat = clock.ElapsedMilliseconds;
                    else if (p[0] == "hwnd" && p.Length == 2) appWindow = new IntPtr(long.Parse(p[1]));
                    else if (p[0] == "release") { if (inside) Leave(vx, vy); }
                }
            }
        }
        catch (Exception) { }
        // the app is gone: give the cursor back and stop
        lock (gate) { enabled = false; if (inside) Leave(vx, vy); }
        PostThreadMessage(hookThread, 0x0012 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero);
    }

    static void WriteOutput()
    {
        foreach (string line in output.GetConsumingEnumerable())
        {
            try { Console.Out.WriteLine(line); Console.Out.Flush(); } catch (Exception) { return; }
        }
    }

    // no beat for 2 s while the cursor is held: the app hangs, give the cursor back (the hook only runs on mouse input)
    static void Watchdog()
    {
        while (true)
        {
            Thread.Sleep(250);
            lock (gate)
            {
                if (inside && clock.ElapsedMilliseconds - lastBeat > 2000) Leave(vx, vy);
            }
        }
    }

    static int Main()
    {
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch (Exception) { try { SetProcessDPIAware(); } catch (Exception) { } }
        Console.InputEncoding = System.Text.Encoding.ASCII;
        Thread writer = new Thread(WriteOutput); writer.IsBackground = true; writer.Start();
        hookThread = GetCurrentThreadId();
        hookProc = OnMouse;
        hook = SetWindowsHookEx(WH_MOUSE_LL, hookProc, GetModuleHandle(null), 0);
        if (hook == IntPtr.Zero)
        {
            Send("error could not install the mouse hook (" + Marshal.GetLastWin32Error() + ")");
            Thread.Sleep(200);
            return 1;
        }
        Thread reader = new Thread(ReadCommands); reader.IsBackground = true; reader.Start();
        Thread dog = new Thread(Watchdog); dog.IsBackground = true; dog.Start();
        Send("ready");
        MSG msg;
        while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { }
        UnhookWindowsHookEx(hook);
        return 0;
    }
}
