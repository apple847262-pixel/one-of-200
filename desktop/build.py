"""Build the x64 Windows studio with only Python and the .NET Framework SDK tools."""

from __future__ import annotations

import argparse
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PYTHON_URL = "https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip"
PYTHON_HASH = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"
WEBVIEW_URL = ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/"
               "1.0.4443.33/microsoft.web.webview2.1.0.4443.33.nupkg")
WEBVIEW_HASH = "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b"
MANAGED = ("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")

# Keep this allowlist explicit. User recordings and local settings are private.
APP_FILES = (
    "desktop_server.py", "app.py", "codec200.py", "loop_guard.py", "harness.py", "history_store.py",
    "vocab/en.json",
    "examples/balloon.json", "examples/dream.json", "examples/freedom.json",
    "examples/hello.json", "examples/math.json", "examples/paris.json",
    "examples/silence.json", "examples/zebra.json",
    "web/engine.js", "web/index.html", "web/main.js", "web/mark.svg",
    "web/panel.js", "web/store.js", "web/style.css", "web/library.js",
)


def dependency(folder: Path, supplied: Path | None, url: str, checksum: str) -> Path:
    if supplied:
        package = supplied.resolve(strict=True)
    else:
        package = folder / url.rsplit("/", 1)[1]
        print("Downloading", package.name, flush=True)
        with urlopen(url, timeout=90) as source, package.open("xb") as dest:
            shutil.copyfileobj(source, dest)
    if sha256(package.read_bytes()).hexdigest() != checksum:
        raise ValueError(f"SHA-256 mismatch for {package.name}")
    return package


def bundle(folder: Path, python: Path, webview: Path) -> Path:
    payload = folder / "Payload.zip"
    with ZipFile(payload, "x") as out, ZipFile(python) as runtime, ZipFile(webview) as sdk:
        def add(name: str, data: bytes) -> None:
            # Stable timestamps keep the embedded content ID independent of checkout time.
            out.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=6)

        for name in runtime.namelist():
            if name != Path(name).name:
                raise ValueError(f"Unexpected embedded Python entry {name!r}")
            data = runtime.read(name)
            if name == "python314._pth":
                data = data.rstrip() + b"\r\n..\\app\r\n"
            add("runtime/" + name, data)
        for name in MANAGED:
            dll = sdk.read("lib/net462/" + name)
            (folder / name).write_bytes(dll)
            add(name, dll)
        add("WebView2Loader.dll", sdk.read("runtimes/win-x64/native/WebView2Loader.dll"))
        for name in ("LICENSE.txt", "NOTICE.txt"):
            add("licenses/WebView2/" + name, sdk.read(name))
        add("LICENSE", (ROOT / "LICENSE").read_bytes())
        add("THIRD_PARTY.md", (HERE / "THIRD_PARTY.md").read_bytes())
        for name in APP_FILES:
            add("app/" + name, (ROOT / name).read_bytes())
    return payload


def compile_app(folder: Path, payload: Path, output: Path) -> None:
    csc = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    if not csc.is_file():
        raise FileNotFoundError("Build on Windows x64 with .NET Framework 4.8 installed.")
    refs = ("System.IO.Compression.dll", "System.IO.Compression.FileSystem.dll",
            "System.Windows.Forms.dll", "System.Drawing.dll", *MANAGED)
    command = [
        str(csc), "/nologo", "/target:winexe", "/platform:x64", "/codepage:65001",
        "/optimize+", "/debug-", "/out:OneOf200.exe",
        "/win32manifest:" + str(HERE / "app.manifest"),
        "/win32icon:" + str(HERE / "chishi.ico"),
        "/resource:" + payload.name + ",Payload.zip",
        *("/reference:" + name for name in refs),
        *(str(HERE / src) for src in ("Program.cs", "StudioForm.cs", "AssemblyInfo.cs")),
    ]
    subprocess.run(command, cwd=folder, check=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(folder / "OneOf200.exe", output)
    print(f"Built {output.name} ({output.stat().st_size:,} bytes)")
    print("SHA-256", sha256(output.read_bytes()).hexdigest())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("dist/OneOf200.exe"))
    parser.add_argument("--python-zip", type=Path, help="Use the pinned CPython embedded ZIP offline")
    parser.add_argument("--webview-package", type=Path, help="Use the pinned WebView2 NuGet package offline")
    args = parser.parse_args()
    if args.out.suffix.lower() != ".exe":
        parser.error("--out must point to a Windows .exe file")
    with TemporaryDirectory(prefix="OneOf200-") as tmp:
        folder = Path(tmp)
        python = dependency(folder, args.python_zip, PYTHON_URL, PYTHON_HASH)
        webview = dependency(folder, args.webview_package, WEBVIEW_URL, WEBVIEW_HASH)
        payload = bundle(folder, python, webview)
        compile_app(folder, payload, args.out.resolve())


if __name__ == "__main__":
    main()
