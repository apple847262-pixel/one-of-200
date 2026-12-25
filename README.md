# One of 200

[简体中文 · 赤石科技大模型复健中心](README.zh-CN.md)

**[Download OneOf200.exe for Windows x64](https://github.com/apple847262-pixel/one-of-200/releases/latest/download/OneOf200.exe)** · [All releases](https://github.com/apple847262-pixel/one-of-200/releases)

Can a multiple-choice model write a sentence? This experiment gives **Gemini Decision 2** a keyboard with 200 keys. Every time it picks one, the harness appends that piece to the answer and asks the same question again.

In [one recorded run](examples/zebra.json), the prompt was *Write exactly the lowercase word zebra and nothing else.* The vocabulary has no `zebra` key.

```text
z  →  e  →  b  →  r  →  a  →  <EOS>
```

Six decisions, 7,007 input tokens, zero generated output tokens. The visible answer is the sequence of selections.

## Windows desktop

Double-click `OneOf200.exe` and select **EN** in the top right. The app opens in its own window with a private Python runtime. No separate Python install, terminal or browser tab is needed.

- **Requirements** — Windows 10 or 11 x64, .NET Framework 4.8 and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
- **First launch** — The app unpacks its files under `%LOCALAPPDATA%\OneOf200`. Closing the window stops its local worker.
- **No key included** — Without configured credentials, you can replay the eight bundled runs offline. Open **Runs**, select a recording and press **Replay**. For live requests, [configure your key](#go-live) and reopen the app.
- **Unsigned build** — Keep Windows protections enabled. If you prefer to build the executable yourself, [follow the build instructions](#build-and-test-the-windows-app).

![One of 200 studio](docs/studio.png)

## Run the browser version from source

Download and extract the repository. Open a terminal in the folder containing `app.py`. You need Python 3.11 or newer and a modern browser. The app uses the Python standard library and plain JavaScript.

| Platform | Command |
| --- | --- |
| Windows | `python app.py --offline` or `py -3 app.py --offline` |
| macOS or Linux | `python3 app.py --offline` |

The studio opens in your browser. If it doesn’t, open the loopback URL printed in the terminal. Keep the terminal running and press **Ctrl+C** to shut down. Offline mode skips credential lookup and makes no model calls.

The studio starts in Chinese. Select **EN** in the header to switch to English, or open the URL with `?lang=en`. Switching languages keeps your current run. The 200 output options stay the same.

Open **Runs**, choose a recording and press **Replay**. Select any piece below the response to see how the model scored all 200 options at that step. Try [the silence prompt](examples/silence.json). Asked for three words, the model chose four, `a little still silence`. The trace preserves the mistake.

## Go live

The recorded runs used the [Gemini Developer API](https://aistudio.google.com/docs/decisions-api). Set `GEMINI_DEV_API_KEY` or `GEMINI_API_KEY` in your environment. Keep keys out of source files, shell history and shared screenshots.

Reopen `OneOf200.exe` for the desktop app. To launch the browser version from source, run `python app.py --provider developer`. On macOS or Linux, use `python3` throughout. On Windows, double-clicking `start.cmd` opens the browser version with automatic provider selection.

Enter a short prompt or select **Surprise** to draw from ten shuffled questions. Drawing a question only fills the editor. **Undo** restores your draft.

**Step** requests one decision. **Run live** continues the loop. Use the run settings to adjust the step limit, pacing and repetition guard. Select **Follow up** to carry the conversation into the next prompt. **Continue** resumes an interrupted run, including a previously imported trace from the same provider. Raise the step limit first if the run reached its limit.

Export a PNG receipt or a JSON record with all 200 probabilities for each decision.

**Cost and privacy.** Each live step sends Google the prompt, the full answer so far and the choice criteria. Input tokens count again with every request. A transient failure can trigger up to two retries. Google may count a request even if you stop the run before its answer arrives. Check your project's [pricing](https://aistudio.google.com/docs/pricing#gemini-decision-2) and [rate limits](https://aistudio.google.com/docs/rate-limits#gemini-decision-2) before a long run. Credentials stay in the Python process for the Google request. Exported files include the prompt and response, so review them before sharing.

## Use the terminal

```sh
python cli.py "What is 17 plus 25? Give only the number." --max-steps 8
python cli.py "Write exactly the lowercase word zebra and nothing else." --json zebra-run.json
python cli.py --chat --guard --delay 500
```

The CLI streams selected pieces to standard output and sends diagnostics to standard error. Omit the prompt to read from standard input. Use a new filename for `--json`. Existing recordings are never overwritten.

- `--chat` keeps recent complete turns in an 8,000-character prompt budget. Type `:clear` to reset context or `:quit` to exit. A requested JSON export retains earlier turns even after `:clear`.
- `--max-steps` accepts 1–512 decisions per answer, including the end marker. The default is 48.
- `--guard` stops persistent repetition without rewriting selections. `--delay` adds milliseconds between decisions.
- `--provider auto` prefers Vertex when both project and credentials are configured. Use `--provider developer` or `--provider vertex` to pin the route. The model is always `gemini-decision-2`.

### Resume a single answer

Save a partial run and continue from its last recorded choice.

```sh
python cli.py "Spell the word zebra." --max-steps 2 --json partial.json
python cli.py --resume partial.json --max-steps 20 --json continued.json
```

The terminal prints the saved prefix first. Only new choices trigger requests. The new trace keeps all earlier choices, probabilities and timing data. The 20-step limit includes the two saved decisions, leaving at most 18 new requests before retries. The original file stays intact.

Use a single-turn trace with 1–511 decisions that ended at the step limit, on interruption or on error. The model, English vocabulary and provider must match. Automatic routing uses the recorded provider when resuming. Omit the prompt and `--chat`. Choose a new output filename and a total step limit higher than the saved count.

**Vertex is experimental.** Set `GOOGLE_CLOUD_PROJECT` and `VERTEX_ACCESS_TOKEN` for the [Google Cloud Decisions endpoint](https://docs.cloud.google.com/gemini/platform/models/capabilities/decisions/developer-guide). The adapter also accepts `VERTEX_API_KEY` for a project-bound key. Live Vertex access and key compatibility remain unverified.

## How the loop works

[The vocabulary](vocab/en.json) contains 139 English words and fragments, 26 lowercase letters, 10 digits, 22 punctuation marks and symbols, one space, one newline and `<EOS>`. These are application-level choices. Google counts input tokens separately.

1. [The harness](harness.py) sends one `choice` question with the original task and the exact answer prefix.
2. It checks the selected option, all 200 probabilities and the usage report.
3. It appends the selected piece verbatim, including whitespace. Choosing `<EOS>` ends the answer without adding any text.
4. It sends the updated prefix on the next step. A step limit, manual stop or optional repetition guard can end a run early.

Use `python stats.py` to summarize all eight bundled runs or `python stats.py my-run.json` to inspect an export. API time counts successful requests, excluding pacing and retry delays.

The model can misspell words, repeat itself or stop too soon. Short tasks make those choices easy to inspect. To run the offline test suite, use `python -m unittest discover -s tests -v`.

## Build and test the Windows app

From the repository root on Windows x64, use Python 3.11+ and the C# compiler included with .NET Framework 4.8. The [build script](desktop/build.py) downloads pinned CPython and WebView2 SDK packages and checks their SHA-256 hashes before packaging.

```powershell
python desktop/build.py --out dist/OneOf200.exe
$check = Start-Process -FilePath .\dist\OneOf200.exe -ArgumentList '--smoke-test' -WindowStyle Hidden -Wait -PassThru
$check.ExitCode
```

Exit code `0` means the hidden window loaded all 200 keys and the recorded `hello world!` response. The smoke test skips credential lookup and makes no model requests. For a visible replay-only session, run `.\dist\OneOf200.exe --offline`.

For an offline build, supply both pinned packages with `--python-zip PATH` and `--webview-package PATH`. The same hash checks apply.

## License

The project uses the [MIT License](LICENSE). The Windows executable bundles CPython and WebView2 SDK components under their own licenses. See [third-party notices](desktop/THIRD_PARTY.md) for versions, upstream packages and the locations of their license files.
