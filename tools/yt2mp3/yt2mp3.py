#!/usr/bin/env python3
"""yt2mp3: save a YouTube link as an MP3 with the thumbnail as album art.

Usage:
  python yt2mp3.py                      # asks for links, one per line
  python yt2mp3.py URL [URL ...]        # one or more links (playlists work too)
  python yt2mp3.py -f links.txt         # a text file of links
Options: -o OUT_DIR  -q QUALITY(kbps, default 320)  --no-crop (keep 16:9 cover)

Needs: pip install -U yt-dlp, and ffmpeg on PATH.
For personal use with content you have the right to download.
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

try:
    import yt_dlp
except ImportError:
    sys.exit("yt-dlp missing. Run: pip install -U yt-dlp")



class AlbumPrep(yt_dlp.postprocessor.PostProcessor):
    """Fill artist from the channel and center-crop the cover to a square."""

    def __init__(self, crop: bool):
        super().__init__()
        self.crop = crop

    def run(self, info):
        if not info.get("artist"):
            name = info.get("uploader") or info.get("channel")
            if name:
                info["artist"] = name.removesuffix(" - Topic")
        if self.crop:
            for t in info.get("thumbnails") or []:
                path = t.get("filepath")
                if not path or not Path(path).exists():
                    continue
                tmp = str(Path(path).with_suffix(".sq.jpg"))
                subprocess.run(
                    ["ffmpeg", "-loglevel", "error", "-y", "-i", path,
                     "-vf", "crop='min(iw,ih)':'min(iw,ih)'", "-q:v", "2", tmp],
                    check=True)
                Path(tmp).replace(path)
                self.to_screen(f"Cropped cover to square: {Path(path).name}")
        return [], info


def build_options(out_dir: Path, quality: str) -> dict:
    return {
        "format": "bestaudio/best",
        "outtmpl": str(out_dir / "%(title)s.%(ext)s"),
        "windowsfilenames": True,
        "writethumbnail": True,
        "ignoreerrors": True,
        "postprocessors": [
            {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": quality},
            {"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"},
            {"key": "FFmpegMetadata", "add_metadata": True},
            {"key": "EmbedThumbnail"},
        ],
    }


def read_links(args) -> list[str]:
    links = list(args.urls)
    if args.file:
        links += Path(args.file).read_text(encoding="utf-8").split()
    if not links:
        print("Paste YouTube links, one per line. Empty line to start:")
        for line in sys.stdin:
            line = line.strip()
            if not line:
                break
            links.append(line)
    return [l for l in links if l and not l.startswith("#")]


def main() -> int:
    p = argparse.ArgumentParser(description="YouTube link -> MP3 with album art")
    p.add_argument("urls", nargs="*", help="YouTube video or playlist links")
    p.add_argument("-f", "--file", help="text file with one link per line")
    p.add_argument("-o", "--out", default="mp3", help="output folder (default: ./mp3)")
    p.add_argument("-q", "--quality", default="320", help="MP3 bitrate in kbps (default 320)")
    p.add_argument("--no-crop", action="store_true", help="keep the 16:9 thumbnail uncropped")
    args = p.parse_args()

    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg not found. Install it and make sure it is on PATH.")

    links = read_links(args)
    if not links:
        sys.exit("No links given.")

    out_dir = Path(args.out).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    opts = build_options(out_dir, args.quality)
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.add_post_processor(AlbumPrep(not args.no_crop), when="before_dl")
        code = ydl.download(links)
    print(f"\nDone. Files are in: {out_dir}")
    return code


if __name__ == "__main__":
    sys.exit(main())
