# Mini Library

Remember all the books you read or listened to with your own mini library.
Snap a picture of each book you finish. After twelve, print the covers, glue
them onto 3D printed mini books, and shelve them in your own mini library.

## What's here

| File | What it is |
| --- | --- |
| `index.html` | The whole site: landing page, shelf, book editor, print sheet |
| `app.js` | Cover straightening, spine maker, library storage, printing |
| `style.css` | Styles |
| `files/mini-book-blank.stl` | 3D printable book blank (10.8 × 27.7 × 42.8 mm) |
| `files/mini-book-blank.scad` | The same blank as editable OpenSCAD |
| `files/mini-library-bookcase.stl` | Arched bookcase for 12 books plus one in the nook (76.8 × 166.6 × 32.6 mm) |
| `files/mini-library-bookcase.scad` | The bookcase as editable OpenSCAD (change `shelves` or `per_shelf`) |
| `tools/bookcase.py` | Generates the bookcase STL with plain Python: `python3 tools/bookcase.py files/mini-library-bookcase.stl` |

It's a static site with no server, build step or database. Photos and books are
stored in the visitor's own browser (IndexedDB) and never uploaded. Visitors can
save a backup file to move their library to another device.

## Cover size

Each printed cover is 67 × 43 mm: back 28 mm, spine 11 mm, front 28 mm, at 600 dpi.
Twelve covers fit on one sheet of Letter or A4 paper, printed at 100% scale.

## Run it locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Put it online with GitHub Pages

1. Create a new public repository on GitHub, for example `mini-library`.
2. Upload the contents of this folder to it (or `git push` it).
3. In the repository, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
5. After a minute the site is live. This one uses the custom domain in `CNAME`:
   https://library.treebark.dev (DNS: a CNAME record for `library` pointing to `chancebarker.github.io`).

Netlify and Cloudflare Pages also work: drag this folder onto their "deploy" page.

## Credits

The cover size matches the *Mini Books – The Tiny Library* collection on MakerWorld,
which started this project. The book blank and arched bookcase here are original designs. Cover art belongs to its
publishers and artists; the site is for printing covers for your own shelf.
