// Saves a Creator Studio MP4. Only https video.twimg.com URLs are accepted.
const fs = require("fs");
const https = require("https");
const path = require("path");

const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024;

function videoHostAllowed(hostname) {
  const host = String(hostname || "").toLowerCase();
  return host === "video.twimg.com" || host.endsWith(".video.twimg.com");
}

function videoDownloadUrl(value) {
  let url;
  try {
    url = new URL(String(value || ""));
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  if (url.username || url.password) return "";
  if (url.port && url.port !== "443") return "";
  if (!videoHostAllowed(url.hostname)) return "";
  return url.href;
}

function videoSaveName(name) {
  const base = path.basename(String(name || ""))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .trim()
    .replace(/[. ]+$/g, "");
  if (!base || base === "." || base === "..") return "video.mp4";
  const trimmed = base.slice(0, 84);
  return /\.mp4$/i.test(trimmed) ? trimmed : trimmed + ".mp4";
}

function downloadVideoFile(url, destPath, options = {}, redirectsLeft = 3) {
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : () => {};
  const href = videoDownloadUrl(url);
  return new Promise((resolve, reject) => {
    if (!href) {
      reject(new Error("This video isn't available to download."));
      return;
    }
    if (redirectsLeft < 0) {
      reject(new Error("Could not download this video."));
      return;
    }
    const req = https.get(href, { headers: { "User-Agent": "X-Video-Tube" } }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        let next = "";
        try { next = new URL(res.headers.location, href).href; } catch { next = ""; }
        downloadVideoFile(next, destPath, options, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (code !== 200) {
        res.resume();
        reject(new Error("Could not download this video."));
        return;
      }
      const total = Number(res.headers["content-length"]) || 0;
      if (total > MAX_VIDEO_BYTES) {
        res.resume();
        reject(new Error("This video is too large to download."));
        return;
      }
      let received = 0;
      const out = fs.createWriteStream(destPath);
      const fail = (err) => {
        res.resume();
        out.destroy();
        fs.rm(destPath, { force: true }, () => reject(err instanceof Error ? err : new Error("Could not download this video.")));
      };
      res.on("data", (chunk) => {
        received += chunk.length;
        if (received > MAX_VIDEO_BYTES) {
          req.destroy();
          fail(new Error("This video is too large to download."));
          return;
        }
        if (total) onProgress(Math.min(99, Math.round((received / total) * 100)));
        out.write(chunk);
      });
      res.on("end", () => out.end(() => resolve({ bytes: received })));
      res.on("error", fail);
      out.on("error", fail);
    });
    req.on("error", reject);
    req.end();
  });
}

module.exports = {
  videoDownloadUrl,
  videoSaveName,
  downloadVideoFile
};
