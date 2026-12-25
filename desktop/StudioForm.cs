using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

/// <summary>Native window for a single, process-local One of 200 session.</summary>
public sealed class StudioForm : Form
{
    private readonly Uri home;
    private readonly string profileDirectory;
    private readonly bool smokeTest;
    private readonly WebView2 view;
    private readonly Label progress;
    private readonly Timer deadline;
    private bool closing;
    public bool SmokePassed { get; private set; }

    public StudioForm(string localUrl, string profileDirectory, bool smokeTest)
    {
        home = new Uri(localUrl, UriKind.Absolute);
        if (home.Scheme != Uri.UriSchemeHttp || home.Host != "127.0.0.1" ||
            !String.IsNullOrEmpty(home.UserInfo))
            throw new ArgumentException("Expected the local studio URL.", "localUrl");

        this.profileDirectory = profileDirectory;
        this.smokeTest = smokeTest;
        Text = "赤石科技 · 大模型复健中心";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(248, 247, 242);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.None;
        Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
        float scale;
        using (Graphics graphics = CreateGraphics())
            scale = graphics.DpiX / 96f;
        MinimumSize = new Size(Math.Min(area.Width, (int)(360 * scale)),
                               Math.Min(area.Height, (int)(520 * scale)));
        Size = new Size(Math.Min((int)(1320 * scale), (int)(area.Width * .96)),
                        Math.Min((int)(900 * scale), (int)(area.Height * .96)));
        if (smokeTest)
        {
            ShowInTaskbar = false;
            Opacity = 0;
            deadline = new Timer { Interval = 15000 };
            deadline.Tick += delegate { Close(); };
        }

        progress = new Label {
            Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
            ForeColor = Color.FromArgb(39, 37, 33), BackColor = BackColor,
            Font = new Font("Microsoft YaHei UI", 12f),
            Text = "赤石科技 · 大模型复健中心\r\n\r\n正在清点 200 个选项…"
        };
        view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(view);
        Controls.Add(progress);
        progress.BringToFront();
    }

    protected override bool ShowWithoutActivation { get { return smokeTest; } }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (smokeTest) deadline.Start();
        try
        {
            CoreWebView2Environment env =
                await CoreWebView2Environment.CreateAsync(null, profileDirectory);
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            if (closing) return;
            CoreWebView2 core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsZoomControlEnabled = true;
            core.NavigationStarting += CheckNavigation;
            core.FrameNavigationStarting += CheckNavigation;
            core.NewWindowRequested += (sender, args) => args.Handled = true;
            core.DownloadStarting += SaveExport;
            core.NavigationCompleted += PageReady;
            core.Navigate(home.AbsoluteUri);
        }
        catch (Exception)
        {
            Fail("窗口初始化失败。请确认已安装 Microsoft Edge WebView2 运行时，再重新打开。");
        }
    }

    private void CheckNavigation(object sender, CoreWebView2NavigationStartingEventArgs args)
    {
        Uri target;
        if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out target) ||
            target.Scheme != home.Scheme || target.Host != home.Host ||
            target.Port != home.Port || target.UserInfo.Length != 0)
            args.Cancel = true;
    }

    private async void PageReady(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (closing) return;
        if (!args.IsSuccess)
        {
            if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                Fail("本地服务没有响应。请关闭窗口后重新打开。");
            return;
        }
        progress.Visible = false;
        if (!smokeTest)
        {
            view.Focus();
            return;
        }
        // Loading the packaged replay is asynchronous. Do not press Run or Step.
        try
        {
            while (!closing)
            {
                await Task.Delay(100);
                if (closing) return;
                string result = await view.CoreWebView2.ExecuteScriptAsync(
                    "document.querySelectorAll('#grid button').length === 200 && " +
                    "document.querySelector('#answer')?.textContent.trim() === 'hello world!'");
                if (result != "true") continue;
                SmokePassed = true;
                Close();
                return;
            }
        }
        catch (Exception) { if (!closing) Close(); }
    }

    private void SaveExport(object sender, CoreWebView2DownloadStartingEventArgs args)
    {
        args.Handled = true;
        args.Cancel = true;
        string prefix = "blob:" + home.GetLeftPart(UriPartial.Authority) + "/";
        if (closing || smokeTest ||
            !args.DownloadOperation.Uri.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            return;
        string extension = Path.GetExtension(args.ResultFilePath).ToLowerInvariant();
        if (extension != ".png" && extension != ".json") return;

        // A modal dialog cannot be opened synchronously inside a WebView2 callback.
        var deferral = args.GetDeferral();
        BeginInvoke(new Action(delegate {
            try
            {
                if (closing) return;
                bool receipt = extension == ".png";
                using (var dialog = new SaveFileDialog())
                {
                    dialog.Title = receipt ? "保存返厂维修单" : "保存完整决策记录";
                    dialog.Filter = receipt ? "PNG 图像 (*.png)|*.png" : "JSON 记录 (*.json)|*.json";
                    dialog.FileName = Path.GetFileName(args.ResultFilePath);
                    dialog.DefaultExt = extension.Substring(1);
                    dialog.AddExtension = true;
                    dialog.CheckPathExists = true;
                    dialog.RestoreDirectory = true;
                    dialog.OverwritePrompt = true;
                    if (dialog.ShowDialog(this) != DialogResult.OK || closing) return;
                    if (!String.Equals(Path.GetExtension(dialog.FileName), extension,
                                       StringComparison.OrdinalIgnoreCase))
                    {
                        MessageBox.Show(this, "请保留文件扩展名 " + extension + " 后再导出。",
                                        Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                        return;
                    }
                    args.ResultFilePath = dialog.FileName;
                    args.Cancel = false;
                }
            }
            catch (Exception)
            {
                if (!closing) MessageBox.Show(this, "无法保存，请选择可写的文件夹后重试。",
                                               Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            finally { deferral.Complete(); }
        }));
    }

    private void Fail(string message)
    {
        if (closing) return;
        if (smokeTest) { BeginInvoke(new Action(Close)); return; }
        progress.Text = message;
        progress.Visible = true;
        progress.BringToFront();
    }

    protected override void Dispose(bool disposing)
    {
        closing = true;
        if (disposing && deadline != null) deadline.Dispose();
        base.Dispose(disposing); // Disposes the child WebView2 controller.
    }
}
