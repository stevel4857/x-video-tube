# Privacy Policy for X Video Tube

_Last updated: December 12, 2026_

X Video Tube is a browser extension that turns x.com (and twitter.com) into a YouTube-style, video-only viewer.

## Summary

- **X Video Tube collects no personal data.**
- **It sends no analytics, telemetry, or usage data to the developer or to any external server.**
- **It runs 100% locally in your browser**, only on `x.com` and `twitter.com`.
- **It stores only your own preferences and a few temporary view states on your own device**, as listed below.

The optional desktop app is the same program in its own window. It also collects no personal data and includes no analytics, telemetry, or remote code.

## What is stored, and where

All of the following stays on your computer. None of it is sent anywhere by X Video Tube.

**Extension storage (`chrome.storage.local`):**
- Video Mode on/off
- Autoplay on/off
- Your Pinned Channels list
- An internal flag recording that the first-install default was applied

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

Session storage is cleared by the browser when the tab or browser session ends.

## What X Video Tube does not do

- It does not collect, sell, or share personal information, browsing history, or X account data.
- It does not use analytics, tracking pixels, advertising, or remote code.
- It does not read or store your X password or login credentials.
- It does not contact any server of its own. Videos play in X's own player, and X's normal requests to X are unchanged.

## Links

The optional **Leave a tip** link opens a Stripe payment page in a new tab only if you click it. Stripe's own privacy policy applies there. X Video Tube itself receives no payment information.

## Removing stored data

Uninstalling X Video Tube removes its extension storage. To clear the @handle it saved on X, clear site data for x.com in your browser settings. Uninstalling the desktop app, or deleting the profile folder above, removes the local sign-in and window settings.

## Changes

If this policy changes, the updated version will be posted at this address.

## Contact

Questions: open an issue at https://github.com/stevel4857/x-video-tube/issues
