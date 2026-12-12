# Edakkah v0.4 — YouTube player + phone remote

The console opens on two jog wheels and a center mixer. The laptop sends sound to your amp; native YouTube players appear in the source strip below the console only after a track is loaded. The phone controls the laptop via the same website. This streams the videos normally; it does not download them, strip their audio, block ads, or send a monitor feed to the phone.

## Host on Cloudflare Workers (no Oracle required)

Use the **Workers** deployment, not a static Pages upload. Cloudflare hosts the page and a short-lived pairing room via a SQLite-backed Durable Object. The laptop still plays YouTube directly to the amp. A public site visit cannot control a room without a short-lived pairing code.

From the repository root with Node.js 22+:

```sh
npm test
npx wrangler login
npx wrangler deploy
```

Open the HTTPS address Wrangler prints on both devices. For dashboard deploys, connect only this repository to **Workers Builds**, root directory `/`, no build command, deploy command `npx wrangler deploy`. Use the free Workers plan and keep the default workers.dev address until you decide to add a domain. Cloudflare usage limits apply; long sessions use polling requests. This does not install anything on Oracle.

## Start on the Oracle VM

Use Node.js 22 or newer. No dependencies, account service or database to install. On your VM, clone this repository:\n\n```sh\ngit clone https://github.com/ashiqthaha/edakkah.git\ncd edakkah\n```\n\nThen start the app:

```sh
npm test
HOST=127.0.0.1 PORT=8787 npm start
```

Run this under an ordinary service account. For a first test, leave it running; for regular use, give it its own systemd unit. Add a dedicated HTTPS hostname in your existing reverse proxy; do not replace any existing app routes. Forward that hostname to the loopback process:

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

The snippet belongs inside the new host's existing TLS server block. It is not a complete Nginx or DNS setup. Test the configuration before reloading and keep port 8787 closed to the internet. The Node server intentionally binds to loopback by default. Public HTTPS access serves the page, but a private room code is required to control a specific laptop. Each invite pairs one phone; up to four phones can be connected to a laptop session. Simply opening the address does not grant control. Pairings are in memory and reset on server restart; the crate is saved in the laptop browser on that hostname.

## Party setup

1. **Laptop:** Open the HTTPS address in desktop Chrome, connect the amp, and keep the screen awake and the Edakkah tab visible. Set a four-digit recovery PIN and click **Pair a phone**.
2. **Phone:** Open the same address, tap **Join laptop session**, and enter the ten-character code shown on the laptop. You can also open the website with `?remote` after the final slash.
3. **YouTube app:** Tap **Share → Copy link**. Paste it into the same **Crate** field on either device. You can paste several links at once (up to 20 per submission). Check that they appear on both screens. Real video titles fill in a moment after adding (the server looks them up from YouTube); if a lookup fails, the title appears once the track is loaded on a deck. This uses copy/paste, not an iPhone Share-sheet extension.
4. **Start the set:** Load one track to each deck, from the crate under the console or by tapping **PICK** in the centre of a jog wheel to open a searchable track list (arrow keys and Enter work on the laptop). Use the deck’s Play button (or the native YouTube player in the source strip if the browser blocks it). Start with the fader at A so the crowd hears A only; start the cued B track close to the transition, then slide toward B. When B is up, pause A and cue the next track on A. Phone Play may be blocked by the browser; use the laptop's native Play button if the deck reports that.
5. **Soundcheck:** Test the actual tracks, both fader ends, both tracks playing, and Renoir's Premium behavior in the exact laptop browser. Not all videos allow embeds, not every signed-in browser applies Premium to embeds, and a queued link is not an offline or prebuffered file. A track loaded on a deck is pre-buffered: it starts muted, stops on its first frame, rewinds and unmutes, and the deck shows **Ready · press Play**. Play then starts almost instantly. If a video shows a pre-roll ad, the ad may still play when you press Play. If the phone disconnects, the audio stays on the laptop. Keep a long mix ready as a backup.

Pairing the first phone locks the laptop’s Edakkah crate and fader and makes that phone admin. Only the admin phone can open and see a new one-use invite, assign one playback controller, remove a phone, or send a private cue note/link. Other phones can queue songs without controlling playback. A fifth phone is refused until one disconnects or is removed. Use the recovery PIN on the laptop or the admin phone to unlock the mixer. The PIN is rate-limited. The app lock does not disable native YouTube controls or secure the laptop itself. To revoke all phone access, unlock the mixer and click **End pairing** on the laptop. Closing a tab, clearing browser storage, or restarting the browser can interrupt playback; keep the laptop tab visible.

The older local-file mixer is retained in `dist/` as a standalone v0.3 build, separate from YouTube mode. You do not need it for this setup.

At a natural track end, each deck starts the next track in crate order and wraps at the end. It skips the video already loaded on the other deck. The crossfader stays where you left it; explicit Pause does not advance.

## Venue mode: a registered laptop, remote controllers, and guests

Set two different server-only secrets: `EDAKKAH_LAPTOP_KEY` (random, at least 16 characters) and `EDAKKAH_REMOTE_CODE` (random, at least 8 characters). Provision both before routing public traffic to this build. Never put either in source, in a URL, or in a public message. For the VM, set `EDAKKAH_VENUE_STATE` to an absolute JSON path under an Edakkah-only directory with mode 0700; use a single Node instance. Without both secrets, the venue is not active. If either alone is set the app fails closed instead of enabling old pairing.

- On the amp-connected laptop, visit the venue HTTPS address with `?setup` once and enter the laptop setup key. The server remembers the registered browser profile using an HttpOnly cookie; it does not read or fingerprint hardware. Keep the registered browser open on the deck. To replace that registration, rotate the laptop setup key and enroll the new browser. Keep the key private.
- Visitors use the same address. They see deck state and crossfader positions, not a rebroadcast of the audio or video. They can suggest YouTube links without controlling playback or seeing the private crate. On the laptop or authorized remote, open **Requested** in the crate and choose **Add to main queue** or **Dismiss**. The request count is visible without switching tabs.
- Select **Request remote** and enter the shared remote passcode for controller privileges, up to four concurrent remote sessions. An incorrect code leaves the guest view as it was. Use **Lock laptop** on an authorized remote to disable the laptop’s Edakkah mixer, crate, and request handling without stopping playback. Use **Unlock laptop** to restore them. This is an Edakkah control lock, not an OS lock; native YouTube player controls remain available. Rotate that passcode and restart the service to revoke old remote browser sessions.
- When testing on uhschool-prod, run `bash ops/stage-venue.sh` from a fresh checkout. It uses loopback port 8788, retains the existing service on 8787 and prints no secrets. The staging process is not a reboot-persistent service. Inspect the existing ingress and confirm HTTPS, service supervision and the private state file before moving the public hostname.

### Appearance

Use **Skin → Studio** for the slate-and-amber workstation look, or **Classic** to return to the default. The choice is saved separately on each browser and never alters a live session or playback.

### Party requests

The registered laptop and the first valid phone remote keep the booth. To reconnect an expired phone session, open `/?remote` and use the server-configured remote code. The public page offers a guest form with one submission per page load, a required display name, and an optional dedication. DJs review requests in **Crate → Requested**. Approval queues the song on the laptop; only once the laptop confirms it in the crate can its dedication show up on the public disco board. Guests never receive pending requests.

### Voice and feedback pilot

Guests can attach a free voice dedication to a song request. Hold to record, release to stop, and listen back before sending. The browser and server enforce a five-second limit. The DJ can audition the clip in **Requested** on the paired phone (use earbuds if needed), then deliberately send the approved clip to the booth from **Voice shout-outs & guest feedback**. Start it between songs. If browser autoplay is blocked, press Play on the booth laptop. No recording is public or automatically played. Voice clips are short-lived and kept in memory; they do not survive a server restart.

**How was your night?** accepts a 1–5 rating and an optional comment, visible only to the two booth devices. Feedback is separate from requests and retains the latest 50 entries. The footer credits and links to Ashiq Thaha; there are no tracking redirects.
