# Edakkah v0.3

A browser DJ mixer, with two decks, a center crossfader and a track library.
Five original synthesized demo loops are generated and prepared when the app opens. No external services, account, build step or audio assets are required.

## Use it now
1. Extract this ZIP. Open `dist/index.html` in Chrome or Edge on your laptop.
2. Press **Play** on Deck A, then **Play** on Deck B. Move the crossfader.
3. Click **A** or **B** beside a track to park it on that deck. Loading a replacement stops the old track; it does not autoplay. Use **Cue** to stop and return to the beginning.
4. To mix songs you have as audio files, choose **Import audio**. Select five in one go if you want a prepared set. The ready count updates after decoding. Imported files are saved in browser storage when available. Reopen the same URL and browser profile to restore them. For dependable persistence, use the same localhost URL or HTTPS deployment rather than opening the HTML as a file. Private browsing, quota limits or clearing site data can stop persistence. For a quick Windows localhost setup, from the extracted folder run `py -m http.server 8000 --bind 127.0.0.1 --directory dist` and open http://127.0.0.1:8000/ (requires Python). Support depends on browser codecs; WAV and MP3 are good first choices. Import limits are 60 MB and 15 minutes per file. Headphones connected to the laptop play the master mix; there is no separate DJ headphone cue output yet.

Use **Add track links** to paste up to ten direct HTTPS media URLs, one per line. The file host must allow your browser to read the audio (CORS). Links are fetched sequentially, decoded into the same saved crate, and individually marked Ready or Failed. There is no server-side proxy. If a host will not allow link access, use the local file importer. An MP4 you are authorized to use, including an export from your own YouTube Studio channel, can be tried with local import if your browser can decode its audio track.

Demo tracks loop by default. Imported tracks do not. Tempo is playback-rate control and also changes pitch; automatic beat sync, voice commands, recording, and YouTube audio import are not included.

## Deploy the same build
Serve the contents of `dist/` as static files using the VM's existing, approved HTTPS hosting setup. The entry point is `index.html`, and asset paths are relative, so a dedicated hostname or a subdirectory ending in `/` both work. Use a new directory and an unused route; don't overwrite another service. No Node, Python runtime, database, or new service is needed on the VM. Verify all three files return HTTP 200 from the final URL, then repeat the two-deck smoke test in Chrome before relying on it live.

YouTube links are not deck audio inputs. The supported YouTube player does not provide isolated audio for processing; use files you have permission to mix instead.
