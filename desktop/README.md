# X Video Tube for desktop

A native window for Windows, Linux, and macOS. It loads the extension files at the repository root (`content.js`, `content.css`, `manifest.json`, and `icons/`). Sign-in stays in a local profile. There is no analytics or telemetry.

The video grid stays off until X has a signed-in session (`auth_token`, or `twid` with your user id). The logged-out page and the login, signup, and account-access screens stay visible, including when sign-in moves from the login flow to Home without a full reload. Passkey prompts are not forwarded to Windows Security. Sign in with a username and password, or with an email code.

## Updates

The app checks [GitHub Releases](https://github.com/stevel4857/x-video-tube/releases) for a newer desktop build shortly after the window opens, and when you choose **Check for Updates…** in the Help menu (on Mac, the X Video Tube menu). The check reads `https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15` and keeps the installer for this system: the Windows setup exe, the Windows portable exe, the macOS disk image, or the Linux AppImage. Android releases are ignored. The request sends no account data. If the network fails, the window stays quiet.

When a newer build exists, **Download & Open** saves it to your Downloads folder and opens it. Windows portable builds and Linux AppImages are shown in the folder so you can run them yourself. These builds are unsigned.

## Run locally

```bash
cd desktop && npm install && npm start
```

`npm test` checks syntax, unit tests, and that the extension manifest at the repo root is unchanged. Feature notes for the video grid are in the repository [README](../README.md).

## Plugins

MorphX Desktop can load local plugins from a folder or `.zip`. Open the **☰** menu, choose **Plugins**, then **Install Plugin…**. Installed plugins live in the app's user data folder under `plugins/`. **Open Folder** shows that directory.

The Save Video and Save to PDF plugins are separate and are not pre-installed:

```bash
cd desktop && npm run package-plugins
```

That writes `desktop/dist-plugins/morphx-plugin-save-video-1.0.0.zip` and `desktop/dist-plugins/morphx-plugin-save-pdf-1.0.0.zip`. Install a zip or the matching `plugins/` folder. **Save Video** appears on the Watch player. MorphX looks up the current post and saves a direct `.mp4` when X provides one. Other streams need `yt-dlp` on PATH or in the plugin `bin/` folder. **Save PDF** appears on Read cards and article view, and on Watch and Mosaic cards. It writes a PDF to `Downloads/MorphX PDFs`.

Browser extensions and the Android app do not load plugins.
