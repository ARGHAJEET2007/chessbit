import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path

from codec import IMAGE, LOCKED, ChessBitError, check, cut, hide_in_png, make_game, run_all
from codec import to_moves, to_pgn, to_zip, unpack

FILE_GAMES = 100


def clean(name):
    name = re.sub(r'[\x00-\x1f\x7f<>:"/\\|?*]', "-", name)[:60].strip(" .")
    if re.fullmatch(r"(?i)con|prn|aux|nul|com\d|lpt\d", name.split(".")[0]):
        name = f"_{name}"
    return name or "item"


def safe_name(name):
    stem, ext = os.path.splitext(re.split(r"[\\/]", name)[-1])
    return clean(stem) + re.sub(r"[^.\w]", "", ext)[:9]


class Store:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.lock = threading.RLock()
        for name in ("data", "zips"):
            (self.folder / name).mkdir(parents=True, exist_ok=True)
        self.index = self.folder / "data" / "history.json"
        saved = json.loads(self.index.read_text("utf-8")) if self.index.exists() else []
        self.items = {item["id"]: item for item in saved}
        self.empty_bin()

    def save_index(self):
        temp = self.index.with_suffix(".tmp")
        temp.write_text(
            json.dumps(list(self.items.values()), ensure_ascii=False, indent=1), "utf-8"
        )
        os.replace(temp, self.index)

    def history(self):
        shown = [item for item in self.items.values() if not item["deleted"]]
        return sorted(shown, key=lambda item: item["when"], reverse=True)

    def payload(self, item_id):
        if item_id not in self.items:
            raise ChessBitError("That item is not in the history any more")
        return check((self.folder / "data" / f"{item_id}.bin").read_bytes())

    def add(self, payload, progress, name=""):
        item_id = hashlib.sha256(payload).hexdigest()[:16]
        if item_id in self.items:
            self.update(item_id, deleted=False, when=int(time.time()))
            return self.items[item_id]

        locked, image = bool(payload[0] & LOCKED), bool(payload[0] & IMAGE)
        title, label = f"Locked {'image' if image else 'message'}", "locked"
        data, file_name = (b"", "") if locked else unpack(payload)
        if file_name:
            title = file_name = safe_name(file_name)
            label = Path(file_name).stem
        elif not locked:
            words = data.decode("utf-8", "replace").split()
            title = " ".join(words)[:80] or "Empty message"
            label = " ".join(words[:5])[:40] or "message"

        games = run_all(make_game, cut(payload), progress)
        with self.lock:
            self.items[item_id] = {
                "id": item_id,
                "name": title,
                "kind": "image" if image else "text",
                "locked": locked,
                "games": len(games),
                "thumb": games[0][2],
                "when": int(time.time()),
                "deleted": False,
                "label": name or label,
                "files": [],
            }
            (self.folder / "data" / f"{item_id}.bin").write_bytes(payload)
            (self.folder / "data" / f"{item_id}.moves").write_bytes(to_moves(games))
            self.save_index()
        return self.items[item_id]

    def find_zip(self, item_id):
        zips = [
            self.folder / name for name in self.items[item_id]["files"] if name.endswith(".zip")
        ]
        return next((path for path in reversed(zips) if path.exists()), None)

    def label(self, item_id):
        item = self.items[item_id]
        return clean(item.get("label") or item.get("folder") or Path(item["files"][0]).stem)

    def add_file(self, item_id, part, name, data):
        with self.lock:
            files = self.items[item_id]["files"]
            (self.folder / part).mkdir(exist_ok=True)
            path, n = self.folder / part / name, 2
            while path.exists() and f"{part}/{path.name}" not in files:
                path = self.folder / part / f"{Path(name).stem}-{n}{Path(name).suffix}"
                n += 1
            path.write_bytes(data)
            saved = f"{part}/{path.name}"
            if saved not in files:
                files.append(saved)
            self.save_index()
            return saved

    def save_board(self, item_id, png):
        name = f"{self.label(item_id)}.png"
        return [self.add_file(item_id, "boards", name, hide_in_png(png, self.payload(item_id)))]

    def save_original(self, item_id, data, name):
        payload = self.payload(item_id)
        if not payload[0] & LOCKED:
            data, name = unpack(payload)
        name = safe_name(name) if name else f"{self.label(item_id)}.txt"
        return [self.add_file(item_id, "originals", name, data)]

    def save_moves(self, item_id, progress):
        games = run_all(make_game, cut(self.payload(item_id)), progress)
        texts = [to_pgn(i, game[0], game[1]) for i, game in enumerate(games)]
        parts = [texts[i : i + FILE_GAMES] for i in range(0, len(texts), FILE_GAMES)]
        label = self.label(item_id)
        names = [f"{label}-{n}.pgn" for n in range(1, len(parts) + 1)]
        if len(parts) == 1:
            names = [f"{label}.pgn"]
        return [
            self.add_file(item_id, "scripts", name, "\n".join(part).encode())
            for name, part in zip(names, parts)
        ]

    def save_zip(self, item_id, name, progress):
        item, payload = self.items[item_id], self.payload(item_id)
        path = self.folder / "data" / f"{item_id}.moves"
        if not path.exists():
            path.write_bytes(to_moves(run_all(make_game, cut(payload), progress)))
        data = to_zip(path.read_bytes(), item["games"], item["locked"])
        saved = self.add_file(item_id, "zips", f"{clean(name)}.zip", data)
        return {**item, "zip": saved, "zip_size": len(data)}

    def update(self, item_id, **changes):
        with self.lock:
            self.items[item_id].update(changes)
            self.save_index()

    def empty_bin(self):
        with self.lock:
            for item in [item for item in self.items.values() if item["deleted"]]:
                hidden = [f"data/{item['id']}.{end}" for end in ("bin", "moves")]
                for name in item["files"] + hidden:
                    try:
                        (self.folder / name).unlink()
                    except OSError:
                        pass
                try:
                    (self.folder / item.get("folder", "data")).rmdir()
                except OSError:
                    pass
                del self.items[item["id"]]
            self.save_index()
