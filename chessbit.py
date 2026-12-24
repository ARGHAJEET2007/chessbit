import argparse
import http.client
import json
import os
import platform
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote

from codec import IMAGE, LOCKED, MAX_DATA, ChessBitError, cut, from_file, make_game, pack, seal
from codec import to_pgn, unpack
from store import Store, safe_name

PORT = 47821
MAX_UPLOAD = 80_000_000
WEB = Path(__file__).resolve().parent / "web"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css",
    ".js": "text/javascript",
    ".png": "image/png",
    ".woff": "font/woff",
}
PAGES = {f"/{path.relative_to(WEB).as_posix()}": path for path in WEB.rglob("*.*")}
PAGES["/"] = WEB / "index.html"
POLICY = (
    "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; form-action 'none'"
)


PICK_FOLDER = """
import sys, tkinter
from tkinter import filedialog
root = tkinter.Tk()
root.withdraw()
root.attributes("-topmost", True)
folder = filedialog.askdirectory(parent=root, title="Choose a folder for ChessBit")
sys.stdout.buffer.write(folder.encode())
"""


def problem(error):
    if isinstance(error, ChessBitError):
        return {"error": str(error)}
    lines = traceback.format_exception(type(error), error, error.__traceback__)
    system = f"Python {platform.python_version()}, {platform.platform()}"
    reason = " ".join(str(error).split())[:90] or type(error).__name__
    return {"error": f"That did not work: {reason}", "details": f"{system}\n{''.join(lines)}"}


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"
    allow_reuse_port = False


class App:
    def __init__(self):
        self.store = None
        self.note = None
        self.token = secrets.token_urlsafe(24)
        self.jobs = {}
        self.windows = 0
        self.opened = False
        self.count_lock = threading.Lock()
        self.work_lock = threading.Lock()
        try:
            self.server = Server(("127.0.0.1", PORT), Handler)
        except OSError:
            self.server = Server(("127.0.0.1", 0), Handler)
        self.server.app = self
        self.port = self.server.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}/?t={self.token}"

    def use_folder(self, folder):
        note = folder / "data" / "running.txt"
        if running_url(note):
            raise ChessBitError("Another ChessBit window is using that folder")
        try:
            self.store = Store(folder)
            note.touch(mode=0o600)
            note.write_text(self.url)
        except OSError:
            self.store = None
            raise ChessBitError("That folder can't be used. Choose another one") from None
        self.note = note

    def start_job(self, work):
        job_id = secrets.token_hex(8)
        job = self.jobs[job_id] = {"state": "busy", "part": 0}

        def progress(done, total):
            job["part"] = done / total

        def run():
            try:
                with self.work_lock:
                    job["item"] = work(progress)
                job["state"] = "done"
            except Exception as error:
                job.update(problem(error))
                job["state"] = "error"

        threading.Thread(target=run, daemon=True).start()
        return {"job": job_id}

    def stop_when_closed(self):
        idle = 0
        while idle < 6:
            time.sleep(1)
            busy = any(job["state"] == "busy" for job in self.jobs.values())
            idle = 0 if self.windows or busy or not self.opened else idle + 1
        self.server.shutdown()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, body, code=200, kind="application/json", **headers):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        headers = {
            "Content-Type": kind,
            "Content-Length": len(body),
            "Content-Security-Policy": POLICY,
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            **{key.replace("_", "-"): value for key, value in headers.items()},
        }
        self.send_response(code)
        for key, value in headers.items():
            self.send_header(key, str(value))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in PAGES:
            page = PAGES[path]
            self.reply(page.read_bytes(), kind=TYPES.get(page.suffix, "text/plain"))
        else:
            self.answer("get", path)

    def do_POST(self):
        self.answer("post", self.path)

    def answer(self, method, path):
        self.app, self.store = self.server.app, self.server.app.store
        token = self.headers.get("X-Token", "").encode()
        if self.headers.get("Host") != f"127.0.0.1:{self.app.port}" or not secrets.compare_digest(
            token, self.app.token.encode()
        ):
            return self.reply({"error": "Not allowed"}, 403)
        size = int(self.headers.get("Content-Length") or 0)
        if size > MAX_UPLOAD:
            return self.reply({"error": "That file is too big"}, 413)
        self.body = self.rfile.read(size)
        self.name = unquote(self.headers.get("X-Name", ""))
        _, _, action, *args = path.split("/") + [""]
        try:
            getattr(self, f"{method}_{action.replace('-', '_')}")(*filter(None, args))
        except ConnectionError:
            pass
        except Exception as error:
            self.reply(problem(error), 400)

    def get_alive(self):
        self.send_response(200)
        self.end_headers()
        with self.app.count_lock:
            self.app.windows += 1
            self.app.opened = True
        try:
            while True:
                self.wfile.write(b".")
                time.sleep(1)
        finally:
            with self.app.count_lock:
                self.app.windows -= 1

    def get_history(self):
        self.reply(self.store.history())

    def get_job(self, job_id):
        job = dict(self.app.jobs[job_id])
        self.reply(job)
        if job["state"] != "busy":
            self.app.jobs.pop(job_id, None)

    def get_game(self, item_id, number):
        job = cut(self.store.payload(item_id))[int(number)]
        moves, result, _ = make_game(job)
        self.reply({"moves": moves, "script": to_pgn(int(number), moves, result)})

    def get_original(self, item_id):
        payload = self.store.payload(item_id)
        data, name = (payload[5:], "") if payload[0] & LOCKED else unpack(payload)
        self.reply(data, kind="application/octet-stream", X_Name=quote(name))

    def post_encode(self, kind, locked=""):
        if not self.body:
            raise ChessBitError("There is nothing to encode")
        if len(self.body) > MAX_DATA + 300:
            raise ChessBitError("That is too big. The limit is 3 MB")
        image = kind == "image"
        if locked:
            payload = seal(LOCKED | IMAGE * image, self.body)
        else:
            payload = pack(self.body, safe_name(self.name) if image else "", image)
        zip_name = unquote(self.headers.get("X-Zip", ""))

        def work(progress):
            item = self.store.add(payload, progress, zip_name)
            return self.store.save_zip(item["id"], zip_name, progress) if zip_name else item

        self.reply(self.app.start_job(work))

    def post_decode(self):
        def work(progress):
            payload = from_file(self.body, lambda done, total: progress(done, total * 2))
            return self.store.add(payload, lambda done, total: progress(done + total, total * 2))

        self.reply(self.app.start_job(work))

    def post_save_zip(self, item_id):
        self.store.payload(item_id)
        work = partial(self.store.save_zip, item_id, self.name)
        self.reply(self.app.start_job(work))

    def post_save_board(self, item_id):
        self.reply(self.store.save_board(item_id, self.body))

    def post_save_moves(self, item_id):
        self.store.payload(item_id)
        self.reply(self.app.start_job(partial(self.store.save_moves, item_id)))

    def post_save_original(self, item_id):
        self.reply(self.store.save_original(item_id, self.body, self.name))

    def post_delete(self, item_id):
        self.store.update(item_id, deleted=True)
        self.reply({})

    def post_restore(self, item_id):
        self.store.update(item_id, deleted=False)
        self.reply({})

    def post_open_folder(self, item_id=""):
        found = self.store.find_zip(item_id) if item_id else None
        folder = found.parent if found else self.store.folder
        if os.name == "nt" and found:
            subprocess.Popen(f'explorer /select,"{found}"')
        elif os.name == "nt":
            os.startfile(folder)
        else:
            opener = "open" if sys.platform == "darwin" else "xdg-open"
            subprocess.Popen([opener, folder], stderr=subprocess.DEVNULL)
        self.reply({})

    def get_setup(self):
        folder = default_folder()
        used = (folder / "data" / "history.json").exists()
        self.reply({"ready": bool(self.store), "folder": str(folder), "used": used})

    def post_browse(self):
        picked = subprocess.run([sys.executable, "-c", PICK_FOLDER], stdout=subprocess.PIPE)
        if picked.returncode:
            raise ChessBitError("The folder window can't open here. Type the folder instead")
        folder = picked.stdout.decode()
        self.reply({"folder": str(own_folder(Path(folder))) if folder else ""})

    def post_setup(self):
        folder = Path(self.body.decode().strip().strip('"')).expanduser()
        if not folder.is_absolute():
            raise ChessBitError("Type the full folder, or press Browse")
        if not self.store:
            folder = own_folder(folder)
            self.app.use_folder(folder)
            settings_file().write_text(str(folder), "utf-8")
        self.reply({})


def find_browser():
    roots = [
        os.environ.get(key, "") for key in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData")
    ]
    places = [
        *(f"{root}/Google/Chrome/Application/chrome.exe" for root in roots),
        *(f"{root}/Microsoft/Edge/Application/msedge.exe" for root in roots),
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        *(shutil.which(name) or "" for name in ("google-chrome", "chromium", "microsoft-edge")),
    ]
    return next((place for place in places if os.path.isfile(place)), None)


def open_window(url):
    browser = find_browser()
    if browser:
        quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        subprocess.Popen([browser, f"--app={url}", "--window-size=1366,768"], **quiet)
    else:
        webbrowser.open(url)


def running_url(note):
    try:
        url = note.read_text()
        host, token = url[len("http://") :].split("/?t=")
        link = http.client.HTTPConnection(host, timeout=2)
        link.request("GET", "/api/history", headers={"X-Token": token})
        return url if link.getresponse().status == 200 else None
    except (OSError, ValueError, http.client.HTTPException):
        return None


def default_folder():
    old = Path.home() / "ChessStore"
    return old if old.exists() else Path.home() / "ChessBit"


def settings_file():
    return Path.home() / ".chessbit"


def saved_folder():
    try:
        folder = Path(settings_file().read_text("utf-8"))
        return folder if folder.is_absolute() and folder.is_dir() else None
    except (OSError, ValueError):
        return None


def own_folder(folder):
    ours = folder.name.lower() in ("chessbit", "chessstore")
    if ours or (folder / "data" / "history.json").exists():
        return folder
    busy = folder.is_dir() and any(folder.iterdir())
    return folder / "ChessBit" if busy else folder


def main():
    parser = argparse.ArgumentParser(description="Hide text or an image inside chess games.")
    parser.add_argument("--folder", type=Path, help="use this folder for this run")
    parser.add_argument("--no-window", action="store_true", help="only print the address")
    args = parser.parse_args()
    show = partial(print, flush=True) if args.no_window else open_window

    folder = args.folder or saved_folder()
    url = folder and running_url(folder / "data" / "running.txt")
    if url:
        print("ChessBit is already running.")
        return show(url)

    app = App()
    if folder:
        app.use_folder(folder)
    print(f"ChessBit is open. Your data is in {folder or 'the folder you choose'}", flush=True)
    print("Close the window or press Ctrl+C to stop.", flush=True)
    show(app.url)
    threading.Thread(target=app.stop_when_closed, daemon=True).start()
    try:
        app.server.serve_forever()
    except KeyboardInterrupt:
        pass
    if app.store:
        app.store.empty_bin()
        app.note.unlink()


if __name__ == "__main__":
    main()
