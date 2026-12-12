// Update check for the desktop shell.
// GitHub publishes Android and desktop builds as separate releases, so this
// reads the recent releases list and keeps the asset that matches this OS.
// The request carries no account data. Network errors are returned as
// "failed" and the window stays quiet unless the person asked to check.

const fs = require("fs");
const https = require("https");
const path = require("path");

const RELEASES_URL = "https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15";
const RELEASES_PAGE = "https://github.com/stevel4857/x-video-tube/releases";
const ACCEPT = "application/vnd.github+json";
const MAX_BODY_BYTES = 2_000_000;
const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024;
const CHECK_TIMEOUT_MS = 8000;

const ASSET_RULES = {
  "win-portable": {
    loose: /^X-Video-Tube-.+-portable\.exe$/,
    versioned: /^X-Video-Tube-(\d+\.\d+\.\d+)-portable\.exe$/
  },
  "win-setup": {
    loose: /^X-Video-Tube-Setup-.+\.exe$/,
    versioned: /^X-Video-Tube-Setup-(\d+\.\d+\.\d+)\.exe$/
  },
  mac: {
    loose: /^X-Video-Tube-.+\.dmg$/,
    versioned: /^X-Video-Tube-(\d+\.\d+\.\d+)\.dmg$/
  },
  linux: {
    loose: /^X-Video-Tube-.+\.AppImage$/,
    versioned: /^X-Video-Tube-(\d+\.\d+\.\d+)\.AppImage$/
  }
};

const INSTALLER_NAME = /^X-Video-Tube-[A-Za-z0-9._-]+\.(exe|dmg|AppImage)$/;

function parseSemver(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value ?? "").trim());
  if (!match) return null;
  return partsToSemver(match[1], match[2], match[3]);
}

function partsToSemver(major, minor, patch) {
  const numbers = [major, minor, patch].map((part) => {
    if (!/^\d+$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isSafeInteger(value)) return null;
    return value;
  });
  if (numbers.some((part) => part === null)) return null;
  return { major: numbers[0], minor: numbers[1], patch: numbers[2] };
}

function formatSemver(version) {
  if (!version) return "";
  return version.major + "." + version.minor + "." + version.patch;
}

function compareSemver(left, right) {
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  return 0;
}

function versionFromTag(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(tag ?? "").trim());
  if (!match) return null;
  return partsToSemver(match[1], match[2], match[3]);
}

function assetTarget(platform, portable) {
  if (platform === "win32") return portable ? "win-portable" : "win-setup";
  if (platform === "darwin") return "mac";
  if (platform === "linux") return "linux";
  return null;
}

function assetMatches(name, kind) {
  const rule = ASSET_RULES[kind];
  if (!rule || !rule.loose.test(name)) return false;
  if (kind === "win-portable" && name.startsWith("X-Video-Tube-Setup-")) return false;
  if (kind === "win-setup" && name.endsWith("-portable.exe")) return false;
  return true;
}

function versionFromAssetName(name, kind) {
  const rule = ASSET_RULES[kind];
  if (!rule) return null;
  const match = rule.versioned.exec(name);
  if (!match) return null;
  return parseSemver(match[1]);
}

function safeDownloadName(name) {
  const base = path.basename(String(name ?? ""));
  if (base !== name || !INSTALLER_NAME.test(base) || base.includes("..")) return null;
  return base;
}

function parsedHttps(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  const host = url.hostname;
  if (!host || host !== host.toLowerCase() || host.endsWith(".") || host.includes("%")) return null;
  if (url.pathname.includes("..") || url.pathname.includes("\\")) return null;
  return url;
}

function isSafeDownloadUrl(value) {
  const url = parsedHttps(value);
  if (!url) return false;
  const host = url.hostname;
  if (host === "objects.githubusercontent.com" || host === "release-assets.githubusercontent.com") return true;
  if (host === "github.com") {
    return url.pathname.startsWith("/stevel4857/x-video-tube/releases/download/");
  }
  return false;
}

function isSafeReleasePage(value) {
  const url = parsedHttps(value);
  if (!url || url.hostname !== "github.com") return false;
  const pathname = url.pathname.replace(/\/+$/, "");
  return pathname === "/stevel4857/x-video-tube/releases" || pathname.startsWith("/stevel4857/x-video-tube/releases/");
}

function safeReleasePage(value) {
  return isSafeReleasePage(value) ? String(value).trim() : RELEASES_PAGE;
}

function isSafeApiUrl(value) {
  const url = parsedHttps(value);
  if (!url || url.hostname !== "api.github.com") return false;
  return url.pathname.replace(/\/+$/, "") === "/repos/stevel4857/x-video-tube/releases";
}

function selectUpdate(releases, options) {
  if (!Array.isArray(releases)) return null;
  const current = parseSemver(options && options.currentVersion);
  const kind = assetTarget(options && options.platform, !!(options && options.portable));
  if (!current || !kind) return null;
  let best = null;
  for (const release of releases) {
    if (!release || release.draft || release.prerelease) continue;
    const tagVersion = versionFromTag(release.tag_name);
    const releasePageUrl = safeReleasePage(release.html_url);
    const assets = Array.isArray(release.assets) ? release.assets : [];
    for (const asset of assets) {
      const name = asset && typeof asset.name === "string" ? asset.name.trim() : "";
      if (!assetMatches(name, kind)) continue;
      const version = versionFromAssetName(name, kind) || tagVersion;
      if (!version || compareSemver(version, current) <= 0) continue;
      const downloadUrl = asset && typeof asset.browser_download_url === "string"
        ? asset.browser_download_url.trim()
        : "";
      if (!isSafeDownloadUrl(downloadUrl)) continue;
      if (safeDownloadName(name) !== name) continue;
      if (!best || compareSemver(version, best.version) > 0) {
        best = {
          version,
          versionName: formatSemver(version),
          downloadUrl,
          assetName: name,
          releasePageUrl
        };
      }
    }
  }
  return best;
}

async function checkForUpdate(options) {
  const current = parseSemver(options && options.currentVersion);
  const kind = assetTarget(options && options.platform, !!(options && options.portable));
  if (!current || !kind) return { status: "failed" };
  let payload;
  try {
    const response = await fetchReleases(options || {});
    if (!response || !response.ok) return { status: "failed" };
    payload = await response.json();
  } catch {
    return { status: "failed" };
  }
  if (!Array.isArray(payload)) return { status: "failed" };
  const update = selectUpdate(payload, options);
  if (update) return { status: "update", update };
  return { status: "current" };
}

function fetchReleases(options) {
  const fetchImpl = options.fetchImpl || defaultFetch;
  const userAgent = options.userAgent || "X-Video-Tube";
  return fetchImpl(RELEASES_URL, {
    headers: {
      Accept: ACCEPT,
      "User-Agent": userAgent
    }
  });
}

function defaultFetch(url, options) {
  return requestJson(url, options, 3, Date.now() + CHECK_TIMEOUT_MS);
}

function requestJson(url, options, redirectsLeft, deadline) {
  return new Promise((resolve, reject) => {
    if (!isSafeApiUrl(url)) {
      reject(new Error("Refusing releases URL"));
      return;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0 || redirectsLeft < 0) {
      reject(new Error("timeout"));
      return;
    }
    let settled = false;
    let handedOff = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const req = https.get(url, { headers: options.headers }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        handedOff = true;
        req.setTimeout(0);
        res.resume();
        let next;
        try {
          next = new URL(res.headers.location, url).href;
        } catch (err) {
          fail(err);
          return;
        }
        requestJson(next, options, redirectsLeft - 1, deadline).then((value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        }, fail);
        return;
      }
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          req.destroy(new Error("response too large"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", fail);
      res.on("end", () => {
        if (settled) return;
        settled = true;
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({
          ok: code === 200,
          status: code,
          async json() {
            return JSON.parse(body);
          }
        });
      });
    });
    req.setTimeout(remaining, () => req.destroy(new Error("timeout")));
    req.on("error", (err) => {
      if (!handedOff) fail(err);
    });
  });
}

function looksLikeInstaller(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(64);
    const count = fs.readSync(fd, buf, 0, 64, 0);
    if (count < 2) return false;
    const start = buf.slice(0, count).toString("utf8").replace(/^\uFEFF/, "").trimStart().toLowerCase();
    if (start.startsWith("<") || start.startsWith("{") || start.startsWith("[")) return false;
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function downloadToFile(url, destPath, options = {}, redirectsLeft = 5) {
  const userAgent = options.userAgent || "X-Video-Tube";
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : () => {};
  return new Promise((resolve, reject) => {
    if (!isSafeDownloadUrl(url)) {
      reject(new Error("Refusing download URL"));
      return;
    }
    if (redirectsLeft < 0) {
      reject(new Error("Too many redirects"));
      return;
    }
    let settled = false;
    let handedOff = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error("Download failed"));
    };
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = https.get(url, {
      headers: {
        Accept: "application/octet-stream",
        "User-Agent": userAgent
      }
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        handedOff = true;
        req.setTimeout(0);
        res.resume();
        let next;
        try {
          next = new URL(res.headers.location, url).href;
        } catch (err) {
          fail(err);
          return;
        }
        downloadToFile(next, destPath, options, redirectsLeft - 1).then(succeed, fail);
        return;
      }
      if (code !== 200) {
        res.resume();
        fail(new Error("Download failed"));
        return;
      }
      const total = Number(res.headers["content-length"]) || 0;
      if (total > MAX_DOWNLOAD_BYTES) {
        res.resume();
        fail(new Error("Download is too large"));
        return;
      }
      const partial = destPath + ".partial";
      try {
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
      } catch (err) {
        res.resume();
        fail(err);
        return;
      }
      const out = fs.createWriteStream(partial);
      let received = 0;
      let tooLarge = false;
      res.on("data", (chunk) => {
        received += chunk.length;
        if (received > MAX_DOWNLOAD_BYTES) {
          tooLarge = true;
          res.destroy();
          return;
        }
        if (!out.write(chunk)) res.pause();
        onProgress(received, total);
      });
      out.on("drain", () => res.resume());
      const cleanup = (err) => {
        out.destroy();
        fs.rmSync(partial, { force: true });
        fail(err);
      };
      res.on("error", cleanup);
      res.on("end", () => {
        out.end(() => {
          if (tooLarge) {
            cleanup(new Error("Download is too large"));
            return;
          }
          try {
            if (!looksLikeInstaller(partial)) throw new Error("Download was not an installer");
            fs.rmSync(destPath, { force: true });
            fs.renameSync(partial, destPath);
            succeed(destPath);
          } catch (err) {
            cleanup(err);
          }
        });
      });
      out.on("error", cleanup);
    });
    req.setTimeout(30000, () => req.destroy(new Error("Download timed out")));
    req.on("error", (err) => {
      if (!handedOff) fail(err);
    });
  });
}

module.exports = {
  RELEASES_URL,
  RELEASES_PAGE,
  ACCEPT,
  parseSemver,
  formatSemver,
  compareSemver,
  versionFromTag,
  assetTarget,
  safeDownloadName,
  isSafeDownloadUrl,
  isSafeReleasePage,
  selectUpdate,
  checkForUpdate,
  downloadToFile
};
