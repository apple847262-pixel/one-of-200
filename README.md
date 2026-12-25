# One of 200

[简体中文](README.zh-CN.md) · **[Download for Windows x64](https://github.com/apple847262-pixel/one-of-200/releases/latest/download/OneOf200.exe)** · [▶ Watch on Bilibili (68s, Chinese)](https://www.bilibili.com/video/BV1faSGzkEKP/) · [Releases](https://github.com/apple847262-pixel/one-of-200/releases)

One of 200 is a chat harness for **Gemini Decision 2**. Each request asks one multiple-choice question. The harness appends the selected piece to the reply, then sends the prompt and the full reply so far back to the model. You can run continuously or inspect one decision at a time.

For [this recorded response](examples/hello.json), the model made five selections.

```text
hello  →  SPACE  →  world  →  !  →  <EOS>
```

The app displayed `hello world!`. The API counted **5,821 input tokens and 0 generated tokens**. Each live step counts its input again.

![One of 200 chat window](docs/studio.png)

## Start on Windows

1. Download and open `OneOf200.exe`. It includes Python and runs in its own window on Windows 10 or 11 x64 with .NET Framework 4.8 and the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). This build is unsigned.
2. The interface starts in Chinese. Open **设置** at the bottom left and select **English**. Replies always use the [200 English options](vocab/en.json).
3. Try one of the eight recorded examples in the sidebar. Replay and inspection work offline without a key.
4. For live chat, set the environment variable `GEMINI_DEV_API_KEY` or `GEMINI_API_KEY` for the [Gemini Developer API](https://aistudio.google.com/docs/decisions-api). Reopen the app and send a short prompt.

The app unpacks its runtime under `%LOCALAPPDATA%\OneOf200`. Closing its window stops the local worker.

## Chat and inspect

- **Conversation.** Follow-up questions include the most recent complete turns that fit the 8,000-character prompt budget. Start a new chat to reset the context.
- **Controls.** Pause, advance one step, resume or stop. To continue a partial answer that reached its step limit, raise the limit first.
- **Decisions.** Open a reply’s details and select a step to see the probabilities for all 200 options. The model can spell missing words [letter by letter](examples/zebra.json). It can also misspell, repeat or stop early.
- **History.** Local saving is off by default. To keep a conversation, export JSON before reloading or closing, or enable local history in settings. On Windows, saved chats live in `%LOCALAPPDATA%\OneOf200\History`. You can import a JSON recording to inspect it again.

Local history is limited to 300 turns and 16 MiB per chat. Larger JSON exports can be opened after a size warning. Keep them as files and export any updates manually.

Live requests send Google the prompt, conversation context, partial reply and options. Temporary failures can trigger up to two retries. A request already sent may count even if you stop. Check [pricing](https://aistudio.google.com/docs/pricing#gemini-decision-2) and [limits](https://aistudio.google.com/docs/rate-limits#gemini-decision-2). Review exported prompts, context and answers before sharing.

## Run from source

Use Python 3.11 or later in the repository root. The web app and CLI use the standard library. On macOS or Linux, substitute `python3`.

```sh
python app.py --offline
python app.py --provider developer
```

Run one command at a time. The first opens offline replay. The second enables live chat with the configured key. Press Ctrl+C to stop the server. On Windows, `start.cmd` launches the browser version with automatic provider selection.

**Experimental Vertex support.** For the [Google Cloud Decisions endpoint](https://docs.cloud.google.com/gemini/platform/models/capabilities/decisions/developer-guide), set `GOOGLE_CLOUD_PROJECT` and `VERTEX_ACCESS_TOKEN`. The adapter also accepts a project-bound `VERTEX_API_KEY`. Live Vertex access and key compatibility remain unverified. Automatic selection prefers Vertex when a project and credentials are present. Use `--provider developer` or `--provider vertex` to pin the route. Both use `gemini-decision-2`.

### Command line

```sh
python cli.py "What is 17 plus 25? Give only the number." --max-steps 8
python cli.py --chat --guard --delay 500
python cli.py "Spell the word zebra." --max-steps 2 --json partial.json
python cli.py --resume partial.json --max-steps 20 --json continued.json
```

- `--chat` accepts one question per line. Type `:clear` to reset context or `:quit` to exit. A JSON export retains earlier turns after `:clear`.
- `--guard` stops persistent repetition. `--delay` adds milliseconds between decisions.
- `--max-steps` accepts 1–512 and defaults to 48. The total includes earlier decisions and `<EOS>`.
- `--resume` continues an unfinished single-turn recording on the same provider. The last command keeps both earlier choices and allows up to 18 more. Use a new filename for each `--json` export.

### Build and verify

```sh
python stats.py
python -m unittest discover -s tests -v
```

The first command summarizes the bundled recordings. Pass a JSON path to inspect your own export. The second runs the offline tests.

Build the desktop app on Windows x64 with the .NET Framework C# compiler. Run these commands in PowerShell.

```powershell
python desktop/build.py --out dist/OneOf200.exe
$check = Start-Process -FilePath .\dist\OneOf200.exe -ArgumentList '--smoke-test' -WindowStyle Hidden -Wait -PassThru
$check.ExitCode
```

Exit code `0` confirms that the chat interface loaded offline. The [build script](desktop/build.py) verifies the hashes of pinned CPython and WebView2 packages. For an offline build, pass `--python-zip PATH` and `--webview-package PATH`.

[MIT License](LICENSE) · [Third-party notices](desktop/THIRD_PARTY.md)
