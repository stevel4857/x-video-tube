const test = require("node:test");
const assert = require("node:assert/strict");
const updater = require("./updater");

function asset(tag, name, url) {
  return {
    name,
    browser_download_url: url || `https://github.com/stevel4857/x-video-tube/releases/download/${tag}/${name}`
  };
}

function release(tag, assets, extra = {}) {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/stevel4857/x-video-tube/releases/tag/${tag}`,
    assets,
    ...extra
  };
}

const mixed = [
  release("v9.0.0-android", [
    asset("v9.0.0-android", "X-Video-Tube-9.0.0.apk")
  ]),
  release("v1.6.0-desktop", [
    asset("v1.6.0-desktop", "X-Video-Tube-Setup-1.6.0.exe")
  ], { draft: true }),
  release("v1.5.9-desktop", [
    asset("v1.5.9-desktop", "X-Video-Tube-Setup-1.5.9.exe"),
    asset("v1.5.9-desktop", "X-Video-Tube-1.5.9-portable.exe"),
    asset("v1.5.9-desktop", "X-Video-Tube-1.5.9.dmg"),
    asset("v1.5.9-desktop", "X-Video-Tube-1.5.9.AppImage")
  ], { prerelease: true }),
  release("v1.5.2-desktop", [
    asset("v1.5.2-desktop", "X-Video-Tube-Setup-1.5.2.exe"),
    asset("v1.5.2-desktop", "X-Video-Tube-1.5.2-portable.exe"),
    asset("v1.5.2-desktop", "X-Video-Tube-1.5.2.dmg"),
    asset("v1.5.2-desktop", "X-Video-Tube-1.5.2.AppImage")
  ]),
  release("v1.4.0-desktop", [
    asset("v1.4.0-desktop", "X-Video-Tube-Setup-1.4.0.exe"),
    asset("v1.4.0-desktop", "X-Video-Tube-1.4.0-portable.exe"),
    asset("v1.4.0-desktop", "X-Video-Tube-1.4.0.dmg"),
    asset("v1.4.0-desktop", "X-Video-Tube-1.4.0.AppImage")
  ])
];

test("compares semantic versions numerically", () => {
  const older = updater.parseSemver("1.5.9");
  const newerPatch = updater.parseSemver("1.5.10");
  const newerMinor = updater.parseSemver("1.10.0");
  const newerMajor = updater.parseSemver("2.0.0");
  assert.equal(updater.compareSemver(newerPatch, older), 1);
  assert.equal(updater.compareSemver(older, newerPatch), -1);
  assert.equal(updater.compareSemver(newerMinor, newerPatch), 1);
  assert.equal(updater.compareSemver(newerMajor, newerMinor), 1);
  assert.equal(updater.compareSemver(newerPatch, updater.parseSemver("1.5.10")), 0);
  assert.equal(updater.formatSemver(newerPatch), "1.5.10");
  assert.equal(updater.parseSemver("v1.5.1"), null);
  assert.equal(updater.parseSemver("1.5"), null);
  assert.deepEqual(updater.versionFromTag("v1.5.0-desktop"), updater.parseSemver("1.5.0"));
  assert.equal(updater.versionFromTag("v1.5.4-android").patch, 4);
  assert.equal(updater.versionFromTag("v1.5-desktop"), null);
});

test("queries the releases list rather than latest", () => {
  assert.equal(updater.RELEASES_URL, "https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15");
  assert.equal(updater.RELEASES_URL.includes("/releases/latest"), false);
});

test("matches the installer for the current OS and skips other platforms", () => {
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "1.5.0", platform: "win32", portable: false }).assetName, "X-Video-Tube-Setup-1.5.2.exe");
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "1.5.0", platform: "win32", portable: true }).assetName, "X-Video-Tube-1.5.2-portable.exe");
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "1.5.0", platform: "darwin", portable: false }).assetName, "X-Video-Tube-1.5.2.dmg");
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "1.5.0", platform: "linux", portable: false }).assetName, "X-Video-Tube-1.5.2.AppImage");
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "1.5.2", platform: "linux", portable: false }), null);
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "9.0.0", platform: "linux", portable: false }), null);
  assert.equal(updater.selectUpdate(mixed, { currentVersion: "1.0.0", platform: "freebsd", portable: false }), null);
});

test("does not offer a Windows setup installer to a portable build when that is the only newer file", () => {
  const releases = [
    release("v1.6.0-desktop", [asset("v1.6.0-desktop", "X-Video-Tube-Setup-1.6.0.exe")]),
    release("v1.5.1-desktop", [asset("v1.5.1-desktop", "X-Video-Tube-1.5.1-portable.exe")])
  ];
  const portable = updater.selectUpdate(releases, { currentVersion: "1.5.0", platform: "win32", portable: true });
  assert.equal(portable.versionName, "1.5.1");
  assert.equal(portable.assetName, "X-Video-Tube-1.5.1-portable.exe");
  const setup = updater.selectUpdate(releases, { currentVersion: "1.5.0", platform: "win32", portable: false });
  assert.equal(setup.versionName, "1.6.0");
  assert.equal(setup.assetName, "X-Video-Tube-Setup-1.6.0.exe");
});

test("prefers the version in the file name and falls back to the tag", () => {
  const named = updater.selectUpdate([
    release("v9.9.9-desktop", [asset("v9.9.9-desktop", "X-Video-Tube-Setup-1.5.1.exe")])
  ], { currentVersion: "1.5.0", platform: "win32", portable: false });
  assert.equal(named.versionName, "1.5.1");

  const tagged = updater.selectUpdate([
    release("v1.7.0-desktop", [asset("v1.7.0-desktop", "X-Video-Tube-Setup-win.exe")])
  ], { currentVersion: "1.6.0", platform: "win32", portable: false });
  assert.equal(tagged.versionName, "1.7.0");
  assert.equal(tagged.assetName, "X-Video-Tube-Setup-win.exe");
});

test("skips an unsafe download URL", () => {
  const releases = [
    release("v1.8.0-desktop", [
      asset("v1.8.0-desktop", "X-Video-Tube-1.8.0.AppImage", "http://github.com/stevel4857/x-video-tube/releases/download/v1.8.0-desktop/X-Video-Tube-1.8.0.AppImage")
    ]),
    release("v1.7.0-desktop", [asset("v1.7.0-desktop", "X-Video-Tube-1.7.0.AppImage")])
  ];
  const update = updater.selectUpdate(releases, { currentVersion: "1.5.1", platform: "linux", portable: false });
  assert.equal(update.versionName, "1.7.0");
});

test("replaces a release page that is not this repository", () => {
  const update = updater.selectUpdate([
    release("v1.6.0-desktop", [asset("v1.6.0-desktop", "X-Video-Tube-1.6.0.dmg")], {
      html_url: "https://example.com/releases"
    })
  ], { currentVersion: "1.5.1", platform: "darwin", portable: false });
  assert.equal(update.releasePageUrl, updater.RELEASES_PAGE);
});

test("accepts only https release hosts", () => {
  const dmg = "https://github.com/stevel4857/x-video-tube/releases/download/v1.5.1-desktop/X-Video-Tube-1.5.1.dmg";
  assert.equal(updater.isSafeDownloadUrl(dmg), true);
  assert.equal(updater.isSafeDownloadUrl("https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/abc?X-Amz-Algorithm=AWS4-HMAC-SHA256"), true);
  assert.equal(updater.isSafeDownloadUrl("https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/1/abc"), true);
  assert.equal(updater.isSafeReleasePage("https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.1-desktop"), true);

  const rejected = [
    "http://github.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.1.dmg",
    "https://github.com.evil.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.1.dmg",
    "https://objects.githubusercontent.com.evil.com/a",
    "https://release-assets.githubusercontent.com.evil.com/a",
    "https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15",
    "https://github.com/other/repo/releases/download/v1/X-Video-Tube-1.5.1.dmg",
    "https://user:pass@github.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.1.dmg",
    "https://github.com:8443/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.1.dmg",
    "javascript:alert(1)",
    "file:///tmp/X-Video-Tube-1.5.1.dmg"
  ];
  for (const url of rejected) {
    assert.equal(updater.isSafeDownloadUrl(url), false, url);
  }
  assert.equal(updater.safeDownloadName("X-Video-Tube-Setup-1.5.1.exe"), "X-Video-Tube-Setup-1.5.1.exe");
  assert.equal(updater.safeDownloadName("X-Video-Tube-1.5.1-portable.exe"), "X-Video-Tube-1.5.1-portable.exe");
  assert.equal(updater.safeDownloadName("X-Video-Tube-1.5.1.AppImage"), "X-Video-Tube-1.5.1.AppImage");
  assert.equal(updater.safeDownloadName("../X-Video-Tube-1.5.1.dmg"), null);
  assert.equal(updater.safeDownloadName("X-Video-Tube-1.5.1.apk"), null);
});

test("check reports current, update, and failure without throwing", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      async json() {
        return mixed;
      }
    };
  };
  const update = await updater.checkForUpdate({
    currentVersion: "1.5.0",
    platform: "linux",
    portable: false,
    userAgent: "X-Video-Tube/1.5.1",
    fetchImpl
  });
  assert.equal(update.status, "update");
  assert.equal(update.update.versionName, "1.5.2");
  assert.equal(calls[0].url, updater.RELEASES_URL);
  assert.equal(calls[0].options.headers.Accept, updater.ACCEPT);
  assert.equal(calls[0].options.headers["User-Agent"], "X-Video-Tube/1.5.1");

  const current = await updater.checkForUpdate({
    currentVersion: "1.5.2",
    platform: "darwin",
    portable: false,
    fetchImpl
  });
  assert.equal(current.status, "current");

  const offline = await updater.checkForUpdate({
    currentVersion: "1.5.1",
    platform: "linux",
    portable: false,
    fetchImpl: async () => {
      throw new Error("offline");
    }
  });
  assert.equal(offline.status, "failed");

  const rateLimited = await updater.checkForUpdate({
    currentVersion: "1.5.1",
    platform: "linux",
    portable: false,
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { message: "rate limit" };
      }
    })
  });
  assert.equal(rateLimited.status, "failed");
});
