# Privacy Policy for MorphX

_Last updated: December 24, 2026_

MorphX is a free, open-source browser extension that gives x.com (and twitter.com) a whole new look with Watch (video grid), Read (clean threads), and Mosaic (photo wall).

## Summary

- **X Video Tube collects no personal data.**
- **It sends no analytics, telemetry, or usage data to the developer or to any external server.**
- **It runs 100% locally in your browser**, only on `x.com` and `twitter.com`.
- **It stores only your own preferences, saved video categories, and a few temporary view states**, as listed below. X Video Tube does not send them to the developer.

The optional desktop app is the same program in its own window. It also collects no personal data and includes no analytics, telemetry, or remote code.

## What is stored, and where

X Video Tube does not send any of the following to the developer. Saved categories may also be copied by Chrome Sync when they are stored in `chrome.storage.sync`, as described below. Everything else stays on your computer.

**Extension storage (`chrome.storage.local`):**
- Video Mode on/off
- Autoplay on/off
- Your Pinned Channels list
- An internal flag recording that the first-install default was applied
- Saved categories, when Chrome sync is unavailable or the library is too large for Chrome's sync item limit
- Mosaic collections and the images you pin into them: post id, link, creator name and @handle, caption, and image URL

**Extension storage (`chrome.storage.sync`):**
- Saved categories you create, and the videos you file into them: post id, link, creator name and @handle, caption, duration, and thumbnail URL

Chrome may copy `chrome.storage.sync` data to your other browsers that are signed in to the same Chrome profile. That sync is Chrome's, not a request X Video Tube makes. If sync is missing, the write is over Chrome's per-item limit, or the write fails, the same library stays in `chrome.storage.local` on this browser. **Export** downloads a JSON file you choose, and **Import** reads a file you choose. X Video Tube does not upload those files.

**X's site storage in your browser (`localStorage` on x.com):**
- Your own X @handle, detected from X's page (or typed in if it can't be detected), so the **My Channel** and **Share Channel** buttons work. This stays on your device.

**Desktop app profile (only if you use the desktop app):**
- Your X sign-in, kept in the app's local Chromium profile on this computer (`%APPDATA%\x-video-tube` on Windows, `~/Library/Application Support/x-video-tube` on macOS, `~/.config/x-video-tube` on Linux)
- Window size, position, and maximized state

That profile stays on your device. The desktop app does not send it anywhere. Video Mode, Autoplay, and Pinned Channels use the same `chrome.storage.local` entries as the extension. If the desktop shell has to inject the page script itself, those preferences are stored in a file in that profile folder instead.

**Temporary tab storage (`sessionStorage` on x.com):**
- The current playback queue (so Next / Previous can move through the videos you were browsing)
- Playback position/timestamp and related view state, so a video can resume where you left off (for example after opening Comments)
- Short-lived flags for returning to the grid or reopening Comments after moving to a post's page
- A lean list of comments X already loaded: post id, link, author name and @handle, a short text snippet, and likes or time when those were on the page. This list is not sent to the developer.

Session storage is cleared by the browser when the tab or browser session ends.

## What X Video Tube does not do

- It does not collect, sell, or share personal information, browsing history, or X account data.
- It does not use analytics, tracking pixels, advertising, or remote code.
- It does not read or store your X password or login credentials.
- It does not contact any server of its own. Videos play in X's own player, and X's normal requests to X are unchanged.

## Links

The optional **Leave a tip** link opens a Stripe payment page in a new tab only if you click it. Stripe's own privacy policy applies there. X Video Tube itself receives no payment information.

## Removing stored data

Uninstalling X Video Tube removes its extension storage, including saved categories stored on this browser. Export a JSON backup first if you want to keep those folders. Data Chrome has already synced may remain in your Chrome account until Chrome sync drops it. To clear the @handle it saved on X, clear site data for x.com in your browser settings. Uninstalling the desktop app, or deleting the profile folder above, removes the local sign-in and window settings.

## Changes

If this policy changes, the updated version will be posted at this address.

## Contact

Questions: open an issue at https://github.com/stevel4857/x-video-tube/issues
