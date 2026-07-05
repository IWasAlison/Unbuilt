#!/usr/bin/env python3
"""
UNBUILT — manifest generator
-----------------------------------------------------------
Scans /images and writes /images/manifest.json, a plain list
of image filenames. The viewer reads this file automatically
whenever it cannot get a live directory listing from the web
server (e.g. on Netlify, Vercel, GitHub Pages, S3).

If you're serving the app with a server that DOES provide
directory listings (Python's `http.server`, Apache/Nginx with
autoindex on, etc.), the viewer picks up new images immediately
without needing this script at all.

Run this after adding/removing/renaming files in /images if
you're deploying to a static host without directory listing:

    python3 scripts/generate-manifest.py

Naming convention (read by the app, not this script):
    "Floor-Room Name.jpg"   e.g. "Upper Floor-Master Bedroom.jpg"
Files with no "-" get grouped under a generic "Rooms" floor.
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMAGES_DIR = os.path.join(ROOT, "images")
MANIFEST_PATH = os.path.join(IMAGES_DIR, "manifest.json")
VALID_EXT = re.compile(r"\.(jpe?g|png)$", re.IGNORECASE)


def main():
    if not os.path.isdir(IMAGES_DIR):
        raise SystemExit(f"No images/ folder found at {IMAGES_DIR}")

    files = sorted(
        f for f in os.listdir(IMAGES_DIR)
        if VALID_EXT.search(f)
    )

    with open(MANIFEST_PATH, "w") as fh:
        json.dump(files, fh, indent=2)
        fh.write("\n")

    print(f"Wrote {MANIFEST_PATH} with {len(files)} image(s):")
    for f in files:
        print(" -", f)


if __name__ == "__main__":
    main()
