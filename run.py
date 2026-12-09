"""Serve the Mirage Vision Lab static site on loopback.

The browser downloads the WASM runtime and Mirage weights on first visit
(about 22 MiB), shows progress, and caches them for later loads. Use
--prefetch to mirror those files into public/runtime/ for offline or
air-gapped demos.
"""
import argparse
import hashlib
import shutil
import tempfile
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PUBLIC = Path(__file__).resolve().parent / "public"
ENGINE = "https://huggingface.co/Cactus-Compute/cactus/resolve/1a028f5a3972b67dd8d8752f882113d475e7ec4c/releases/4.0.0/wasm/"
WEIGHTS = "https://huggingface.co/Cactus-Compute/mirage/resolve/3d03cee88c0acbe4e71b94b567ab14e6e55f40c9/"
ASSETS = {
    "cactus.js": (ENGINE, "bb61bcf0c48712bfb9cd0ade8f0748889dfde9944ac308220f42afbc605f82bc"),
    "cactus.wasm": (ENGINE, "4198b30795ded7739fe6c9e80bf26d5a844767c081574d40c8dc0487cde8b4b6"),
    "mirage.cact": (WEIGHTS, "4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237"),
}


def prepare_assets():
    directory = PUBLIC / "runtime"
    directory.mkdir(exist_ok=True)
    for name, (base, expected) in ASSETS.items():
        target = directory / name
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == expected:
            continue
        print(f"Downloading {name}…", flush=True)
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as output:
            temp = Path(output.name)
        try:
            with urllib.request.urlopen(base + name, timeout=120) as response, temp.open("wb") as output:
                shutil.copyfileobj(response, output)
            if hashlib.sha256(temp.read_bytes()).hexdigest() != expected:
                raise ValueError(f"Checksum mismatch for {name}. Run again to retry.")
            temp.replace(target)
        finally:
            temp.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--prefetch",
        action="store_true",
        help="Download runtime assets into public/runtime/ before serving",
    )
    args = parser.parse_args()
    if args.prefetch:
        prepare_assets()
    handler = partial(SimpleHTTPRequestHandler, directory=str(PUBLIC))
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"Open http://localhost:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
