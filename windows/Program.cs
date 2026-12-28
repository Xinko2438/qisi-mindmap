using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyVersion("1.3.0.0")]
namespace QisiDesktop
{
    internal static class Program
    {
        // Keep the registered shell identity so existing taskbar pins survive upgrades.
        private const string AppUserModelId = "AINative.Qisi.Desktop";
        private const string MutexName = "Local\\AINative.Qisi.Desktop.SingleInstance";
        private const int SW_SHOW = 5;
        private const int SW_RESTORE = 9;

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        internal static string GetAppDataDir()
        {
            return Environment.GetEnvironmentVariable("QISI_VERIFY_HOME") ?? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "QisiDesktop"
            );
        }

        [STAThread]
        private static void Main(string[] args)
        {
            try { SetCurrentProcessExplicitAppUserModelID(AppUserModelId); }
            catch { }

            string test = Environment.GetEnvironmentVariable("QISI_VERIFY_HOME");
            if(!String.IsNullOrEmpty(test)) {
                Directory.CreateDirectory(test);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new QisiForm(Path.Combine(test,"hwnd.txt"), Path.Combine(test,"WebView2")));
                return;
            }

            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    ActivateExistingInstance();
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                try {CoreWebView2Environment.GetAvailableBrowserVersionString();}
                catch {
                    if (MessageBox.Show("此电脑缺少 WebView2 桌面运行组件。现在用浏览器打开栖思吗？", "栖思",MessageBoxButtons.YesNo)==DialogResult.Yes) {
                        var start=new ProcessStartInfo(Path.Combine(Application.StartupPath,"runtime","node.exe"),"local/start.mjs --browser") {
                            WorkingDirectory=Application.StartupPath, UseShellExecute=false, CreateNoWindow=true
                        };
                        Process.Start(start);
                    }
                    return;
                }
                Application.Run(new QisiForm(null, null));
                GC.KeepAlive(mutex);
            }
        }

        private static void ActivateExistingInstance()
        {
            try
            {
                string hwndFile = Path.Combine(GetAppDataDir(), "hwnd.txt");
                if (!File.Exists(hwndFile)) return;
                string raw = File.ReadAllText(hwndFile, Encoding.UTF8).Trim();
                long val;
                if (!long.TryParse(raw, out val)) return;
                IntPtr hWnd = new IntPtr(val);
                if (!IsWindow(hWnd)) return;
                ShowWindow(hWnd, IsIconic(hWnd) ? SW_RESTORE : SW_SHOW);
                SetForegroundWindow(hWnd);
            }
            catch { }
        }
    }

    internal sealed class WindowStateSnapshot
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public bool Maximized { get; set; }
    }

    internal sealed class QisiForm : Form
    {
        private const int WM_NCCALCSIZE = 0x0083;
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int HTCAPTION = 2;
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;

        private const int SM_CXSIZEFRAME = 32;
        private const int SM_CYSIZEFRAME = 33;
        private const int SM_CXPADDEDBORDER = 92;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_ROUND = 2;

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct NCCALCSIZE_PARAMS
        {
            public RECT rgrc0;
            public RECT rgrc1;
            public RECT rgrc2;
            public IntPtr lppos;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MARGINS
        {
            public int cxLeftWidth;
            public int cxRightWidth;
            public int cyTopHeight;
            public int cyBottomHeight;
        }

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetricsForDpi(int nIndex, uint dpi);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("dwmapi.dll")]
        private static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

        private readonly WebView2 webView;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer {MaxJsonLength=Int32.MaxValue};
        private readonly string statePath;
        private readonly string hwndPath;
        private readonly string isolatedWebViewDir;
        private Rectangle restoredBounds;
        private bool bootInProgress;
        private bool closing;

        public QisiForm(string isolatedHwndPath, string customWebViewDir)
        {
            isolatedWebViewDir = customWebViewDir;
            bool isIsolated = !string.IsNullOrEmpty(isolatedHwndPath);
            if (isIsolated)
            {
                string parent = Path.GetDirectoryName(isolatedHwndPath);
                if (!string.IsNullOrEmpty(parent))
                {
                    Directory.CreateDirectory(parent);
                }
                Opacity=0; ShowInTaskbar=false; statePath = Path.Combine(parent,"window-state.json");
                hwndPath = isolatedHwndPath;
            }
            else
            {
                string appData = Program.GetAppDataDir();
                Directory.CreateDirectory(appData);
                statePath = Path.Combine(appData, "window-state.json");
                hwndPath = Path.Combine(appData, "hwnd.txt");
            }

            Text = "栖思";
            BackColor = Color.FromArgb(0xE2, 0xE5, 0xE2);
            FormBorderStyle = FormBorderStyle.Sizable;
            MinimumSize = new Size(760, 520);
            Padding = new Padding(1);
            StartPosition = FormStartPosition.Manual;

            try
            {
                string icoPath = Path.Combine(Application.StartupPath, "qisi.ico");
                if (File.Exists(icoPath))
                {
                    Icon = new Icon(icoPath);
                }
            }
            catch { }

            if (isIsolated)
            {
                Rectangle fallback = CenterDefaultBounds();
                Bounds = fallback;
                restoredBounds = fallback;
                WindowState = FormWindowState.Normal;
            }
            else
            {
                ApplySavedBounds();
            }

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(255, 252, 252, 252);
            Controls.Add(webView);

            Shown += OnFormShown;
            SizeChanged += OnFormSizeChanged;
            LocationChanged += OnFormLocationChanged;
            FormClosing += OnFormClosing;
        }

        protected override bool ShowWithoutActivation { get {return isolatedWebViewDir!=null;} }

        private void ApplySavedBounds()
        {
            Rectangle fallback = CenterDefaultBounds();
            restoredBounds = fallback;
            WindowState = FormWindowState.Normal;

            try
            {
                if (!File.Exists(statePath))
                {
                    Bounds = fallback;
                    return;
                }
                string raw = File.ReadAllText(statePath, Encoding.UTF8);
                WindowStateSnapshot snap = json.Deserialize<WindowStateSnapshot>(raw);
                if (snap == null || snap.Width < 760 || snap.Height < 520)
                {
                    Bounds = fallback;
                    return;
                }
                Rectangle saved = new Rectangle(snap.X, snap.Y, snap.Width, snap.Height);
                Screen screen = Screen.FromRectangle(saved);
                Rectangle work = screen.WorkingArea;
                int width = Math.Min(saved.Width, work.Width);
                int height = Math.Min(saved.Height, work.Height);
                int x = Math.Max(work.Left, Math.Min(saved.X, work.Right - width));
                int y = Math.Max(work.Top, Math.Min(saved.Y, work.Bottom - height));
                Rectangle clamped = new Rectangle(x, y, width, height);
                Bounds = clamped;
                restoredBounds = clamped;
                if (snap.Maximized)
                {
                    WindowState = FormWindowState.Maximized;
                    Padding = new Padding(0);
                }
            }
            catch
            {
                Bounds = fallback;
            }
        }

        private static Rectangle CenterDefaultBounds()
        {
            Rectangle work = Screen.PrimaryScreen.WorkingArea;
            int width = Math.Min(1280, Math.Max(900, work.Width - 120));
            int height = Math.Min(860, Math.Max(640, work.Height - 90));
            int x = work.Left + Math.Max(0, (work.Width - width) / 2);
            int y = work.Top + Math.Max(0, (work.Height - height) / 2);
            return new Rectangle(x, y, width, height);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { File.WriteAllText(hwndPath, Handle.ToInt64().ToString(), Encoding.UTF8); }
            catch { }
            try
            {
                int round = DWMWCP_ROUND;
                DwmSetWindowAttribute(Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref round, Marshal.SizeOf(typeof(int)));
            }
            catch { }
            try
            {
                var margins = new MARGINS { cxLeftWidth = 0, cxRightWidth = 0, cyTopHeight = 1, cyBottomHeight = 0 };
                DwmExtendFrameIntoClientArea(Handle, ref margins);
            }
            catch { }
        }

        private int GetMetricForWindow(int index)
        {
            try
            {
                uint dpi = GetDpiForWindow(Handle);
                if (dpi > 0) return GetSystemMetricsForDpi(index, dpi);
            }
            catch { }
            return GetSystemMetrics(index);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
            {
                if (IsZoomed(Handle))
                {
                    var nc = (NCCALCSIZE_PARAMS)Marshal.PtrToStructure(m.LParam, typeof(NCCALCSIZE_PARAMS));
                    int pad = GetMetricForWindow(SM_CXPADDEDBORDER);
                    int frameX = GetMetricForWindow(SM_CXSIZEFRAME) + pad;
                    int frameY = GetMetricForWindow(SM_CYSIZEFRAME) + pad;
                    nc.rgrc0.Left += frameX;
                    nc.rgrc0.Right -= frameX;
                    nc.rgrc0.Top += frameY;
                    nc.rgrc0.Bottom -= frameY;
                    Marshal.StructureToPtr(nc, m.LParam, false);
                }
                m.Result = IntPtr.Zero;
                return;
            }

            if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal)
            {
                Point pt = PointToClient(new Point(unchecked((int)m.LParam.ToInt64())));
                int hit = HitTestBorder(pt.X, pt.Y, ClientSize.Width, ClientSize.Height);
                if (hit != 0)
                {
                    m.Result = new IntPtr(hit);
                    return;
                }
            }

            base.WndProc(ref m);
        }

        private static int HitTestBorder(int x, int y, int w, int h)
        {
            const int edge = 6;
            const int corner = 10;
            if (x <= corner && y <= corner) return HTTOPLEFT;
            if (x >= w - corner && y <= corner) return HTTOPRIGHT;
            if (x <= corner && y >= h - corner) return HTBOTTOMLEFT;
            if (x >= w - corner && y >= h - corner) return HTBOTTOMRIGHT;
            if (x <= edge) return HTLEFT;
            if (x >= w - edge) return HTRIGHT;
            if (y <= edge) return HTTOP;
            if (y >= h - edge) return HTBOTTOM;
            return 0;
        }

        private async void OnFormShown(object sender, EventArgs e)
        {
            Shown -= OnFormShown;
            try
            {
                string userData = !string.IsNullOrEmpty(isolatedWebViewDir)
                    ? isolatedWebViewDir
                    : Path.Combine(Program.GetAppDataDir(), "WebView2");
                Directory.CreateDirectory(userData);
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, userData);
                await webView.EnsureCoreWebView2Async(env);
                if (closing || webView.CoreWebView2 == null) return;

                CoreWebView2Settings settings = webView.CoreWebView2.Settings;
                settings.AreDevToolsEnabled = true;
                settings.IsStatusBarEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.IsZoomControlEnabled = false;
                settings.AreDefaultContextMenusEnabled = true;

                webView.CoreWebView2.NewWindowRequested += OnNewWindowRequested;
                webView.CoreWebView2.DocumentTitleChanged += OnDocumentTitleChanged;
                webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
                webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;

                webView.CoreWebView2.NavigationStarting+=(o,n)=>{
                    if (n.Uri!="about:blank" && n.Uri!=transferUri && (origin==null ||
                       !(n.Uri==origin+"/qisi"||n.Uri.StartsWith(origin+"/qisi?")))) n.Cancel=true;
                };
                webView.CoreWebView2.NavigationCompleted+=(o,n)=>{
                    if(n.IsSuccess && origin!=null && webView.CoreWebView2.Source.StartsWith(origin+"/qisi"))editorOpen=true;
                };
                await BootIntoQisiAsync();
            }
            catch (Exception ex)
            {
                if (isolatedWebViewDir==null) MessageBox.Show(
                    "无法初始化 WebView2 桌面容器：" + ex.Message,
                    "栖思",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                Close();
            }
        }

        private string origin, maps, transferUri;
        private bool waitingForClose, editorOpen;
        private async Task BootIntoQisiAsync()
        {
            if (bootInProgress || closing || webView.CoreWebView2 == null) return;
            bootInProgress = true;
            try
            {
                ShowWaitingPage(false);
                string home = Application.StartupPath;
                var info = new ProcessStartInfo(Path.Combine(home,"runtime","node.exe"), "local/start.mjs --desktop") {
                    WorkingDirectory=home, UseShellExecute=false, CreateNoWindow=true,
                    RedirectStandardOutput=true, StandardOutputEncoding=Encoding.UTF8
                };
                info.EnvironmentVariables.Remove("NODE_OPTIONS");
                info.EnvironmentVariables.Remove("NODE_PATH");
                Dictionary<string,object> ready;
                using (var child=Process.Start(info)) {
                    var line=child.StandardOutput.ReadLineAsync();
                    if (await Task.WhenAny(line,Task.Delay(25000))!=line || String.IsNullOrEmpty(line.Result)) throw new IOException();
                    ready=json.Deserialize<Dictionary<string,object>>(line.Result);
                }
                if (closing) return;
                origin="http://127.0.0.1:"+Convert.ToInt32(ready["port"]);
                maps=Convert.ToString(ready["maps"]);
                var core=webView.CoreWebView2;
                await ImportProfile(core,Convert.ToString(ready["libraryId"]));
                await core.AddScriptToExecuteOnDocumentCreatedAsync(BuildInjectedChromeScript(origin));
                core.Navigate(origin+"/qisi");
            }
            catch(Exception) { if(!closing)ShowWaitingPage(true); }
            finally { bootInProgress=false; }
        }

        // No connection to a prior service. Serve an empty page from memory,
        // outside any editor service worker scope. Only the native window
        // sees the transfer data. Neither document runs external scripts.
        private void Blank(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            if (transferUri==null) return;
            e.Response=webView.CoreWebView2.Environment.CreateWebResourceResponse(
              new MemoryStream(Encoding.UTF8.GetBytes("<!doctype html><title>栖思</title>")),
              200,"OK","Content-Type: text/html\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'");
        }
        private async Task<string> ProfilePage(CoreWebView2 core,string site,string script)
        {
            transferUri=site+"/__profile_"+Guid.NewGuid().ToString("N");
            var done=new TaskCompletionSource<bool>();
            EventHandler<CoreWebView2NavigationCompletedEventArgs> handler=(o,e)=>{
                if(core.Source==transferUri)done.TrySetResult(e.IsSuccess);
            };
            core.NavigationCompleted+=handler;
            try {
                core.Navigate(transferUri);
                if(await Task.WhenAny(done.Task,Task.Delay(10000))!=done.Task || !done.Task.Result) throw new IOException();
                await core.ExecuteScriptAsync("window.finished=0;("+script+").then(v=>{window.data=v;window.finished=1},()=>window.finished=-1);");
                for(int i=0;i<250;i++) {
                    string status=await core.ExecuteScriptAsync("window.finished");
                    if(status=="1")return await core.ExecuteScriptAsync("window.data");
                    if(status=="-1")break;
                    await Task.Delay(60);
                }
                throw new IOException();
            } finally {core.NavigationCompleted-=handler;}
        }
        private async Task ImportProfile(CoreWebView2 core,string id)
        {
            var home=Program.GetAppDataDir();
            string file=Path.Combine(home,"settings.json");
            if(!File.Exists(file))return;
            var config=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(file,Encoding.UTF8));
            if(!config.ContainsKey("importPort"))return;
            int port=Convert.ToInt32(config["importPort"]);
            if(port<1024||port>65535||!System.Text.RegularExpressions.Regex.IsMatch(id,"^[a-zA-Z0-9_-]{1,100}$"))throw new IOException();
            string old="http://127.0.0.1:"+port;
            string receipt=Path.Combine(home,"import-"+port+"-"+new Uri(origin).Port+"-"+id+".done");
            if(old==origin || File.Exists(receipt))return;
            string code;
            using(var reader=new StreamReader(typeof(QisiForm).Assembly.GetManifestResourceStream("Transfer.js")))code=reader.ReadToEnd();
            string call="("+code+")("+json.Serialize(id);
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=Blank;
            try {
                string contents=await ProfilePage(core,old,call+",null)");
                if(!contents.StartsWith("{"))throw new IOException();
                if(await ProfilePage(core,origin,call+",JSON.parse("+json.Serialize(contents)+"))")!="true")throw new IOException();
                File.WriteAllText(receipt,"1");
            } finally {
                transferUri=null;
                core.WebResourceRequested-=Blank;
                core.RemoveWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            }
        }

        private void ShowWaitingPage(bool failed)
        {
            if (webView.CoreWebView2 == null) return;
            string heading = failed ? "栖思未能启动" : "正在打开栖思…";
            string sub = failed
                ? "请检查程序是否完整、端口是否被占用，以及图库和旧草稿是否可读。"
                : "正在启动本地硬盘直存服务（首次唤醒可能需要十几秒）。";
            string btn = failed
                ? "<button type=\"button\" onclick=\"window.chrome.webview.postMessage({type:'qisi-retry-boot'})\">重新尝试连接</button>"
                : "";

            string html = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
                "<style>" +
                "html,body{margin:0;width:100%;height:100%;background:#fcfcfc;color:#1f1f1f;font-family:'Segoe UI','Microsoft YaHei',sans-serif;display:flex;flex-direction:column;}" +
                ".bar{height:48px;display:flex;align-items:center;justify-content:space-between;padding:0 0 0 14px;border-bottom:1px solid #eaeaea;user-select:none;}" +
                ".brand{font:16px/1 'Songti SC','Microsoft YaHei',serif;color:#1f1f1f;letter-spacing:.08em;}" +
                ".wins{display:flex;height:48px;}" +
                ".wb{width:44px;height:48px;border:0;background:transparent;color:#5a5a5a;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;}" +
                ".wb:hover{background:#efefef;color:#1f1f1f;}.wb.c:hover{background:#c42b1c;color:#fff;}" +
                ".mid{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;}" +
                "h1{margin:0;font-size:17px;font-weight:500;color:#2b3a33;}" +
                "p{margin:0;font-size:12px;color:#7b8a82;}" +
                ".mid button{margin-top:8px;padding:8px 18px;border:1px solid #d4dcd7;border-radius:7px;background:#fff;color:#2f4a3d;font:12px 'Segoe UI','Microsoft YaHei',sans-serif;cursor:pointer;}" +
                ".mid button:hover{background:#f3f7f4;}" +
                "</style></head><body>" +
                "<div class=\"bar\" id=\"wbar\"><span class=\"brand\">栖思</span><div class=\"wins\">" +
                "<button class=\"wb\" onclick=\"window.chrome.webview.postMessage({type:'qisi-win-cmd',cmd:'minimize'})\" aria-label=\"最小化\"><svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\"><path d=\"M1 5h8\" stroke=\"currentColor\" stroke-width=\"1.1\"/></svg></button>" +
                "<button class=\"wb\" onclick=\"window.chrome.webview.postMessage({type:'qisi-win-cmd',cmd:'toggle-maximize'})\" aria-label=\"最大化\"><svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\"><rect x=\"1.5\" y=\"1.5\" width=\"7\" height=\"7\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.1\"/></svg></button>" +
                "<button class=\"wb c\" onclick=\"window.chrome.webview.postMessage({type:'qisi-win-cmd',cmd:'close'})\" aria-label=\"关闭\"><svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\"><path d=\"M1.5 1.5l7 7M8.5 1.5l-7 7\" stroke=\"currentColor\" stroke-width=\"1.15\"/></svg></button>" +
                "</div></div>" +
                "<div class=\"mid\"><h1>" + heading + "</h1><p>" + sub + "</p>" + btn + "</div>" +
                "<script>document.getElementById('wbar').addEventListener('pointerdown',function(e){if(e.button===0&&!e.target.closest('button')){window.chrome.webview.postMessage({type:'qisi-win-drag'});}});</script>" +
                "</body></html>";

            webView.CoreWebView2.NavigateToString(html);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            try
            {
                Uri uri;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out uri) &&
                    (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
                {
                    Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
                }
            }
            catch { }
        }

        private void OnDocumentTitleChanged(object sender, object e)
        {
            if (webView.CoreWebView2 == null) return;
            string t = webView.CoreWebView2.DocumentTitle;
            Text = string.IsNullOrWhiteSpace(t) ? "栖思" : t;
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            PostWindowStateToWeb();
        }

        private void OnFormSizeChanged(object sender, EventArgs e)
        {
            bool maximized = WindowState == FormWindowState.Maximized;
            Padding = maximized ? new Padding(0) : new Padding(1);
            if (WindowState == FormWindowState.Normal)
            {
                restoredBounds = Bounds;
            }
            PostWindowStateToWeb();
        }

        private void OnFormLocationChanged(object sender, EventArgs e)
        {
            if (WindowState == FormWindowState.Normal)
            {
                restoredBounds = Bounds;
            }
        }

        private void PostWindowStateToWeb()
        {
            if (closing || webView.CoreWebView2 == null) return;
            try
            {
                string payload = "{\"type\":\"qisi-win-state\",\"maximized\":" +
                    (WindowState == FormWindowState.Maximized ? "true" : "false") + "}";
                webView.CoreWebView2.PostWebMessageAsJson(payload);
            }
            catch { }
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                if(e.Source!="about:blank" && (origin==null || !e.Source.StartsWith(origin+"/qisi")))return;
                var msg = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (msg == null || !msg.ContainsKey("type")) return;
                string type = Convert.ToString(msg["type"]);

                if (type=="qisi-folder" && editorOpen && Directory.Exists(maps)) {
                    Process.Start(new ProcessStartInfo(maps){UseShellExecute=true});return;
                }
                if (type=="qisi-browser" && editorOpen) {
                    Process.Start(new ProcessStartInfo(origin+"/qisi"){UseShellExecute=true});return;
                }
                if (type == "qisi-win-drag")
                {
                    ReleaseCapture();
                    SendMessage(Handle, WM_NCLBUTTONDOWN, new IntPtr(HTCAPTION), IntPtr.Zero);
                    return;
                }

                if (type == "qisi-win-resize" && msg.ContainsKey("hit"))
                {
                    int hit = Convert.ToInt32(msg["hit"]);
                    if (hit >= HTLEFT && hit <= HTBOTTOMRIGHT)
                    {
                        ReleaseCapture();
                        SendMessage(Handle, WM_NCLBUTTONDOWN, new IntPtr(hit), IntPtr.Zero);
                    }
                    return;
                }

                if (type == "qisi-win-cmd" && msg.ContainsKey("cmd"))
                {
                    string cmd = Convert.ToString(msg["cmd"]);
                    if (cmd == "minimize")
                    {
                        WindowState = FormWindowState.Minimized;
                    }
                    else if (cmd == "toggle-maximize")
                    {
                        WindowState = WindowState == FormWindowState.Maximized
                            ? FormWindowState.Normal
                            : FormWindowState.Maximized;
                    }
                    else if (cmd == "close")
                    {
                        Close();
                    }
                    return;
                }

                if (type == "qisi-retry-boot")
                {
                    await BootIntoQisiAsync();
                }
            }
            catch { }
        }

        private async void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if(editorOpen && !closing) {
                e.Cancel=true;
                if(waitingForClose)return;
                waitingForClose=true;
                webView.Enabled=false;
                try {
                    for(int i=0;i<100;i++) {
                        var reply=await webView.CoreWebView2.ExecuteScriptAsync("window.__qisiCloseReady?.()===true");
                        if(reply=="true") {
                            closing=true;
                            BeginInvoke((Action)Close);
                            return;
                        }
                        await Task.Delay(100);
                    }
                } catch {}
                finally { waitingForClose=false; if(!closing)webView.Enabled=true; }
                if (isolatedWebViewDir==null && MessageBox.Show(this,
                    "无法确认最新修改已保存。建议取消关闭，先下载备份。仍要关闭吗？","栖思",
                    MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes) {
                    closing=true;BeginInvoke((Action)Close);
                }
                return;
            }
            closing = true;
            if (string.IsNullOrEmpty(statePath)) return;
            try
            {
                Rectangle boundsToSave = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                if (boundsToSave.Width < 760 || boundsToSave.Height < 520)
                {
                    boundsToSave = restoredBounds;
                }
                var snap = new WindowStateSnapshot
                {
                    X = boundsToSave.X,
                    Y = boundsToSave.Y,
                    Width = boundsToSave.Width,
                    Height = boundsToSave.Height,
                    Maximized = WindowState == FormWindowState.Maximized
                };
                File.WriteAllText(statePath, json.Serialize(snap), Encoding.UTF8);
            }
            catch { }
        }

        private static string BuildInjectedChromeScript(string site)
        {
            return
                "(function(){" +
                "if(window.location.origin!=='"+site+"'||window.top!==window)return;" +
                "if(window.__QISI_DESKTOP_HOST__)return;" +
                "window.__QISI_DESKTOP_HOST__=true;" +
                "var isMaximized=false;" +
                "var maxBtn=null;" +
                "var svgMin='<svg viewBox=\"0 0 10 10\" aria-hidden=\"true\"><path d=\"M1 5h8\" stroke=\"currentColor\" stroke-width=\"1.1\" stroke-linecap=\"round\"/></svg>';" +
                "var svgMax='<svg viewBox=\"0 0 10 10\" aria-hidden=\"true\"><rect x=\"1.5\" y=\"1.5\" width=\"7\" height=\"7\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.1\"/></svg>';" +
                "var svgRestore='<svg viewBox=\"0 0 10 10\" aria-hidden=\"true\"><path d=\"M3 1.5h5.5V7\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.05\"/><rect x=\"1.5\" y=\"3\" width=\"5.5\" height=\"5.5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.05\"/></svg>';" +
                "var svgClose='<svg viewBox=\"0 0 10 10\" aria-hidden=\"true\"><path d=\"M1.5 1.5l7 7M8.5 1.5l-7 7\" stroke=\"currentColor\" stroke-width=\"1.15\" stroke-linecap=\"round\"/></svg>';" +
                "function syncMaxButton(){" +
                " if(!maxBtn)return;" +
                " maxBtn.innerHTML=isMaximized?svgRestore:svgMax;" +
                " var label=isMaximized?'还原':'最大化';" +
                " maxBtn.title=label;" +
                " maxBtn.setAttribute('aria-label',label);" +
                "}" +
                "function getResizeHit(x,y,target){" +
                " if(isMaximized)return 0;" +
                " var w=window.innerWidth,h=window.innerHeight;" +
                " var inCtrl=target&&target.closest&&target.closest('.qisi-win-controls');" +
                " if(inCtrl&&x<w-2&&y>2)return 0;" +
                " var edge=5,corner=10;" +
                " if(x<=corner&&y<=corner)return 13;" +
                " if(x>=w-corner&&y<=corner)return 14;" +
                " if(x<=corner&&y>=h-corner)return 16;" +
                " if(x>=w-corner&&y>=h-corner)return 17;" +
                " if(x<=edge)return 10;" +
                " if(x>=w-edge)return 11;" +
                " if(y<=edge)return 12;" +
                " if(y>=h-edge)return 15;" +
                " return 0;" +
                "}" +
                "function cursorForHit(hit){" +
                " if(hit===10||hit===11)return 'ew-resize';" +
                " if(hit===12||hit===15)return 'ns-resize';" +
                " if(hit===13||hit===17)return 'nwse-resize';" +
                " if(hit===14||hit===16)return 'nesw-resize';" +
                " return '';" +
                "}" +
                "var activeCursor='';" +
                "document.addEventListener('pointermove',function(e){" +
                " if(e.buttons!==0)return;" +
                " var c=cursorForHit(getResizeHit(e.clientX,e.clientY,e.target));" +
                " if(c!==activeCursor){activeCursor=c;document.documentElement.style.cursor=c;}" +
                "});" +
                "document.addEventListener('pointerdown',function(e){" +
                " if(e.button!==0)return;" +
                " var hit=getResizeHit(e.clientX,e.clientY,e.target);" +
                " if(hit){" +
                "  e.preventDefault();e.stopPropagation();" +
                "  window.chrome.webview.postMessage({type:'qisi-win-resize',hit:hit});" +
                " }" +
                "},true);" +
                "if(window.chrome&&window.chrome.webview){" +
                " window.chrome.webview.addEventListener('message',function(ev){" +
                "  var d=ev.data;" +
                "  if(d&&d.type==='qisi-win-state'){" +
                "   isMaximized=Boolean(d.maximized);" +
                "   if(isMaximized&&activeCursor){activeCursor='';document.documentElement.style.cursor='';}" +
                "   syncMaxButton();" +
                "  }" +
                " });" +
                "}" +
                "function mountDesktopChrome(){" +
                " if(!document.getElementById('qisi-desktop-host-style')){" +
                "  var st=document.createElement('style');" +
                "  st.id='qisi-desktop-host-style';" +
                "  st.textContent=" +
                "   'body.qisi-v2 .topbar,.topbar{position:fixed!important;top:0;left:0;right:0;height:48px!important;padding-right:0!important;background:transparent!important;border-bottom:0!important;z-index:45;user-select:none;-webkit-user-select:none}'+" +
                "   'body.qisi-v2 .topbar:before,.topbar:before{content:\"\";position:absolute;inset:0 0 -18px 0;z-index:-1;pointer-events:none;background:rgba(252,252,252,0.9);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);-webkit-mask-image:linear-gradient(to bottom,#000 0%,#000 54%,rgba(0,0,0,.45) 78%,transparent 100%);mask-image:linear-gradient(to bottom,#000 0%,#000 54%,rgba(0,0,0,.45) 78%,transparent 100%)}'+" +
                "   '.conflict-banner:not([hidden]){margin-top:48px;position:relative;z-index:46}'+" +
                "   'body.qisi-v2 .qisi-rail{top:52px!important}'+" +
                "   'body.qisi-v2 .inspector-dock:not(.collapsed),body.qisi-v2 .relation-panel{top:48px!important}'+" +
                "   'body.qisi-v2 .focus-crumb,body.qisi-v2 .mode-hint{top:56px!important}'+" +
                "   '.qisi-win-controls{display:inline-flex;align-items:center;flex:none;height:48px;margin-left:8px}'+" +
                "   '.qisi-win-controls:before{content:\"\";width:1px;height:16px;background:#e6e6e6;margin-right:2px;flex:none}'+" +
                "   '.qisi-win-btn{width:44px;height:48px;padding:0;border:0;border-radius:0!important;background:transparent;color:#5a5a5a;display:inline-flex;align-items:center;justify-content:center;flex:none;transition:background-color .12s ease,color .12s ease}'+" +
                "   '.qisi-win-btn:hover{background:rgba(0,0,0,0.055)!important;color:#1f1f1f!important}'+" +
                "   '.qisi-win-btn:active{background:rgba(0,0,0,0.09)!important}'+" +
                "   '.qisi-win-btn.is-close:hover{background:#c42b1c!important;color:#ffffff!important}'+" +
                "   '.qisi-win-btn.is-close:active{background:#b02518!important;color:#ffffff!important}'+" +
                "   '.qisi-win-btn svg{width:10px;height:10px;display:block;pointer-events:none}';" +
                "  document.head.appendChild(st);" +
                " }" +
                " var topbar=document.querySelector('.topbar');" +
                " if(!topbar||document.getElementById('qisi-win-controls'))return;" +
                " var box=document.createElement('div');" +
                " box.id='qisi-win-controls';" +
                " box.className='qisi-win-controls';" +
                " function mkBtn(cmd,label,cls,svg){" +
                "  var b=document.createElement('button');" +
                "  b.type='button';" +
                "  b.className='qisi-win-btn'+(cls?' '+cls:'');" +
                "  b.title=label;" +
                "  b.setAttribute('aria-label',label);" +
                "  b.innerHTML=svg;" +
                "  b.addEventListener('click',function(ev){ev.stopPropagation();window.chrome.webview.postMessage({type:cmd==='browser'?'qisi-browser':'qisi-win-cmd',cmd:cmd});});" +
                "  return b;" +
                " }" +
                " box.appendChild(mkBtn('browser','在浏览器打开','','<svg viewBox=\"0 0 10 10\"><path d=\"M4 2H1v7h7V6 M5 1h4v4 M9 1L4 6\" fill=\"none\" stroke=\"currentColor\"/></svg>'));" +
                " box.appendChild(mkBtn('minimize','最小化','',svgMin));" +
                " maxBtn=mkBtn('toggle-maximize','最大化','',svgMax);" +
                " syncMaxButton();" +
                " box.appendChild(maxBtn);" +
                " box.appendChild(mkBtn('close','关闭','is-close',svgClose));" +
                " topbar.appendChild(box);" +
                " topbar.addEventListener('pointerdown',function(e){" +
                "  if(e.button!==0)return;" +
                "  if(getResizeHit(e.clientX,e.clientY,e.target))return;" +
                "  if(e.target.closest('button,a,input,select,textarea,[role=\"button\"],.qisi-win-controls'))return;" +
                "  e.preventDefault();" +
                "  window.chrome.webview.postMessage({type:'qisi-win-drag'});" +
                " });" +
                " topbar.addEventListener('dblclick',function(e){" +
                "  if(e.target.closest('button,a,input,select,textarea,[role=\"button\"],.qisi-win-controls'))return;" +
                "  window.chrome.webview.postMessage({type:'qisi-win-cmd',cmd:'toggle-maximize'});" +
                " });" +
                "}" +
                "if(document.readyState==='complete'){setTimeout(mountDesktopChrome,0);}" +
                "else{window.addEventListener('load',function(){setTimeout(mountDesktopChrome,0);},{once:true});}" +
                "})();";
        }
    }
}