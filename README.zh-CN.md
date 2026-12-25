# 赤石科技 · 大模型复健中心

**One of 200**  ·  [English](README.md)

**[下载 Windows 单文件桌面版 OneOf200.exe](https://github.com/apple847262-pixel/one-of-200/releases/latest/download/OneOf200.exe)** · [全部版本](https://github.com/apple847262-pixel/one-of-200/releases)

Google 好不容易让 Gemini Decision 2 学会了不生成文字就能做决策。我们给它发了一张有 200 个选项的卷子，第一题问「你想说什么？」第二题问「然后呢？」

它又能聊天了。

拿[这次实测](examples/hello.json)来说，我们请它原样写出 `hello world!`。它做了五道题。

```text
hello  →  空格  →  world  →  !  →  <EOS>
```

**输入 5,821 个 token，生成 0 个 token。屏幕上出现了 12 个字符。**

其中第二道大题，满分一个空格。

## Windows 桌面版，双击开诊

双击 `OneOf200.exe` 就能打开独立窗口。程序自带 Python，无需另装，也不用打开浏览器或命令行。

- **系统要求**　Windows 10 或 11 x64、.NET Framework 4.8 和 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。
- **首次启动**　程序把运行文件解压到 `%LOCALAPPDATA%\OneOf200`。关闭窗口时，配套的本地后台进程也会退出。
- **不附带密钥**　没配置凭据会自动进入离线模式。点「记录」，从 8 份真实病历里选一份，再点「回放」。要让它现场答题，先[配置密钥](#亲自出题)，再重新打开软件。
- **签名说明**　当前 EXE 未做代码签名。请保留系统安全防护，也可以[从源码自行构建](#构建和自检-windows-桌面版)。

![赤石科技大模型复健中心，左侧逐步拼出回答，右侧展示 200 个选项的概率](docs/studio-zh.png)

## 从源码启动网页版

准备 Python 3.11 或更高版本和现代浏览器。下载并解压项目，在 `app.py` 所在目录打开终端。项目只用 Python 标准库和原生 JavaScript。

| 系统 | 离线启动命令 |
| --- | --- |
| Windows | `python app.py --offline` 或 `py -3 app.py --offline` |
| macOS / Linux | `python3 app.py --offline` |

浏览器会自动打开。若没有，打开终端里打印的本机地址。使用期间保留终端，按 `Ctrl+C` 关闭服务。离线模式不读密钥，也不请求模型。

页面默认中文，右上角可切换 **EN**。从运行记录中选一份回放，点回答下方的任意词元，就能查看当时另外 199 个选项输在哪里。

内置 8 份真实记录，推荐先看这两份。

- [拼斑马](examples/zebra.json) ⟶ 词表里没有 `zebra`，它只好挨个选 `z e b r a`，最后选结束符。六次决策，7,007 个输入 token。
- [描述安静](examples/silence.json) ⟶ 要求用三个词回答。它说 `a little still silence`。语言能力恢复了，数数还得再挂个号。

## 亲自出题

内置样例通过 [Gemini Developer API](https://aistudio.google.com/docs/decisions-api) 录制。将 API 密钥设为环境变量 `GEMINI_DEV_API_KEY` 或 `GEMINI_API_KEY`，不要把密钥写进源码、命令历史或截图。

桌面版配置完重新双击 `OneOf200.exe` 即可。使用网页版时，在源码目录执行以下命令。

```sh
python app.py --provider developer
```

macOS / Linux 可将下文的 `python` 换成 `python3`。Windows 也可以直接双击 `start.cmd` 启动网页版，它会自动选择已配置的接口。

1. 输入一个简短问题，或点「整点活」从十道题里随机抽一道。抽题只填入输入框，不会发请求，点「撤回」能找回草稿。界面可以切换语言，**输出词表始终只有英文小写字母、英文词块、数字、符号和控制项**。
2. 「单步」只选一次。「开始复健」会自动把新前缀送回去。可以暂停、逐步看概率，或停止后续跑。步数用完时先调高上限。
3. 追问会带上之前的对话。另开问题可以清空上下文。历史越长，每一题寄回 Google 的卷子就越厚。
4. 导出 PNG 留作纪念，或保存 JSON 保留每一轮的全部概率。页面刷新前记得导出，分享前记得检查里面的提问、上下文和回答。

**零生成用量不等于零费用。** 每次实时请求都会重新发送原题、已有回答和完整选项，输入 token 会重复计量。长跑前请核对项目的[计价方式](https://aistudio.google.com/docs/pricing#gemini-decision-2)和[速率限制](https://aistudio.google.com/docs/rate-limits#gemini-decision-2)。浏览器不接收 Google 密钥，本机 Python 服务负责发请求。

临时错误最多自动重试两次。已发出的请求即使中途点了停止，也可能计入用量。

## 康复原理

[词表](vocab/en.json)一共 200 项。139 个英文词及片段、26 个小写字母、10 个数字、22 个标点和符号，再加空格、换行和结束符。这里的词元是程序自定义的选项，和 Google 统计输入用量时使用的 token 分开计算。

[主循环](harness.py)每次向 `gemini-decision-2` 发一道 `choice` 题。它收到原题和已写出的完整前缀，选出下一块文字。程序校验选择、200 个概率和用量，再把所选文字原样拼到末尾，连多打的空格一起保留。下一轮用新前缀重复这个过程。

选到 `<EOS>` 就交卷，结束符本身不写入回答。用户停止、达到步数上限或触发可选的复读保护也会停。它可能拼错、重复、提前交卷。所有这些都能在记录里看到。

## 命令行

```sh
python cli.py "What is 17 plus 25? Give only the number." --max-steps 8
python cli.py "Write exactly the lowercase word zebra and nothing else." --json zebra-run.json
python cli.py --chat --guard --delay 500
```

回答逐步写入标准输出，诊断信息写入标准错误。省略问题时读取标准输入。`--json` 需要新文件名，已有记录不会被覆盖。

| 选项 | 用途 |
| --- | --- |
| `--chat` | 多轮对话。问题和历史共用 8,000 字符，优先保留最近的完整轮次。`:clear` 清空对话上下文，`:quit` 退出。已指定 JSON 导出时，清空前的轮次仍会保存在文件中。 |
| `--max-steps N` | 每条回答最多 1–512 次选择，默认 48 次，包含结束符。 |
| `--guard` | 遇到持续复读时停止，保留已经选出的内容。 |
| `--delay N` | 每两次选择之间额外等待 N 毫秒。 |
| `--provider` | 默认 `auto`。配置了 Vertex 项目和对应凭据时优先走 Vertex，也可指定 `developer` 或 `vertex`。两条路径都只调用 Decision 2。 |

### 断点续跑

```sh
python cli.py "Spell the word zebra." --max-steps 2 --json partial.json
python cli.py --resume partial.json --max-steps 20 --json continued.json
```

第二条命令先显示原来的前缀，保留旧记录的选择、概率和计时，仅为后续选择发请求。总上限 20 步包括已完成的 2 步，扣除重试因素最多再做 18 道题。

支持因步数上限、中断或错误停止的单轮记录，已有决策须为 1–511 步。模型、词表和接口必须匹配。自动模式会沿用记录中的接口。续跑时省略问题和 `--chat`，指定更高的总步数上限及新的输出文件名。

### Vertex 实验支持

[Google Cloud Decisions 接口](https://docs.cloud.google.com/gemini/platform/models/capabilities/decisions/developer-guide)需要配置 `GOOGLE_CLOUD_PROJECT` 和 `VERTEX_ACCESS_TOKEN`。适配器也接受项目绑定的 `VERTEX_API_KEY`。Vertex 实际访问和密钥兼容性尚未验证。

## 核对账单

```sh
python stats.py
python stats.py zebra-run.json
python -m unittest discover -s tests -v
```

首条命令离线统计内置样例，第二条检查自己的记录，第三条跑离线测试。8 份样例合计 47 次决策，54,952 个输入 token，0 个生成 token，拼出 70 个字符，含空格。统计中的 API 用时不含人为等待和重试间隔。

大模型现在能说话了。财务部暂时不想说话。

## 构建和自检 Windows 桌面版

在 Windows x64 上准备好 Python 3.11 或更高版本，以及 .NET Framework 4.8 自带的 C# 编译器。在项目根目录打开 PowerShell 执行以下命令。[构建脚本](desktop/build.py)会下载固定版本的 CPython 和 WebView2 SDK，核对 SHA-256 后打包。

```powershell
python desktop/build.py --out dist/OneOf200.exe
$check = Start-Process -FilePath .\dist\OneOf200.exe -ArgumentList '--smoke-test' -WindowStyle Hidden -Wait -PassThru
$check.ExitCode
```

退出码 `0` 表示隐藏窗口成功加载 200 个选项和 `hello world!` 实测记录。自检不会读取凭据或请求模型。运行 `.\dist\OneOf200.exe --offline` 可在独立窗口中离线回放。

离线构建时，用 `--python-zip 路径` 和 `--webview-package 路径` 同时提供指定版本的两个依赖包，脚本仍会核对哈希值。

## 许可

本项目采用 [MIT 许可](LICENSE)。桌面版内含的 CPython 和 WebView2 SDK 组件遵循各自的许可证。[第三方组件说明](desktop/THIRD_PARTY.md)列出了版本、官方来源和随包许可文件的位置。
