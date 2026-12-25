using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal static class Program
{
    private static string root;
    private static string payload;
    private const string Caption = "赤石科技 · 大模型复健中心";

    [STAThread]
    private static int Main(string[] args)
    {
        bool smoke = Array.IndexOf(args, "--smoke-test") >= 0;
        bool offline = smoke || Array.IndexOf(args, "--offline") >= 0;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OneOf200");
            Directory.CreateDirectory(root);
            // The app has its own cache and browser profile. No changes to Windows or Edge.
            using (var gate = new Mutex(false, @"Local\OneOf200_Package_v1"))
            {
                try {
                    if (!gate.WaitOne(30000)) throw new TimeoutException();
                } catch (AbandonedMutexException) { }
                try { payload = InstallPayload(); }
                finally { gate.ReleaseMutex(); }
            }
            AppDomain.CurrentDomain.AssemblyResolve += LoadRuntime;
            Assembly.LoadFrom(Path.Combine(payload, "Microsoft.Web.WebView2.Core.dll"));
            Assembly.LoadFrom(Path.Combine(payload, "Microsoft.Web.WebView2.WinForms.dll"));
            return RunWindow(offline, smoke);
        }
        catch (Exception ex)
        {
            if (!smoke)
                MessageBox.Show("复健中心启动失败。请确认本机有可用的 WebView2 运行时，且用户目录可写。\n\n" +
                    ex.GetType().Name + " (0x" + ex.HResult.ToString("X8") + ")",
                    Caption, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 10;
        }
    }

    private static Assembly LoadRuntime(object sender, ResolveEventArgs args)
    {
        string name = new AssemblyName(args.Name).Name;
        if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms")
            return null;
        return Assembly.LoadFrom(Path.Combine(payload, name + ".dll"));
    }

    private static string InstallPayload()
    {
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload.zip"))
        using (var sha = SHA256.Create())
        {
            string version = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").Substring(0, 24);
            string packages = Path.Combine(root, "packages");
            Directory.CreateDirectory(packages);
            string target = Path.Combine(packages, version);
            stream.Position = 0;
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                if (Directory.Exists(target))
                {
                    bool complete = true;
                    foreach (ZipArchiveEntry member in zip.Entries)
                    {
                        if (String.IsNullOrEmpty(member.Name)) continue;
                        var disk = new FileInfo(Path.Combine(target, member.FullName));
                        if (!disk.Exists || disk.Length != member.Length) { complete = false; break; }
                        using (var a = disk.OpenRead())
                        using (var b = member.Open())
                        {
                            if (BitConverter.ToString(sha.ComputeHash(a)) != BitConverter.ToString(sha.ComputeHash(b)))
                            { complete = false; break; }
                        }
                    }
                    if (complete) return target;
                    target += "-repair-" + Guid.NewGuid().ToString("N");
                }
                string staging = Path.Combine(packages, "setup-" + Guid.NewGuid().ToString("N"));
                zip.ExtractToDirectory(staging);
                Directory.Move(staging, target);
            }
            return target;
        }
    }

    // JIT the WebView2 references only after the private assemblies have been resolved.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static int RunWindow(bool offline, bool smoke)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(payload);
        var start = new ProcessStartInfo {
            FileName = Path.Combine(payload, "runtime", "python.exe"),
            WorkingDirectory = Path.Combine(payload, "app"),
            Arguments = "-I -B -X utf8 desktop_server.py" + (offline ? " --offline" : ""),
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using (var worker = Process.Start(start))
        {
            worker.ErrorDataReceived += delegate { };
            worker.BeginErrorReadLine();
            try
            {
                Task<string> hand = worker.StandardOutput.ReadLineAsync();
                if (!hand.Wait(15000) || String.IsNullOrEmpty(hand.Result))
                    throw new IOException("Local studio did not start.");
                var profile = Path.Combine(root, smoke ? "OfflineCheck" : "Window");
                using (var form = new StudioForm(hand.Result, profile, smoke))
                {
                    Application.Run(form);
                    return smoke && !form.SmokePassed ? 11 : 0;
                }
            }
            finally
            {
                worker.StandardInput.Close();
                if (!worker.WaitForExit(3500) && !worker.HasExited)
                {
                    try { worker.Kill(); }
                    catch (InvalidOperationException) { }
                }
            }
        }
    }
}
