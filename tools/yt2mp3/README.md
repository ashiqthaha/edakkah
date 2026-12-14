# yt2mp3

Paste a YouTube link, get an MP3 with the video thumbnail as album art (cropped square), plus title and artist tags.

## Setup (once)
1. Install Python 3.10+ and ffmpeg (ffmpeg must be on PATH).
2. `pip install -U -r requirements.txt`

## Use
```sh
python yt2mp3.py                         # asks you to paste links
python yt2mp3.py "https://youtu.be/ID"   # one or more links, playlists work
python yt2mp3.py -f links.txt -o ~/Music # links from a file, custom folder
```
Options: `-q 192` for bitrate (default 320), `--no-crop` to keep the wide 16:9 cover.
Files go to `./mp3` by default. If YouTube downloads start failing, update yt-dlp: `pip install -U yt-dlp`.

For personal use with content you have the right to download.
