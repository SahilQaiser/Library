# Book maker (local)

Screenshots or text in, a typeset classic-novel PDF out. Runs on this computer only: no AI, no API key, nothing uploaded.

## One-time setup
```
cd tools/book-maker
npm install
```
The first run downloads the English language data once (into `.cache/`). Needs Node 24 and Chrome or Edge (set `CHROME_PATH` if yours is somewhere unusual).

## Use
1. Put the screenshots in a folder, named so they sort in reading order (`1.png`, `2.png`, … or `ch12-01.png`). `.txt`/`.md` files in the folder are added too.
2. Optional: a `book.json` in the folder, so you don't type these every time:
   ```json
   { "title": "Two Can Play", "author": "Rosa Kane", "subtitle": "A Novel", "size": "Trade" }
   ```
3. Read the text:
   ```
   node tools/book-maker/cli.mjs ocr "path/to/folder"
   ```
   This writes `book.txt` in that folder and lists any lines it was unsure about. **Open `book.txt` and fix anything.** It is plain text: a chapter title on its own line (`Chapter 12`), `---` for a scene break, `*word*` for italics.
4. Make the PDF:
   ```
   node tools/book-maker/cli.mjs build "path/to/folder/book.txt"
   ```
   The PDF is written next to the text, named after the title. Add `--size A5` (Trade, A5, A4, Letter), `--title`, `--author`, `--out file.pdf` as needed.

To add a new chapter later, put its screenshots in the folder and run `ocr` again, or append the new text to `book.txt` by hand.

## How it reads a screenshot
- Keeps only dark ink, so light-grey UI such as the comment-count bubbles disappears. Dark-mode screenshots are flipped first. If text goes missing, try `--threshold 140`.
- Tall screenshots are cut on blank rows between paragraphs, never through a line.
- Paragraphs come from the gaps between lines; a thin mark on its own line becomes a `---` scene break.
- Known Tesseract slips are fixed (a lone `T` before a lowercase word becomes `I`). Anything else it was unsure about is listed after the run.

Not included yet: PDF input, languages other than English, italics detection, overlapping (scrolled) screenshots that repeat lines.
