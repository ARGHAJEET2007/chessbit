import io
import re
import struct
import zipfile
import zlib
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context

from board import Board, find_san, sq_name

ONE_GAME = 120
PIECE = 58
PARALLEL_FROM = 60
MAX_DATA = 3_000_000
ZIPPED, LOCKED, IMAGE = 1, 2, 4
PNG_START = b"\x89PNG\r\n\x1a\n"
ZIP_START = b"PK\x03\x04"
MOVES_STARTS = (b"ChessBit1\n", b"ChessStore1\n")
MOVES_FILE = "games.moves"
MAX_MOVES = 12_000_000
IMAGE_STARTS = (b"\xff\xd8\xff", b"GIF8", b"BM", b"RIFF")
DAMAGED = "The games are damaged, so nothing was decoded"


class ChessBitError(Exception):
    pass


def write_number(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def read_number(data, i):
    n = shift = 0
    while True:
        n |= (data[i] & 127) << shift
        shift += 7
        i += 1
        if data[i - 1] < 128:
            return n, i


def play(data):
    n = int.from_bytes(b"\x01" + data, "big")
    board, moves, result = Board(), [], "*"
    legal = board.legal_moves()
    while n:
        if not legal or board.auto_drawn():
            return None
        choices = len(legal)
        n, pick = divmod(n, choices)
        move = legal[pick]
        text = board.san(move, legal)
        board.push(move)
        legal = board.legal_moves()
        if board.in_check():
            text += "+" if legal else "#"
        moves.append(f"{sq_name(move[0])}{sq_name(move[1])}{move[2]}:{text}:{pick + 1}:{choices}")
    if not legal:
        result = "1/2-1/2" if not board.in_check() else "0-1" if board.white else "1-0"
    return moves, result, "".join(board.sq)


def make_game(job):
    set_id, number, count, piece = job
    body = set_id + write_number(number) + write_number(count) + piece
    for retry in range(256):
        game = play(bytes([retry, zlib.crc32(body) & 255]) + body)
        if game:
            return game
    raise ChessBitError("This could not be turned into a game")


def read_game(steps):
    board, n, scale = Board(), 0, 1
    for ply, step in enumerate(steps):
        legal = board.legal_moves()
        try:
            pick = step if isinstance(step, int) else find_san(board, legal, step)
            move = legal[pick]
        except (IndexError, ValueError):
            if isinstance(step, int):
                return DAMAGED
            if ply == 0:
                return "This does not look like a chess script"
            dots = "..." if ply % 2 else "."
            return f"Move {ply // 2 + 1}{dots} {step[:12]} is not legal, so this game was changed"
        n += pick * scale
        scale *= len(legal)
        board.push(move)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")[1:]
    ours = len(raw) > 5 and raw[1] == zlib.crc32(raw[2:]) & 255
    return raw[2:] if ours else "No message in this script"


def run_all(func, jobs, progress):
    results = []

    def collect(source):
        for result in source:
            results.append(result)
            progress(len(results), len(jobs))

    if len(jobs) >= PARALLEL_FROM:
        try:
            with ProcessPoolExecutor(mp_context=get_context("spawn")) as pool:
                collect(pool.map(func, jobs, chunksize=8))
        except (BrokenProcessPool, OSError):
            results.clear()
    if not results:
        collect(map(func, jobs))
    return results


def seal(flags, body):
    return bytes([flags]) + struct.pack(">I", zlib.crc32(body)) + body


def pack(data, name, image):
    label = name.encode()
    small = zlib.compress(data, 9)
    zipped = len(small) < len(data)
    flags = ZIPPED * zipped | IMAGE * image
    return seal(flags, bytes([len(label)]) + label + (small if zipped else data))


def unpack(payload):
    start = 6 + payload[5]
    name, data = payload[6:start].decode(), payload[start:]
    if payload[0] & ZIPPED:
        data = zlib.decompressobj().decompress(data, MAX_DATA)
    return data, name


def check(payload):
    if len(payload) < 6 or seal(payload[0], payload[5:]) != payload:
        raise ChessBitError(DAMAGED)
    return payload


def cut(payload):
    size = ONE_GAME if len(payload) <= ONE_GAME else PIECE
    pieces = [payload[i : i + size] for i in range(0, len(payload), size)]
    return [(payload[1:3], i, len(pieces), piece) for i, piece in enumerate(pieces)]


def to_pgn(number, moves, result):
    words = []
    for i, move in enumerate(moves):
        if i % 2 == 0:
            words.append(f"{i // 2 + 1}.")
        words.append(move.split(":")[1])
    lines = [""]
    for word in words + [result]:
        if len(lines[-1]) + len(word) > 79:
            lines.append("")
        lines[-1] = f"{lines[-1]} {word}".strip()
    tags = {
        "Event": "ChessBit",
        "Site": "?",
        "Date": "????.??.??",
        "Round": number + 1,
        "White": "ChessBit",
        "Black": "ChessBit",
        "Result": result,
    }
    head = "\n".join(f'[{key} "{value}"]' for key, value in tags.items())
    return head + "\n\n" + "\n".join(lines) + "\n"


def parse_pgn(text):
    text = re.sub(r"\{[^}]*\}", " ", text)
    text = re.sub(r"(\[\w+ \"[^\"]*\"\]\s*)+", " NEW ", text)
    text = re.sub(r"\d+\.+|\$\d+|(?<!\S)(\*|1-0|0-1|1/2-1/2)(?!\S)", " ", text)
    return [game.split() for game in text.split(" NEW ") if game.strip()]


def to_moves(games):
    packed = [MOVES_STARTS[0]]
    for moves, _, _ in games:
        picks = bytes(int(move.split(":")[2]) - 1 for move in moves)
        packed.append(struct.pack(">H", len(picks)) + picks)
    return b"".join(packed)


def parse_moves(data):
    games, i = [], data.find(b"\n") + 1
    while i < len(data):
        size = int.from_bytes(data[i : i + 2], "big")
        games.append(data[i + 2 : i + 2 + size])
        i += 2 + size
    return [game for game in games if game]


def to_zip(moves, count, locked):
    readme = (
        "Made with ChessBit\r\n\r\n"
        f"{MOVES_FILE} holds the moves of {count:,} chess {'game' if count == 1 else 'games'}.\r\n"
        "To get the original back, open ChessBit and drop this zip on Decode, File.\r\n"
    )
    if locked:
        readme += "It is locked, so you also need the password.\r\n"
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as box:
        box.writestr(MOVES_FILE, moves)
        box.writestr("readme.txt", readme)
    return out.getvalue()


def from_zip(data, progress):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as box:
            names = [name for name in box.namelist() if name.split("/")[-1] == MOVES_FILE]
            if not names:
                raise ChessBitError("This zip was not made with ChessBit")
            with box.open(names[0]) as file:
                moves = file.read(MAX_MOVES + 1)
    except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError):
        raise ChessBitError("This zip is damaged, so nothing was decoded") from None
    if len(moves) > MAX_MOVES:
        raise ChessBitError("This zip is too big to be from ChessBit")
    return from_games(parse_moves(moves), progress)


def from_games(games, progress):
    if not games:
        raise ChessBitError("No chess moves found")
    found = run_all(read_game, games, progress)
    good = [raw for raw in found if isinstance(raw, bytes)]
    if not good:
        raise ChessBitError(found[0])
    sets = {}
    for raw in good:
        number, i = read_number(raw, 2)
        count, i = read_number(raw, i)
        sets.setdefault((raw[:2], count), {})[number] = raw[i:]
    (_, count), pieces = max(sets.items(), key=lambda item: len(item[1]) / item[0][1])
    if len(pieces) == count:
        return check(b"".join(pieces[i] for i in range(count)))
    if len(pieces) == 1:
        raise ChessBitError(
            f"This is only game {min(pieces) + 1} of {count}. Use the file with all the games"
        )
    first = next(i for i in range(count) if i not in pieces) + 1
    raise ChessBitError(
        f"{count - len(pieces)} of {count} games missing or changed, first is game {first}"
    )


def png_blocks(png):
    i = 8
    while i + 12 <= len(png):
        size = int.from_bytes(png[i : i + 4], "big")
        yield i, png[i + 4 : i + 8], png[i + 8 : i + 8 + size]
        i += size + 12


def hide_in_png(png, payload):
    end = next((i for i, kind, _ in png_blocks(png) if kind == b"IEND"), None)
    if not png.startswith(PNG_START) or end is None:
        raise ChessBitError("The board image could not be made")
    block = b"chSt" + payload
    size, checksum = struct.pack(">I", len(payload)), struct.pack(">I", zlib.crc32(block))
    return png[:end] + size + block + checksum + png[end:]


def from_png(png):
    for _, kind, body in png_blocks(png):
        if kind == b"chSt":
            return check(body)
    raise ChessBitError("No games in this image. Use the original board image or the moves file")


def from_file(data, progress):
    if data.startswith(PNG_START):
        return from_png(data)
    if data.startswith(IMAGE_STARTS):
        raise ChessBitError("This is not a ChessBit board image. Those are PNG files")
    if data.startswith(ZIP_START):
        return from_zip(data, progress)
    if data.startswith(MOVES_STARTS):
        return from_games(parse_moves(data), progress)
    return from_games(parse_pgn(data.decode("utf-8-sig", "replace")), progress)
