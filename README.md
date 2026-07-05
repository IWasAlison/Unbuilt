# UNBUILT — Virtual Walkthrough

A 360° panoramic viewer for real estate walkthroughs — drag or swipe to look
around, switch between rooms, all running as a static web app with no
backend and no build step.

Panoramas are picked up automatically from the `/images` folder — you
never edit a config file to add or rename a room. The floor and room name
shown in the app come straight from the image's filename.

## Running it

Browsers block panorama images (and folder listings) from loading over
`file://`, so serve the folder over a local or real web server:

```bash
# from inside this folder
python3 -m http.server 8080
```

Then open **http://localhost:8080**.

## Adding your own panoramas

1. Export or shoot your panorama as an **equirectangular JPG or PNG at a
   2:1 aspect ratio** — e.g. `2000×1000`, `4000×2000`, or `6000×3000` px.
   (This is the standard format from 360° cameras like Insta360 or Ricoh
   Theta, or from panorama-stitching software.)
2. Name the file **`Floor-Room Name.jpg`**, for example:

   ```
   Ground Floor-Living Room.jpg
   Ground Floor-Kitchen.jpg
   Upper Floor-Master Bedroom.jpg
   Upper Floor-Bathroom.jpg
   ```

3. Drop it into the **`images/`** folder.
4. Refresh the page — the room appears automatically, grouped under its
   floor in the switcher bar at the bottom. Nothing else to configure.

**Naming rules:**
- Everything before the **first hyphen** becomes the floor group; everything
  after becomes the room label. Spaces are fine on either side.
- No hyphen in the filename? The image is grouped under a generic "Rooms"
  floor, e.g. `Backyard.jpg` → room "Backyard".
- Floors are sorted alphabetically by default. To control the order
  explicitly, prefix the floor with a number: `1_Ground Floor-Entrance.jpg`,
  `2_Upper Floor-Bathroom.jpg` — the number sets the order but isn't shown.
- Underscores in either part are shown as spaces.

The three images already in `images/` are placeholders generated for this
demo — replace them with real photography whenever you're ready, following
the naming convention above.

## How image discovery works

The app tries two things, in order, so it works with almost any hosting
setup without you touching code:

1. **Live directory listing.** It asks the server for `/images/` directly.
   Servers that auto-generate a folder listing when there's no `index.html`
   inside it — Python's `http.server`, Apache/Nginx with `autoindex on`,
   most VPS setups — hand back the current file list immediately. Drop a
   new JPG in, refresh, done.
2. **`images/manifest.json` fallback.** Static hosts that don't expose
   folder listings (Netlify, Vercel, GitHub Pages, S3, Cloudflare Pages)
   need this file kept in sync instead. Regenerate it any time you
   add/remove/rename images:

   ```bash
   python3 scripts/generate-manifest.py
   ```

   Commit the updated `images/manifest.json` along with your images when
   you deploy. If you're only ever running this locally with
   `python3 -m http.server`, you can ignore this step entirely — the live
   directory listing already handles it.

If neither method finds any images, the app shows an on-screen message
telling the visitor (or you, while testing) what to do.

## Controls

| Input                 | Action                        |
|------------------------|-------------------------------|
| Click + drag / swipe   | Look around                   |
| Scroll wheel           | Zoom                          |
| Pinch (touch)          | Zoom                          |
| `+` / `–` on-screen     | Zoom                          |
| Room thumbnails        | Switch panorama                |
| Grid icon (top bar)    | Toggle blueprint grid overlay |
| Expand icon (top bar)  | Fullscreen                    |

## Project structure

```
index.html                    Page shell and UI markup
css/style.css                  Visual design (Unbuilt brand system)
js/app.js                      Viewer engine: discovery, Three.js panorama, controls
images/                        Panorama JPGs live here — just drop files in
images/manifest.json           Fallback file list for hosts without directory listing
scripts/generate-manifest.py   Regenerates manifest.json from what's in /images
```

## Notes for deployment

- Rendering uses [Three.js](https://threejs.org/) loaded from a CDN — no
  install step needed.
- Large panoramas (6K+) look sharper but take longer to load on slow
  connections; 4000×2000 is a good balance of quality and load time for
  most listings.
- Compress JPGs to ~80–90% quality before uploading — panoramas rarely
  need full 100% quality to look sharp in the viewer.
- Deploying to a static host without directory listing? Don't forget to
  run `scripts/generate-manifest.py` after your last image change, and
  make sure `images/manifest.json` is included in what you upload.
