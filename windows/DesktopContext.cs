using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace QisiDesktop
{
    // Per-user settings are outside the installation and outside the library.
    internal static class Preferences
    {
        internal static bool Testing { get { return !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("QISI_VERIFY_HOME")); } }
        static string FileName { get { return Path.Combine(Program.GetAppDataDir(), "client.json"); } }
        internal static string Link {
            get {
                string dir = Testing ? Path.Combine(Program.GetAppDataDir(), "Startup") :
                    Environment.GetFolderPath(Environment.SpecialFolder.Startup);
                if (String.IsNullOrEmpty(dir)) throw new IOException("未找到登录启动目录。");
                return Path.Combine(dir, "QisiDesktop.lnk");
            }
        }

        internal static bool Keep {
            get {
                if (!File.Exists(FileName)) return true;
                var data=new JavaScriptSerializer().DeserializeObject(File.ReadAllText(FileName))
                    as System.Collections.Generic.Dictionary<string,object>;
                return data==null || !data.ContainsKey("keepInTray") || (bool)data["keepInTray"];
            }
        }

        static dynamic Shortcut() {
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
            return shell.CreateShortcut(Link);
        }
        internal static bool Auto {
            get {
                if (!File.Exists(Link)) return false;
                dynamic link=Shortcut();
                return String.Equals((string)link.TargetPath,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase)
                    && (string)link.Arguments=="--background";
            }
        }

        static void SetStartup(bool value) {
            if (value==Auto) return;
            if (value) {
                if (File.Exists(Link)) throw new IOException("已有其他安装目录的登录启动项，请先在原版中关闭登录启动。");
                Directory.CreateDirectory(Path.GetDirectoryName(Link));
                dynamic link=Shortcut();
                link.TargetPath=Application.ExecutablePath;
                link.WorkingDirectory=Application.StartupPath;
                link.Arguments="--background";
                link.Description="栖思 · 登录后在系统托盘运行";
                link.Save();
            } else {
                // Only remove the exact shortcut belonging to this installation.
                if (Auto) File.Delete(Link);
            }
            if (value!=Auto) throw new IOException("登录启动设置没有生效。");
        }

        internal static void Save(bool keep,bool auto) {
            bool previous=Auto;
            Directory.CreateDirectory(Program.GetAppDataDir());
            string temp=FileName+"."+Guid.NewGuid().ToString("N")+".tmp";
            File.WriteAllText(temp,new JavaScriptSerializer().Serialize(new {keepInTray=keep}));
            try {
                SetStartup(auto);
                if (File.Exists(FileName)) File.Replace(temp,FileName,null);
                else File.Move(temp,FileName);
            } catch {
                if (Auto!=previous) SetStartup(previous);
                throw;
            } finally { if(File.Exists(temp))File.Delete(temp); }
        }
    }

    internal sealed class OptionsForm : Form
    {
        internal readonly CheckBox logon=new CheckBox();
        internal readonly CheckBox tray=new CheckBox();
        internal readonly Button save=new Button();
        internal OptionsForm(string url,Icon icon) {
            if(Preferences.Testing){Opacity=0;ShowInTaskbar=false;}
            Text="栖思设置";
            Icon=icon;
            Font=new Font("Microsoft YaHei UI",10f);
            AutoScaleMode=AutoScaleMode.Dpi;
            AutoScaleDimensions=new SizeF(96,96);
            ClientSize=new Size(440,302);
            FormBorderStyle=FormBorderStyle.FixedDialog;
            MaximizeBox=MinimizeBox=false;
            StartPosition=FormStartPosition.CenterScreen;
            BackColor=Color.White;
            ForeColor=Color.FromArgb(36,51,47);
            logon.Text="登录 Windows 时在后台启动栖思";
            logon.Checked=Preferences.Auto;
            tray.Text="关闭桌面窗口后留在系统托盘";
            tray.Checked=Preferences.Keep;
            foreach(var box in new[]{logon,tray}){
                box.SetBounds(24,box==logon?20:91,394,30);
                Controls.Add(box);
            }
            Note("登录时不弹出窗口。服务就绪后可直接打开浏览器。",52);
            Note("可从托盘重新打开窗口，或选择“退出栖思”。",123);
            var line=new Panel{BackColor=Color.FromArgb(228,233,231)};
            line.SetBounds(24,161,392,1); Controls.Add(line);
            Note("本机浏览器地址",174);
            var address=new TextBox{ReadOnly=true,Text=url,BorderStyle=BorderStyle.None,
                BackColor=Color.White,ForeColor=Color.FromArgb(32,88,69)};
            address.SetBounds(24,202,390,24);Controls.Add(address);
            var cancel=new Button{Text="取消",DialogResult=DialogResult.Cancel};
            cancel.Click+=(s,e)=>Close();
            cancel.SetBounds(230,246,86,34);Controls.Add(cancel);
            save.Text="保存";save.SetBounds(328,246,88,34);
            save.ForeColor=Color.White; save.BackColor=Color.FromArgb(33,88,69);
            save.FlatStyle=FlatStyle.Flat;save.FlatAppearance.BorderSize=0;
            save.Click+=(s,e)=>{
                try{Preferences.Save(tray.Checked,logon.Checked);DialogResult=DialogResult.OK;Close();}
                catch(Exception err){if(!Preferences.Testing)MessageBox.Show(this,err.Message,"无法保存设置");}
            };
            Controls.Add(save);AcceptButton=save;CancelButton=cancel;
        }
        protected override bool ShowWithoutActivation {get{return Preferences.Testing;}}
        void Note(string text,int y){
            var label=new Label{Text=text,ForeColor=Color.FromArgb(88,103,97),Font=new Font(Font.FontFamily,9f)};
            label.SetBounds(24,y,405,27);Controls.Add(label);
        }
    }

    internal sealed class DesktopContext : ApplicationContext
    {
        readonly Icon icon;
        readonly NotifyIcon tray;
        readonly ContextMenuStrip menu;
        readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
        readonly EventWaitHandle activation;
        readonly bool background;
        QisiForm editor;
        OptionsForm settings;
        Process service;
        Task<Endpoint> starting;
        Endpoint current;
        bool exiting, stopping, keep=true;
        DateTime retryAfter=DateTime.MinValue;
        int failures;

        internal sealed class Endpoint {
            public int port {get;set;}
            public string maps {get;set;}
            public string libraryId {get;set;}
            public string Url {get{return "http://127.0.0.1:"+port+"/";}}
        }

        internal DesktopContext(EventWaitHandle wake, bool quiet) {
            activation=wake;
            background=quiet;
            Directory.CreateDirectory(Program.GetAppDataDir());
            try{keep=Preferences.Keep;}catch{}
            icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            menu=new ContextMenuStrip();
            menu.Items.Add("打开栖思",null,(s,e)=>OpenEditor());
            menu.Items.Add("在浏览器打开",null,(s,e)=>OpenBrowser());
            menu.Items.Add("设置…",null,(s,e)=>Options());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出栖思",null,(s,e)=>Quit());
            tray=new NotifyIcon{Icon=icon,Text="栖思 · 正在启动",ContextMenuStrip=menu};
            tray.MouseDoubleClick+=(s,e)=>{if(e.Button==MouseButtons.Left)OpenEditor();};
            tray.Visible=!Preferences.Testing;
            timer.Interval=400;timer.Tick+=Tick;
            Application.Idle+=FirstIdle;
        }

        void FirstIdle(object sender,EventArgs e){
            Application.Idle-=FirstIdle;
            timer.Start();
            EnsureBackground();
            if(!background)OpenEditor();
        }

        void Tick(object sender,EventArgs e) {
            if(stopping)return;
            if(activation.WaitOne(0) && !exiting)OpenEditor();
            if(service!=null && service.HasExited && starting==null){
                Release();
                tray.Text="栖思 · 正在重新连接";
            }
            if(service==null && starting==null && DateTime.UtcNow>=retryAfter)EnsureBackground();
        }

        async void EnsureBackground(){
            try{await Ready();}catch{ /* Keep the tray usable if the disk is not mounted yet. */ }
        }

        internal async Task<Endpoint> Ready(){
            if(stopping)throw new ObjectDisposedException("desktop");
            if(starting!=null)return await starting;
            if(current!=null && service!=null && !service.HasExited)return current;
            Release();
            try {
                starting=Connect();
                current=await starting;
                failures=0;
                tray.Text="栖思 · "+current.Url;
                return current;
            } catch {
                Release();
                retryAfter=DateTime.UtcNow.AddSeconds(Math.Min(60,5*(++failures)));
                if(!stopping)tray.Text="栖思 · 启动失败，稍后自动重试";
                throw;
            } finally {starting=null;}
        }

        async Task<Endpoint> Connect(){
            string home=Application.StartupPath;
            var info=new ProcessStartInfo(Path.Combine(home,"runtime","node.exe"),"local/start.mjs --desktop"){
                WorkingDirectory=home,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=System.Text.Encoding.UTF8
            };
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("NODE_PATH");
            service=Process.Start(info);
            var line=service.StandardOutput.ReadLineAsync();
            if(await Task.WhenAny(line,Task.Delay(60000))!=line || String.IsNullOrEmpty(line.Result))throw new IOException();
            var data=new JavaScriptSerializer().Deserialize<Endpoint>(line.Result);
            if(stopping || data.port<1024 || data.port>65535 || String.IsNullOrEmpty(data.libraryId))throw new IOException();
            return data;
        }

        void Release(){
            current=null;
            if(service==null)return;
            // EOF releases the desktop lease. Never kill a server with browser clients.
            try{service.StandardInput.Close();}catch{}
            service.Dispose();service=null;
        }

        internal async void OpenBrowser(){
            try{
                var ready=await Ready();
                if(!stopping && !Preferences.Testing)
                    Process.Start(new ProcessStartInfo(ready.Url){UseShellExecute=true});
            } catch {if(!Preferences.Testing && !stopping) MessageBox.Show("请检查图库路径和本机端口。","栖思");}
        }

        internal void Options(){
            if(stopping)return;
            if(settings!=null && !settings.IsDisposed){settings.Activate();return;}
            try{
                settings=new OptionsForm(current==null?"服务尚未就绪":current.Url,icon);
                settings.FormClosed+=(s,e)=>{if(settings.DialogResult==DialogResult.OK)keep=settings.tray.Checked;settings=null;};
                if(editor!=null)settings.Show(editor);else settings.Show();
            }catch(Exception err){if(!Preferences.Testing)MessageBox.Show(err.Message,"栖思设置");}
        }

        internal void OpenEditor(){
            if(stopping||exiting)return;
            if(editor!=null && !editor.IsDisposed){
                if(editor.WindowState==FormWindowState.Minimized)editor.WindowState=FormWindowState.Normal;
                if(!Preferences.Testing)editor.Activate();
                return;
            }
            try { Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch{
                if(!Preferences.Testing && MessageBox.Show("此电脑缺少 WebView2 桌面运行组件。现在用浏览器打开栖思吗？","栖思",MessageBoxButtons.YesNo)==DialogResult.Yes) OpenBrowser();
                return;
            }
            editor=new QisiForm(this);
            editor.FormClosed+=(s,e)=>{
                editor=null;
                if(exiting || !keep || e.CloseReason!=CloseReason.UserClosing)Stop();
            };
            editor.Show();
        }

        internal void CancelQuit(){exiting=false;}
        void Quit(){
            if(stopping || exiting)return;
            exiting=true;
            if(editor!=null){editor.Close();return;}
            Stop();
        }
        void Stop(){
            if(stopping)return;
            stopping=true;
            timer.Stop();
            if(settings!=null)settings.Close();
            Release();
            tray.Visible=false;
            ExitThread();
        }
        protected override void Dispose(bool disposing){
            if(disposing){
                Application.Idle-=FirstIdle;
                stopping=true;
                timer.Dispose();Release();
                tray.Visible=false;tray.Dispose();menu.Dispose();icon.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
