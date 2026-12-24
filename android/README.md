# X Video Tube for Android

A small WebView app that opens [x.com](https://x.com) and runs the same video grid as the browser extension. The Gradle build copies `content.js`, `content.css`, and `icons/icon128.png` from the repository root. Those files stay the source of truth. Sign-in is stored in the app's WebView cookies and DOM storage. There is no analytics, telemetry, or remote code.

The app is MIT licensed, same as the rest of this repository.

## Install a release APK

1. On your phone, download `X-Video-Tube-1.8.12.apk` from the [v1.8.12 Android release](https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.12-android). Releases are built from `v*-android` tags.
2. Open the file. If Android asks, allow your browser or Files app to install unknown apps.
3. Confirm the install. The launcher name is **X Video Tube**.
4. Sign in to X in the app. You stay signed in the next time you open it.

A bottom bar has **Home**, **Reload**, and **Grid** (toggles the video grid), plus a small update icon at the end. Back closes a sign-in window, then fullscreen video, then Help / Comments / Watch Stage, then goes back through pages, then leaves the app.

When the app opens, it asks GitHub whether a newer `X-Video-Tube-<version>.apk` is published. The request is `https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15`. Desktop releases are ignored. It sends no account data, and a failed check stays quiet. The update icon runs the same check. A newer APK shows the installed version and the new one. **Update now** downloads it and opens Android's installer (the first time, Android asks you to allow installs from this app). **Later** dismisses the notice. **Release page** opens the GitHub release in your browser.

Links that are not part of X (the tip jar, GitHub, and similar) open in your browser when you tap them. A page that redirects itself, or that tries to open the official X app, stays here. That includes `x.app.link`, `twitter.app.link`, Play Store and App Store listings, and `intent://` links for `com.twitter.android`. Google and Apple sign-in stay in the app, including the challenge pages those flows open (Arkose, FunCaptcha, Cloudflare).

The video grid stays off until X has a signed-in session (`auth_token`, or `twid` with your user id). The logged-out landing page and the login, signup, and account-access screens stay visible. When sign-in finishes and X moves to Home without reloading, the grid appears on its own. Logging out removes it again.

### Signing

The APK is signed with APK Signature Scheme v2 and v3, which Android 8 and newer accept, so the package is not treated as unsigned. A sideload key lives in `android/keystore/` and is used when no release keystore is configured. The password is `xvideotube` and the alias is `xvideotube`. It is a public convenience key so each release installs over the previous one. It is not a Play Store key, and anyone can read it from this repository. Install APKs only from this GitHub repository or from a build you made yourself.

Play Protect may warn that the app is from an unknown developer. That is normal for an app that is not in the Play Store.

To sign with your own key, set these GitHub Actions secrets (or export them in the shell before `./gradlew assembleRelease`):

| Name | Value |
| --- | --- |
| `XVT_KEYSTORE_BASE64` | Base64 of your `.jks` file (Actions only) |
| `XVT_KEYSTORE_FILE` | Path to the `.jks` file (local builds; Actions sets this from the secret) |
| `XVT_KEYSTORE_PASSWORD` | Keystore password |
| `XVT_KEY_ALIAS` | Key alias |
| `XVT_KEY_PASSWORD` | Key password |

An APK signed with a different key will not update an install of the sideload build. Uninstall the old app first. Your X login is stored in the app and is removed with it.

## Build

You need JDK 17 or newer and Android SDK 35 (build-tools 35.0.0).

```bash
cd android
# local.properties can point at the SDK. ANDROID_HOME works too.
./gradlew test assembleRelease
```

The APK is written to:

```text
android/app/build/outputs/apk/release/X-Video-Tube-1.8.12.apk
```

`./gradlew test` runs the unit tests (storage, back button order, which links stay in the app, and the injection order). Copy the APK to your phone and open it, the same way as a release download.

The first screen loads `https://x.com`. The app sends this device's own Chrome for Android user agent (the WebView default with the `; wv` token and `Version/4.0` removed) and keeps client hints on Android: the real model, architecture, and platform version. A Windows desktop user agent on an Android phone is what sent the password login back to the login screen. A small stylesheet makes the grid, Watch Stage, filter chips, and buttons usable on a phone in portrait and landscape. Mobile x.com is the same page as desktop x.com (`article[data-testid="tweet"]` and `<video>`), so the extension script is unchanged.
