import re
from collections import Counter

ROOK_DIRS = ((1, 0), (-1, 0), (0, 1), (0, -1))
BISHOP_DIRS = ((1, 1), (1, -1), (-1, 1), (-1, -1))


def _ray(sq, df, dr):
    out, f, r = [], sq % 8 + df, sq // 8 + dr
    while 0 <= f < 8 and 0 <= r < 8:
        out.append(r * 8 + f)
        f, r = f + df, r + dr
    return tuple(out)


def _steps(sq, deltas):
    return tuple(r[0] for r in (_ray(sq, f, d) for f, d in deltas) if r)


ROOK_RAYS = [tuple(r for r in (_ray(s, *d) for d in ROOK_DIRS) if r) for s in range(64)]
BISHOP_RAYS = [tuple(r for r in (_ray(s, *d) for d in BISHOP_DIRS) if r) for s in range(64)]
QUEEN_RAYS = [ROOK_RAYS[s] + BISHOP_RAYS[s] for s in range(64)]
KNIGHT = [
    _steps(s, ((1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)))
    for s in range(64)
]
KING = [_steps(s, ROOK_DIRS + BISHOP_DIRS) for s in range(64)]
WPAWN_HITS = [_steps(s, ((1, 1), (-1, 1))) for s in range(64)]
BPAWN_HITS = [_steps(s, ((1, -1), (-1, -1))) for s in range(64)]
SLIDER_RAYS = {"R": ROOK_RAYS, "B": BISHOP_RAYS, "Q": QUEEN_RAYS}
LOSES = {0: "Q", 7: "K", 4: "KQ", 56: "q", 63: "k", 60: "kq"}


def sq_name(s):
    return "abcdefgh"[s % 8] + str(s // 8 + 1)


class Board:
    def __init__(self):
        self.sq = list("RNBQKBNRPPPPPPPP" + "." * 32 + "pppppppprnbqkbnr")
        self.white = True
        self.castling = "KQkq"
        self.ep = -1
        self.quiet = 0
        self.seen = Counter([self._key()])

    def _key(self):
        return "".join(self.sq), self.white, self.castling, self.ep

    def attacked(self, s, by_white):
        b = self.sq
        n, k, r, q, bi, p = "NKRQBP" if by_white else "nkrqbp"
        for t in KNIGHT[s]:
            if b[t] == n:
                return True
        for t in KING[s]:
            if b[t] == k:
                return True
        for t in (BPAWN_HITS if by_white else WPAWN_HITS)[s]:
            if b[t] == p:
                return True
        for rays, slider in ((ROOK_RAYS[s], r), (BISHOP_RAYS[s], bi)):
            for ray in rays:
                for t in ray:
                    c = b[t]
                    if c != ".":
                        if c == slider or c == q:
                            return True
                        break
        return False

    def in_check(self):
        return self.attacked(self.sq.index("K" if self.white else "k"), not self.white)

    def legal_moves(self):
        b, white = self.sq, self.white
        own = str.isupper if white else str.islower
        foe = str.islower if white else str.isupper
        king = b.index("K" if white else "k")
        moves = []

        pins, checks = {}, []
        for rays, kinds in ((ROOK_RAYS[king], "rq"), (BISHOP_RAYS[king], "bq")):
            for ray in rays:
                blocker = -1
                for i, t in enumerate(ray):
                    c = b[t]
                    if c == ".":
                        continue
                    if own(c):
                        if blocker >= 0:
                            break
                        blocker = t
                    else:
                        if c.lower() in kinds:
                            if blocker >= 0:
                                pins[blocker] = ray[: i + 1]
                            else:
                                checks.append(ray[: i + 1])
                        break
        enemy_n, enemy_p = ("n", "p") if white else ("N", "P")
        checks += [(t,) for t in KNIGHT[king] if b[t] == enemy_n]
        checks += [(t,) for t in (WPAWN_HITS if white else BPAWN_HITS)[king] if b[t] == enemy_p]

        b[king] = "."
        for t in KING[king]:
            if not own(b[t]) and not self.attacked(t, not white):
                moves.append((king, t, ""))
        b[king] = "K" if white else "k"
        if len(checks) > 1:
            return sorted(moves)
        block = checks[0] if checks else None

        if not checks:
            home = 0 if white else 56
            rights = "KQ" if white else "kq"
            if (
                rights[0] in self.castling
                and b[home + 5] == b[home + 6] == "."
                and not self.attacked(home + 5, not white)
                and not self.attacked(home + 6, not white)
            ):
                moves.append((king, home + 6, ""))
            if (
                rights[1] in self.castling
                and b[home + 1] == b[home + 2] == b[home + 3] == "."
                and not self.attacked(home + 3, not white)
                and not self.attacked(home + 2, not white)
            ):
                moves.append((king, home + 2, ""))

        up = 8 if white else -8
        start, last = (1, 7) if white else (6, 0)
        hits = WPAWN_HITS if white else BPAWN_HITS
        for s in range(64):
            c = b[s]
            if c == "." or not own(c):
                continue
            kind = c.upper()
            if kind == "K":
                continue
            targets = []
            if kind == "P":
                if b[s + up] == ".":
                    targets.append(s + up)
                    if s // 8 == start and b[s + 2 * up] == ".":
                        targets.append(s + 2 * up)
                for t in hits[s]:
                    if foe(b[t]):
                        targets.append(t)
                    elif t == self.ep and self._ep_is_safe(s, t, king):
                        moves.append((s, t, ""))
            elif kind == "N":
                targets = [t for t in KNIGHT[s] if not own(b[t])]
            else:
                for ray in SLIDER_RAYS[kind][s]:
                    for t in ray:
                        d = b[t]
                        if d == ".":
                            targets.append(t)
                        else:
                            if foe(d):
                                targets.append(t)
                            break
            pin = pins.get(s)
            for t in targets:
                if (pin and t not in pin) or (block and t not in block):
                    continue
                if kind == "P" and t // 8 == last:
                    moves += [(s, t, p) for p in "BNQR"]
                else:
                    moves.append((s, t, ""))
        return sorted(moves)

    def _ep_is_safe(self, s, t, king):
        b = self.sq
        victim = t - 8 if self.white else t + 8
        saved = b[s], b[t], b[victim]
        b[t], b[s], b[victim] = b[s], ".", "."
        safe = not self.attacked(king, not self.white)
        b[s], b[t], b[victim] = saved
        return safe

    def push(self, move):
        s, t, promo = move
        b, c = self.sq, self.sq[s]
        kind = c.upper()
        self.quiet = 0 if kind == "P" or b[t] != "." else self.quiet + 1
        if kind == "P" and t == self.ep:
            b[t - 8 if self.white else t + 8] = "."
        if kind == "K" and abs(s - t) == 2:
            rook_from, rook_to = (t + 1, t - 1) if t > s else (t - 2, t + 1)
            b[rook_to], b[rook_from] = b[rook_from], "."
        b[s] = "."
        b[t] = (promo if self.white else promo.lower()) if promo else c
        for corner in (s, t):
            for right in LOSES.get(corner, ""):
                self.castling = self.castling.replace(right, "")
        self.ep = (s + t) // 2 if kind == "P" and abs(s - t) == 16 else -1
        self.white = not self.white
        self.seen[self._key()] += 1

    def auto_drawn(self):
        if self.quiet >= 150 or self.seen[self._key()] >= 5:
            return True
        rest = [c for c in self.sq if c not in ".Kk"]
        return len(rest) == 0 or (len(rest) == 1 and rest[0] in "nbNB")

    def san(self, move, legal):
        s, t, promo = move
        kind = self.sq[s].upper()
        if kind == "K" and abs(s - t) == 2:
            return "O-O" if t > s else "O-O-O"
        takes = self.sq[t] != "." or (kind == "P" and s % 8 != t % 8)
        if kind == "P":
            text = sq_name(s)[0] if takes else ""
        else:
            text = kind
            rivals = [
                m[0] for m in legal if m[1] == t and m[0] != s and self.sq[m[0]] == self.sq[s]
            ]
            if rivals:
                if all(r % 8 != s % 8 for r in rivals):
                    text += sq_name(s)[0]
                elif all(r // 8 != s // 8 for r in rivals):
                    text += sq_name(s)[1]
                else:
                    text += sq_name(s)
        return text + ("x" if takes else "") + sq_name(t) + ("=" + promo if promo else "")


SAN_RE = re.compile(r"([KQRBN]?)([a-h]?)([1-8]?)x?([a-h][1-8])(?:=?([QRBN]))?$")


def find_san(board, legal, text):
    text = text.rstrip("+#!?").replace("0", "O")
    if text in ("O-O", "O-O-O"):
        step = 2 if text == "O-O" else -2
        for i, (s, t, _) in enumerate(legal):
            if board.sq[s] in "Kk" and t - s == step:
                return i
    m = SAN_RE.match(text)
    if m:
        kind, file, rank, dest, promo = m.groups()
        found = [
            i
            for i, (s, t, p) in enumerate(legal)
            if sq_name(t) == dest
            and board.sq[s].upper() == (kind or "P")
            and p == (promo or "")
            and (not file or sq_name(s)[0] == file)
            and (not rank or sq_name(s)[1] == rank)
        ]
        if len(found) == 1:
            return found[0]
    raise ValueError(f"'{text}' is not a legal move here")
