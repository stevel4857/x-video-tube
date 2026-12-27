# Save Video

Desktop-only MorphX plugin. It is **not** pre-installed and is **not** bundled into the Electron app or the browser extensions.

## Install

1. From the repo: `cd desktop && npm run package-plugins`
2. Open MorphX Desktop, open the **☰** menu, then **Plugins**.
3. Choose **Install Plugin…** and pick `plugins/save-video` or `desktop/dist-plugins/morphx-plugin-save-video-1.0.0.zip`.
4. Open a video in Watch Stage and click **Save Video**.

The first save goes to `Downloads/MorphX Videos`. The folder is remembered in the plugin settings.

MorphX looks up the current post and passes the best direct `.mp4` when X provides one, so Save Video works without extra tools. HLS streams, or posts with no direct MP4, need `yt-dlp` on your PATH or in `plugins/save-video/bin/`.
