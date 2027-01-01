# MorphX: Watch, Read & Mosaic Views for X

![MorphX Watch video grid](screenshots/x-video-tube-grid.jpg)

Current version: **1.8.21**

New in 1.8.21:

- Returning from Bookmarks to Home or For You restores the saved Watch list and scroll position without reloading the feed.
- Bundle discovery no longer requests doubled X asset paths, and it stops after a few failed fetches.

New in 1.8.20:

- Home Watch can load the next timeline page, Bookmarks and Library can load the full bookmark list, and the Bookmarks chip opens that same list.

New in 1.8.18:

- Like, bookmark, repost, and reply use the write operations X's rebuilt web app publishes now, including the renamed bookmark and undo operations.
- Watch cards keep the full post text. Click or tap the caption to read it over the video, and click again or tap outside to close it.
- Open on X stays in the desktop app in a session window with a close control. The extension opens a popup window. Android already uses an in-app dialog with Close.

New in 1.8.17:

- Watch Stage shows the video picture again on X's rebuilt web app. Audio already played, and fullscreen already showed the picture; the expanded view now does too. X's isolate stacking kept the player under the Watch Stage backdrop, and a leftover cover is cleared once frames render.
- Watch Stage keeps its controls on screen at phone, tablet, and laptop sizes. The phone toolbar uses two rows, and the bottom action buttons wrap so Save, Bookmark on X, and Copy link stay visible on posts with longer text.

New in 1.8.16:

- Watch video length filters: All / Short <2m / Long 5m+ / Full 20m+.
- Read mode: Like, Repost, and Reply buttons on posts.
- Watch Stage remembers sound on or muted, and the volume, across Autoplay, Next, and Prev.
- Opening For You or Following now clears Search and resets its filters.
- The Bookmarks section has its own Hide / Show control, and MorphX remembers that choice.
- MorphX Desktop only: optional local plugins, including separately installed Save Video and Save to PDF plugins.

Give x.com a whole new look with Watch (video grid), Read (clean threads), and Mosaic (photo wall). Free, open source.

MorphX is a free Manifest V3 browser extension for **Chrome**, **Edge**, and **Firefox**. Switch between focused modes in one click, or toggle back to regular x.com anytime. The website is [usemorphx.com](https://usemorphx.com).

No build step, no API keys, no tracking, no cost. Plain JavaScript and CSS.

The same files also run as a desktop app and as an Android app. See [Desktop App](#desktop-app) and [Android App](#android-app).

## Downloads

Chrome, Edge, and Firefox use the extension. Desktop and Android are separate releases, built from the same `main` branch as extension 1.8.13. The menu shows the version. Library is in the menu and gathers saved videos, saved posts, Mosaic pins, local folders, and X Bookmark folders on this device.

- **Chrome and Edge**: extension version **1.8.13**. Unzip `x-video-tube-chrome-edge-1.8.13.zip` from the [v1.8.13 desktop release](https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.13-desktop) and load the folder that contains `manifest.json` with **Load unpacked**. Steps are in [Install](#install-load-unpacked).
- **Firefox**: `x-video-tube-firefox-1.8.13.xpi` on that same desktop release. It is the Firefox package of 1.8.13.
- **Windows installer**: [X-Video-Tube-Setup-1.8.13.exe](https://github.com/stevel4857/x-video-tube/releases/download/v1.8.13-desktop/X-Video-Tube-Setup-1.8.13.exe) on the [v1.8.13 desktop release](https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.13-desktop).
- **Windows portable**: [X-Video-Tube-1.8.13-portable.exe](https://github.com/stevel4857/x-video-tube/releases/download/v1.8.13-desktop/X-Video-Tube-1.8.13-portable.exe) on that same release.
- **macOS**: [X-Video-Tube-1.8.13.dmg](https://github.com/stevel4857/x-video-tube/releases/download/v1.8.13-desktop/X-Video-Tube-1.8.13.dmg) (universal, Apple silicon and Intel) on that same release. The build is unsigned. If macOS blocks it, right-click the app and choose Open. If it is still blocked, open System Settings, Privacy and Security, and choose Open Anyway.
- **Linux**: [X-Video-Tube-1.8.13.AppImage](https://github.com/stevel4857/x-video-tube/releases/download/v1.8.13-desktop/X-Video-Tube-1.8.13.AppImage) on that same release.
- **Android**: [X-Video-Tube-1.8.13.apk](https://github.com/stevel4857/x-video-tube/releases/download/v1.8.13-android/X-Video-Tube-1.8.13.apk) on the [v1.8.13 Android release](https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.13-android).

The project website is [usemorphx.com](https://usemorphx.com) (MorphX).

## Desktop App

X Video Tube can run as a native window for Windows, Linux, and macOS. It loads the extension files in this repository (`content.js`, `content.css`, `manifest.json`, and `icons/`). A release build copies those files in, so the desktop app and the extension stay on the same version. Running from source reads them directly from the repo. Sign-in stays in a local Chromium profile. There is no analytics, telemetry, or remote code.

### Download

Installers for 1.8.13 are on the [v1.8.13 desktop release](https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.13-desktop):

- Windows: `X-Video-Tube-Setup-1.8.13.exe` and `X-Video-Tube-1.8.13-portable.exe`
- Linux: `X-Video-Tube-1.8.13.AppImage`
- macOS: `X-Video-Tube-1.8.13.dmg` (universal)

These builds are unsigned. On Windows, SmartScreen may say Windows protected your PC. Choose **More info -> Run anyway**. On macOS, if the app is blocked, right-click it and choose Open. If it is still blocked, open System Settings, Privacy and Security, and choose Open Anyway.

### Run locally

```bash
cd desktop && npm install && npm start
```

The window opens [x.com/home](https://x.com/home). The video grid stays off until you are signed in, so the login screen stays visible. Passkey prompts are not sent to Windows Security; sign in with a username and password, or with an email code. `Alt+V` toggles Video Mode. The menu also has Reload (`Ctrl/Cmd+R`), Back, Forward, Fullscreen (`F11`), Home, Help, and the tip jar. Links outside X (the tip jar, GitHub, and similar) open in your system browser. Google and Apple sign-in stay in the app.

After install, the app looks for a newer desktop release on GitHub when the window opens. **Check for Updates…** in the Help menu (the X Video Tube menu on Mac) does the same thing. The request is only GitHub's public releases list and sends no account data. **Download & Open** saves the installer to your Downloads folder and opens it. See [desktop/README.md](desktop/README.md).

## Android App

X Video Tube can run as a phone app. A small WebView loads [x.com](https://x.com) and injects the same `content.js` and `content.css` as the extension. The Gradle build copies those files in, so there is no second copy to keep in sync. Sign-in stays in the app. There is no analytics, telemetry, or remote code.

Releases built from `v*` tags include `X-Video-Tube-<version>.apk` on [GitHub Releases](https://github.com/stevel4857/x-video-tube/releases/latest). The app checks that list for a newer APK when it opens, and a small update icon on the bottom bar checks again. The request sends no account data. Install steps and how to build it are in [android/README.md](android/README.md).

## Features

- **Pinned Channels (v1.5.0):** A **Channels:** bar under the topic chips lists your pinned creators. Click one to open that creator's video channel, or hover and click × to unpin. **+ Pin @handle** pins any account. When you're viewing a creator's channel, a **Pin @handle / Pinned ✓** button appears there, and Watch Stage has a **Pin / Pinned ✓** button next to the creator's name. Pinned channels are saved in your browser.
- **Next / Previous + Autoplay (v1.5.0):** Watch Stage has **‹ Prev** and **Next ›** buttons that move through the videos from the grid you were browsing, plus an **Autoplay: ON / OFF** switch (on by default, remembered). **Shift+N** plays the next video and **Shift+P** the previous one. With Autoplay on, an **Up Next** card appears when a video ends and plays the next one after 3 seconds, with **Play Now** and **Cancel** buttons.
- **Home logo:** The top-left mark is the X Video Tube logo. Click it to return to the Home video grid. That leaves Watch Stage, clears the search box, and clears a saved-category filter. On a search, a profile, or a post page it opens Home.
- **Like:** Watch Stage's bottom bar has a **Like** button. It presses X's own like control on that post. The heart stays red while the post is liked, including after you switch videos.
- **Copy link:** Watch Stage's bottom bar has a **Copy link** button. It copies the current video's X post URL. The label briefly changes to **Copied**.
- **Saved categories:** Create folders with **+ Category**, save a video into one or more of them from its card or from Watch Stage, and click a folder to filter the grid. **Export** and **Import** keep a JSON backup. The library is stored in `chrome.storage.sync` when it fits, and in `chrome.storage.local` otherwise.
- **Library folders:** Open **Library** to see **Local Folders** next to **X Bookmarks**. Local folders filter the saved items in Library. **All Bookmarks** and each named X bookmark folder open that folder's existing Bookmarks feed. Accounts without X bookmark folders still see local Library folders, with no extra error block. Folder buttons stay in place while the folder list is unchanged, so a click lands on the first try.
- **Bookmark on X:** **Bookmark on X** on a card and in Watch Stage presses X's own bookmark control, so X Premium bookmark folders stay in X's bookmark flow.
- **? Help button (v1.4.3):** A **? Help** button in the top bar opens a help window with clickable search examples (each one runs that video search) and a list of shortcuts and tips.
- **Tip heart:** A red heart in the top bar opens the same tip page as **Leave a tip** in the **☰** menu. Hover or focus shows **Leave a tip**. The menu item stays in place.
- **Stats comments:** Creator Studio's Analytics tab lists comments X already loaded, with the author, a short snippet, likes or time when those are on the page, and an **Open on X** link. The list stays in this tab's session storage and keeps only those lean fields.
- **Like and reply from Comments (v1.4.2):** Each comment has a working heart button that likes or unlikes it on X, and a reply button that starts a reply to that person. A reply box at the top of the Comments panel posts your reply through X's own reply box, without leaving Watch Stage.
- **Comments keep your place (v1.4.1):** If opening Comments has to open the post's own page, the video now resumes at the same spot instead of replaying from the start.
- **Slide-out Comments panel (v1.4.0):** In Watch Stage, click **Comments** in the top bar to slide out a semi-transparent frosted panel from the right. That top-bar button is the only Comments control in Watch Stage. It floats over the video, so the video stays full size and never shrinks or jumps. It lists the post's replies with avatar, name, @handle (click to open that person's video channel), time, text, and reply/like counts. **Load more** scrolls X's replies to fetch more, **Reply on X** opens the post so you can reply, and `Esc` closes the panel first (press `Esc` again to leave Watch Stage). If you're watching from a feed, Comments opens the post's own page in Watch Stage, because that's where X loads the replies.

- **Share Channel link (v1.3.2):** Click **Share Channel** to copy a direct link to your own video channel (or whichever creator's channel you're browsing) to send to anyone.
- **My Channel button (v1.3.1):** One-click **My Channel** button in the top bar automatically detects your logged-in X handle and shows all of your own posted videos.
- **Clickable creator channels (v1.3):** Click any creator's name or avatar on a video card (or in the Watch bar) to open a video-only channel showing all their X videos.

- **Time and Location search filters** – click or focus the Search box to open Time (`Any`, `Live now`, `1h`, `24h`, `7d`) and Location filters. **Live now** searches X broadcasts with `url:x.com/i/broadcasts` and can combine with a keyword, Time, and Location. **Near me** uses X's `near:me` search. A city or state is searched as a clean place term (`Denver` or `"Los Angeles"`). Active filters show as a compact chip inside the Search box. Watch, Read, and Mosaic searches add X `since_time`, switch to Latest when those filters are on, and still hide older collected posts client-side. Watch also collects live broadcast cards and marks them with a `LIVE` badge.
- **Watch, Read, and Mosaic** – a switch in the top bar moves between **Watch** (the video grid), **Read** (a centered article list of posts, threads, and long-form notes), and **Mosaic** (a masonry wall of photo posts already loaded by X). Photos and video stay tucked behind a Show pill in Read until you tap it. Click a Read post or **View replies** to open it with comments in the app, then **Back to Read** to return to the list. Read shows the full text of long posts, including line breaks, and keeps links on one line. In Mosaic, click an image to read that post in the app, use the magnifying glass to view it full size, or **Pin to Mosaic** to save it in a local collection. **Back to Mosaic** returns to the same Live or Pinned wall. Live and Pinned switch between the feed wall and those collections. The choice lasts for the session and starts on Watch. **Back to Normal X** still leaves the overlay.
- **Video Mode toggle** – one click (floating "Video Tube" button, the grid's "Back to Normal X" button, or the toolbar popup) switches between the video grid and normal X. Your choice is saved in `chrome.storage.local`. Video Mode is on by default.
- **Keyboard shortcut** – `Alt+V` toggles Video Mode on X. `Esc` leaves Theater view.
- **Watch video grid overlay** – a dark, responsive 3–4 column grid of video cards showing the thumbnail, duration badge, creator avatar, name, @handle, caption and timestamp.
- **Watch length filter** – in Watch, filter the grid with **All**, **Short <2m**, **Long 5m+**, or **Full 20m+**. **All** is the default on a fresh load and still shows videos whose duration is unknown. If a length matches nothing loaded yet, **Show all** and **Load more videos** stay one click away.
- **Doesn't break X's virtualized timeline** – X's own timeline keeps rendering and loading underneath the overlay. The extension only reads post details; it never moves, clones or re-parents X's React-managed DOM nodes and never hides timeline cells.
- **Video-only filtering** – collects posts containing X's video player (`videoPlayer`, `videoComponent`, `<video>`, or a video preview interstitial) and skips promoted/ad posts.
- **Theater view** – clicking a card plays that post with X's **own native player** (v1.2 makes this a full-window watch stage, see below). X's left and right sidebars are hidden, the column width cap is lifted, and the video starts playing automatically when the browser allows it. A **⛶ Fullscreen** button in the Theater bar plays it fullscreen. If X has already recycled the post out of the page, the extension opens the post's permalink in Theater view instead. No embedded iframes, so playback works exactly as on X.
- Works on Home, Following, Lists, Bookmarks, Profiles and Search on `x.com` and `twitter.com`. The grid stays hidden on Messages, Settings and login pages.
- **Toolbar popup** – the same Video Mode switch and a quick "Search X videos" box with Latest or Top results.

### New in v1.2

- **Full-window Watch stage** – clicking a video card opens a dark watch stage that covers all of X. X's own player is placed fixed between a top bar (← Back to Video Grid, creator badge, ⛶ Fullscreen, Open on X) and a bottom info bar showing the caption, creator avatar, name, @handle and time. The extension neutralizes the transforms and clipping that X's virtualized timeline puts on the post's wrappers, so the player can fill the window. No X nodes are moved or re-parented, and everything is restored when you go back to the grid.
- **Sound on automatically** – the click on the card unmutes the video (including X's own Unmute button, so X's player state matches) and starts playback with sound, then re-checks at 250 ms and 700 ms in case X re-mutes it. Watch Stage remembers mute and volume from one video to the next, including Autoplay and Fullscreen. If the browser blocks sound, for example when a recycled video opens on its own post page, the video starts muted and a **🔊 Click for Sound** button appears over the player. The preferred sound-on state is kept, and sound returns on the next click or key press.

### New in v1.1

- **Auto-fill on load** – when Video Mode opens (on page load or after switching feeds), if fewer than 16 videos have been collected, the extension gently scrolls X's feed underneath (about 2,200 px every 750 ms, at most 12 steps, stopping after 3 steps with no new videos) until the grid has 16 videos. A small status pill shows progress, e.g. `Loading videos... (9/16)`, with a **Stop** button. Auto-fill also stops when you click a video or turn Video Mode off.
- **Smarter Load More** – **Load More Videos** (or reaching the bottom of the grid) keeps scrolling gently until it finds at least 8 new videos (at most 10 steps, stopping after 3 empty steps), showing `Loading more... (+3)` and a **Stop** option.
- **Topic chips** – a scrollable chip row with one-click video-only feeds: Trending, AI & Tech, Film & VFX, Music, Space & Science, Funny, and Documentary. The chip for the feed you're on is highlighted.
- **Featured row** – once at least 2 videos are collected, a large 2-column row at the top shows **MOST POPULAR** (most views, or likes if views aren't shown) and **MOST RECENT** (newest post time). Those two aren't repeated in the grid below.
- **Bigger Theater player** – see "Full-window Theater view" above, plus the Fullscreen button and auto-play.

## Install (load unpacked)

1. Download or clone this repository. If you downloaded a ZIP, unzip it first.
2. Open the extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
3. Turn on **Developer mode** (top-right in Chrome, left menu in Edge).
4. Click **Load unpacked** and select the `x-video-tube` folder (the one containing `manifest.json`).
5. Open <https://x.com> and refresh the page.

## Usage

| Action | How |
| --- | --- |
| Toggle Video Mode | `Alt+V`, the floating "Video Tube" button, **Normal X**, or the popup switch |
| Watch a video | Click its card to open Theater view |
| Back to the grid | **← Back** or `Esc` |
| Home | Click the X Video Tube logo in the top-left |
| Like the video | "Like" in the Watch Stage bottom bar |
| Save into a category | "Save" on a card or in Watch Stage, then check a category |
| Bookmark on X | "Bookmark on X" on a card or in Watch Stage |
| Find more videos | **☰** menu → Load More Videos, or scroll to the bottom of the grid |
| Stop auto-loading | **Stop** on the loading status under the header |
| Browse a topic | Topic chips under the header |
| Saved categories | **Saved** in the header |
| Leave a tip | Red heart in the top bar, or **☰** menu → Leave a tip |
| Help, export, import | **☰** menu |
| Fullscreen video | **☰** menu → Fullscreen, while a video is open |
| Search X videos | Search box in the grid's top bar or in the popup |
| Menus | **Menus** slides search, filters, and navigation down. **Hide** slides them up. Menus start hidden on phone, tablet, and desktop |

If `Alt+V` is already taken by another extension, change it at `chrome://extensions/shortcuts` (Edge: `edge://extensions/shortcuts`).

## Files

```
x-video-tube/
├── manifest.json     Manifest V3 definition
├── background.js     Default setting on install, Alt+V command relay
├── content.js        Grid overlay, video collection, Theater view, Load More
├── content.css       Styles for the overlay, cards and Theater view
├── popup.html/.css/.js  Toolbar popup
├── icons/            16, 48 and 128 px icons
├── desktop/          Electron shell (loads the files above)
├── android/          Android WebView shell (copies content.js and content.css at build time)
├── README.md
└── README.txt        Plain-language install guide
```

## Permissions

- `storage` – remembers whether Video Mode is on or off.
- Content scripts run only on `https://x.com/*` and `https://twitter.com/*`.

## Notes

- The grid shows videos X has loaded in the current feed. Auto-fill and "Load More Videos" collect more.
- Browsers may block playback with sound after a page navigation. In that case the watch stage shows a "🔊 Click for Sound" button.
- X changes its page structure from time to time; if video detection stops working, the selectors in `content.js` may need updating.

## License

[MIT](LICENSE) © 2026 Steve Luiting

## Support

If you enjoy X Video Tube, you can [leave a tip](https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01) to support its development. Thank you!
