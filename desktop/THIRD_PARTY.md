# Windows desktop components

One of 200 is an independent project. References to third-party products identify the components and services it uses.

Paths below are relative to the extracted desktop payload.

| Component | What ships | Included notices |
| --- | --- | --- |
| [CPython 3.14.11, Windows x64 embeddable ZIP](https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip) | Private interpreter and standard library. The bundled `runtime/python314._pth` includes `..\app` so the interpreter can import the local app. | `runtime/LICENSE.txt` |
| [Microsoft.Web.WebView2 SDK 1.0.4443.33, NuGet package](https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4443.33/microsoft.web.webview2.1.0.4443.33.nupkg) | The `net462` Core and WinForms assemblies and the `win-x64` native `WebView2Loader.dll`. | `licenses/WebView2/LICENSE.txt` and `licenses/WebView2/NOTICE.txt` |

The desktop window uses the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) installed on Windows. Install the Evergreen Runtime separately if it is missing.

Gemini Decision 2 is a remote Google service. Live runs use your configured credentials. Local replays work offline.
