# ChessBit

Hide text or an image inside legal chess games, then get it back.

![ChessBit](screenshot.png)

## Run it

You need Python 3.8 or newer. There is nothing to install.

```
git clone https://github.com/ARGHAJEET2007/chessbit.git
cd chessbit
python chessbit.py
```

On Mac and Linux, use `python3`. A window opens in Chrome or Edge, or a tab in your default browser. Close it to stop the program.

Options:

- `--folder PATH` uses another folder for this run.
- `--no-window` only prints the address.

### Open it with a double-click (Windows)

`chessbit.exe` starts the program without a terminal. Keep it in this folder, and make a shortcut to it for your desktop. It still needs Python. It is not stored in the repository, so build it with [Go](https://go.dev):

```
cd launcher
go build -ldflags "-s -w -H=windowsgui" -o ../chessbit.exe .
```

## Use it

- **Encode:** type text or choose an image, then watch the moves play. Save the board image, the moves or a zip, or copy the script.
- **Camera:** in **Image**, press **Use camera** to take a photo and encode it. The camera turns off as soon as you capture or close it. Your browser asks for permission the first time.
- **Image zips:** encoding an image asks for a name and puts all its games in one zip. **Small** converts the image to WebP first, so the zip is usually smaller than your image, but it is not an exact copy. **Exact** keeps every byte and is about 1.4 times the size.
- **Decode:** paste a script, or open a zip, a board image or a `.pgn` file.
- **Password:** optional. If you forget it, the data cannot be recovered.
- **History:** everything you convert is listed and can be loaded again.

Each script is a normal PGN game, so chess apps that read PGN can open it.

## Where your files go

The first time, ChessBit asks where to keep your files and remembers it. To be asked again, delete the `.chessbit` file in your home folder.

```
ChessBit
├── zips
│   ├── my rocket.zip
│   └── holiday.zip
└── data
```

`zips` holds only your zips. If you also save a board image, the moves or the original, they go in `boards`, `scripts` and `originals`. `data` holds the history, so leave it as it is.

**Download image** (or **Download text**) puts the original in your Downloads folder. Images can also be downloaded as JPG or PNG.

## How it works

1. The data becomes one very big number.
2. At each turn, the legal moves are listed in a fixed order.
3. The number is divided by how many legal moves there are. The remainder picks the move, and the rest carries on to the next turn.
4. Decoding replays the game and rebuilds the number from the moves.

Up to about 120 bytes fits in one game. Longer data is split over many games, with 58 bytes in each. Every game has a checksum, so a changed or missing game is reported.

In a zip, each move is stored as one small number: its place in the list of legal moves. That takes about a third of the space of written moves.

## Limits

- The limit is 3 MB. Images can need thousands of games.
- A board image keeps its data in a hidden part of the PNG. Screenshots and apps that recompress images remove it. The moves always work.
- Without a password, this is hiding and not encryption. Anyone with ChessBit can decode the games.

## Privacy

The program runs only on your computer and sends nothing out. Passwords use PBKDF2 (600,000 rounds) and AES-256-GCM in the browser. The password is never saved.

## Files

| File | Job |
| --- | --- |
| `chessbit.py` | Starts the window and answers its requests |
| `store.py` | Saves files and history |
| `codec.py` | Turns data into games and back |
| `board.py` | Chess rules |
| `web/` | The window |
| `launcher/` | Source of `chessbit.exe` |

## License

The code is under the [MIT License](LICENSE). The font is Chakra Petch, under the [SIL Open Font License](web/fonts/OFL.txt).

## Author

Made by **Arghajeet Das**, CSE student.
