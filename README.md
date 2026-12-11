# X Video Tube

A small, free Manifest V3 browser extension for **Chrome** and **Edge** that turns [x.com](https://x.com) into a YouTube-style, **video-only** viewer with a one-click toggle.

No build step, no API keys, no tracking, no cost. Plain JavaScript and CSS.

## Features

- **Video Mode toggle** – one click (floating "Video Tube" button, the grid's "Back to Normal X" button, or the toolbar popup) switches between the video grid and normal X. Your choice is saved in `chrome.storage.local`. Video Mode is on by default.
- **Keyboard shortcut** – `Alt+V` toggles Video Mode on X. `Esc` leaves Theater view.
- **YouTube-style grid overlay** – a dark, responsive 3–4 column grid of video cards showing the thumbnail, duration badge, creator avatar, name, @handle, caption and timestamp.
- **Doesn't break X's virtualized timeline** – X's own timeline keeps rendering and loading underneath the overlay. The extension only reads post details; it never moves, clones or re-parents X's React-managed DOM nodes and never hides timeline cells.
- **Video-only filtering** – collects posts containing X's video player (`videoPlayer`, `videoComponent`, `<video>`, or a video preview interstitial) and skips promoted/ad posts.
- **Theater view** – clicking a card shows that post with X's **own native player**, large and centered, with sidebars hidden and other posts dimmed. If X has already recycled the post out of the page, the extension opens the post's permalink in Theater view instead. Playback therefore works exactly as on X, with no embedded iframes.
- **Load More Videos** – scrolls X's underlying feed about 2,500 px in a few steps to collect more videos, then stops automatically. Reaching the bottom of the grid does the same.
- **Feed shortcuts** – Following, For You, Explore Videos and Bookmarks pills, plus a search box that searches X for videos only (`filter:native_video`).
- **Toolbar popup** – the same Video Mode switch and a quick "Search X videos" box with Latest or Top results.
- Works on Home, Following, Lists, Bookmarks, Profiles and Search on `x.com` and `twitter.com`. The grid stays hidden on Messages, Settings and login pages.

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
| Toggle Video Mode | `Alt+V`, the floating "Video Tube" button, "Back to Normal X", or the popup switch |
| Watch a video | Click its card to open Theater view |
| Back to the grid | "← Back to Video Grid" or `Esc` |
| Find more videos | "Load More Videos", or scroll to the bottom of the grid |
| Search X videos | Search box in the grid's top bar or in the popup |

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
├── README.md
└── README.txt        Plain-language install guide
```

## Permissions

- `storage` – remembers whether Video Mode is on or off.
- Content scripts run only on `https://x.com/*` and `https://twitter.com/*`.

## Notes

- The grid shows videos X has loaded in the current feed. Use "Load More Videos" to collect more.
- X changes its page structure from time to time; if video detection stops working, the selectors in `content.js` may need updating.

## License

[MIT](LICENSE) © 2026 Steve Luiting
