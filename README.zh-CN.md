# One of 200

[English](README.md) · **[下载 Windows x64 桌面版](https://github.com/apple847262-pixel/one-of-200/releases/latest/download/OneOf200.exe)** · [▶ 在 B 站看演示（68 秒）](https://www.bilibili.com/video/BV1faSGzkEKP/) · [全部版本](https://github.com/apple847262-pixel/one-of-200/releases)

One of 200 是为 **Gemini Decision 2** 设计的对话工具。每轮只发一道 200 选 1 的题。程序把模型选中的词或字符接在回答末尾，再把原问题和已写出的完整回答发回去。你可以连续运行，也可以逐步查看模型的选择。

[这份实测记录](examples/hello.json)里，模型做了五次选择。

```text
hello  →  空格  →  world  →  !  →  <EOS>
```

屏幕上出现了 `hello world!`。接口累计记录 **5,821 个输入词元、0 个生成词元**。每次实时请求都会重新计算输入用量。

![One of 200 中文对话界面](docs/studio-zh.png)

## Windows 快速上手

1. 下载并双击 `OneOf200.exe`。桌面版自带 Python，独立窗口运行。需要 Windows 10 或 11 x64、.NET Framework 4.8 和 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。当前版本未做代码签名。
2. 在侧栏里选一份示例。内置 8 份实测记录，无需密钥就能离线回放和查看每一步。
3. 实时对话需要把 [Gemini Developer API](https://aistudio.google.com/docs/decisions-api) 密钥配置到环境变量 `GEMINI_DEV_API_KEY` 或 `GEMINI_API_KEY`。配置后重新打开软件，输入简短问题并发送。
4. 界面默认中文，可在左下角设置中切换英文。回答始终使用[同一份英文词表](vocab/en.json)。

程序首次启动时将运行文件解压到 `%LOCALAPPDATA%\OneOf200`。关闭窗口时，本地后台进程随之退出。

## 对话与决策详情

- **连续对话**　追问会自动带上最近的完整对话轮次，连同新问题最多 8,000 个字符。新建对话可重置上下文。
- **控制进度**　可以暂停、单步、继续或停止。回答因步数用完而中断时，先调高上限再续跑。
- **查看概率**　打开回答的决策详情，选择任意一步，查看全部 200 个候选项的概率。模型遇到词表外的单词可以[逐个拼字母](examples/zebra.json)，也可能拼错、复读或提前结束。
- **保存记录**　本机历史默认关闭。需要保留对话时，可在刷新或关闭前导出 JSON，也可以在设置中开启本机历史。Windows 上的历史目录为 `%LOCALAPPDATA%\OneOf200\History`。导出的 JSON 可以重新导入查看。

本机历史每个会话最多保存 300 轮、16 MiB。超过 16 MiB 的 JSON 可在确认大小提示后打开，请用手动导出保留更新。

每步实时请求都会向 Google 发送问题、对话上下文、已有回答和选项。临时错误最多自动重试两次。已发出的请求即使中途停止也可能计入用量。长时间运行前请查看[价格](https://aistudio.google.com/docs/pricing#gemini-decision-2)与[限额](https://aistudio.google.com/docs/rate-limits#gemini-decision-2)。分享记录前请检查其中的提问、上下文和回答。

## 从源码运行

在项目根目录使用 Python 3.11 或更新版本。网页版和命令行工具只依赖 Python 标准库。macOS 或 Linux 上可将 `python` 换成 `python3`。

```sh
python app.py --offline
python app.py --provider developer
```

任选一条启动。第一条打开离线回放，第二条使用已配置的密钥进行实时对话。按 Ctrl+C 关闭服务。Windows 也可以双击 `start.cmd` 启动网页版，自动选择接口。

**Vertex 实验支持**　使用 [Google Cloud Decisions 接口](https://docs.cloud.google.com/gemini/platform/models/capabilities/decisions/developer-guide)时，配置 `GOOGLE_CLOUD_PROJECT` 和 `VERTEX_ACCESS_TOKEN`。适配器也接受项目绑定的 `VERTEX_API_KEY`。Vertex 实际访问和密钥兼容性尚未验证。自动模式在项目与凭据齐备时优先使用 Vertex。也可用 `--provider developer` 或 `--provider vertex` 固定接口。两条路径都只调用 `gemini-decision-2`。

### 命令行

```sh
python cli.py "What is 17 plus 25? Give only the number." --max-steps 8
python cli.py --chat --guard --delay 500
python cli.py "Spell the word zebra." --max-steps 2 --json partial.json
python cli.py --resume partial.json --max-steps 20 --json continued.json
```

- `--chat` 每行一问。`:clear` 清空上下文，`:quit` 退出。指定了 JSON 导出时，记录仍会保留清空前的轮次。
- `--guard` 在持续复读时停止，`--delay` 设置每步额外等待的毫秒数。
- `--max-steps` 范围为 1–512，默认 48。总数包含此前已完成的选择和结束符 `<EOS>`。
- `--resume` 在相同接口上续跑未完成的单轮记录。最后一条命令保留原有的两次选择，最多再选 18 次。每次 `--json` 导出请使用新文件名。

### 构建与验证

```sh
python stats.py
python -m unittest discover -s tests -v
```

第一条命令汇总内置记录，也可追加 JSON 文件路径检查自己的导出结果。第二条运行离线测试。

在 Windows x64 上使用 .NET Framework 自带的 C# 编译器，在 PowerShell 中执行以下命令即可构建桌面版并自检。

```powershell
python desktop/build.py --out dist/OneOf200.exe
$check = Start-Process -FilePath .\dist\OneOf200.exe -ArgumentList '--smoke-test' -WindowStyle Hidden -Wait -PassThru
$check.ExitCode
```

退出码 `0` 表示离线对话界面加载成功。[构建脚本](desktop/build.py)会下载并校验指定版本的 CPython 和 WebView2 包。离线构建时传入 `--python-zip PATH` 和 `--webview-package PATH`。

[MIT 许可](LICENSE) · [第三方组件说明](desktop/THIRD_PARTY.md)
