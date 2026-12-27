// Save Video plugin for MorphX Desktop. Runs in the Electron main process.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const YT_DLP_TIMEOUT_MS = 10 * 60 * 1000;

function sanitizePart(value, fallback) {
  const clean = String(value || "")
    .replace(/^@+/, "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\.{2,}/g, ".")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 48);
  return clean || fallback;
}

function saveVideoFilename(author, title, timestamp) {
  const stamp = Number(timestamp) > 0 ? String(Math.floor(Number(timestamp))) : String(Date.now());
  return sanitizePart(author, "video") + "-" + sanitizePart(title, "clip") + "-" + stamp + ".mp4";
}

function parseHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function isDirectMp4Url(value) {
  const url = parseHttpUrl(value);
  if (!url || url.protocol !== "https:") return false;
  return /\.mp4$/i.test(url.pathname);
}

function isHlsUrl(value) {
  const url = parseHttpUrl(value);
  if (!url) return false;
  return /\.m3u8$/i.test(url.pathname);
}

function isPostUrl(value) {
  const url = parseHttpUrl(value);
  if (!url || url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  return host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com");
}

function ytDlpNames() {
  return process.platform === "win32" ? ["yt-dlp.exe", "yt-dlp"] : ["yt-dlp"];
}

function findYtDlp(pluginDir, envPath, existsSync = fs.existsSync) {
  const names = ytDlpNames();
  const localDirs = [
    path.join(pluginDir || "", "bin"),
    pluginDir || ""
  ];
  for (const dir of localDirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (dir && existsSync(candidate)) return candidate;
    }
  }
  const pathEnv = envPath == null ? (process.env.PATH || "") : String(envPath);
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return "";
}

function missingHelperMessage() {
  return "This video needs a helper to save. Put yt-dlp on your PATH, or drop the yt-dlp binary into the Save Video plugin folder under bin/, then try again.";
}

async function downloadDirectMp4(url, dest, fetchImpl = fetch) {
  const res = await fetchImpl(url, { redirect: "follow" });
  if (!res || !res.ok) throw new Error("Could not download this video.");
  const total = Number(res.headers && res.headers.get && res.headers.get("content-length")) || 0;
  if (total > MAX_VIDEO_BYTES) throw new Error("This video is too large to save.");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const file = fs.createWriteStream(dest);
  let received = 0;
  try {
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      while (true) {
        const step = await reader.read();
        if (step.done) break;
        received += step.value.length;
        if (received > MAX_VIDEO_BYTES) throw new Error("This video is too large to save.");
        if (!file.write(Buffer.from(step.value))) {
          await new Promise((resolve) => file.once("drain", resolve));
        }
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      received = buf.length;
      if (received > MAX_VIDEO_BYTES) throw new Error("This video is too large to save.");
      file.write(buf);
    }
    await new Promise((resolve, reject) => {
      file.end((err) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    file.destroy();
    fs.rmSync(dest, { force: true });
    throw err;
  }
  return { bytes: received };
}

function runYtDlp(bin, sourceUrl, dest, execFileImpl = execFile) {
  return new Promise((resolve, reject) => {
    execFileImpl(bin, [
      "--no-playlist",
      "--no-warnings",
      "-f", "bv*+ba/b",
      "--merge-output-format", "mp4",
      "-o", dest,
      sourceUrl
    ], { timeout: YT_DLP_TIMEOUT_MS, windowsHide: true }, (err) => {
      if (err) {
        reject(new Error("Could not save this video with yt-dlp."));
        return;
      }
      resolve();
    });
  });
}

async function resolveSaveFolder(ctx) {
  const settings = ctx.getSettings() || {};
  const remembered = String(settings.saveFolder || "").trim();
  if (remembered && fs.existsSync(remembered) && fs.statSync(remembered).isDirectory()) {
    return remembered;
  }
  const fallback = path.join(ctx.downloadsDir || "", "MorphX Videos");
  try {
    fs.mkdirSync(fallback, { recursive: true });
    ctx.saveSettings({ saveFolder: fallback });
    return fallback;
  } catch {
    const picked = await ctx.pickFolder({
      title: "Choose a folder for saved videos",
      defaultPath: ctx.downloadsDir
    });
    if (!picked) return "";
    ctx.saveSettings({ saveFolder: picked });
    return picked;
  }
}

async function runAction(actionId, payload, ctx) {
  if (actionId !== "save-current-video") {
    return { ok: false, message: "Unknown Save Video action." };
  }
  const folder = await resolveSaveFolder(ctx);
  if (!folder) return { ok: false, message: "No save folder was chosen." };

  const stamp = typeof ctx.now === "function" ? ctx.now() : Date.now();
  const filename = saveVideoFilename(payload && payload.author, payload && payload.title, stamp);
  const dest = path.join(folder, filename);
  const mediaUrl = String(payload && payload.mediaUrl || "");
  const postUrl = String(payload && payload.postUrl || "");

  try {
    if (isDirectMp4Url(mediaUrl)) {
      await downloadDirectMp4(mediaUrl, dest, ctx.fetch || fetch);
    } else {
      const helper = findYtDlp(ctx.pluginDir, ctx.pathEnv, ctx.existsSync || fs.existsSync);
      if (!helper) return { ok: false, message: missingHelperMessage() };
      const source = isHlsUrl(mediaUrl) ? mediaUrl : (isPostUrl(postUrl) ? postUrl : "");
      if (!source) return { ok: false, message: "This video does not have a savable link yet." };
      await runYtDlp(helper, source, dest, ctx.execFile || execFile);
      if (!fs.existsSync(dest)) {
        return { ok: false, message: "yt-dlp finished without writing an MP4 file." };
      }
    }
  } catch (err) {
    fs.rmSync(dest, { force: true });
    return { ok: false, message: err && err.message ? err.message : "Could not save this video." };
  }

  return {
    ok: true,
    message: "Saved " + filename,
    filePath: dest
  };
}

module.exports = {
  runAction,
  saveVideoFilename,
  isDirectMp4Url,
  isHlsUrl,
  isPostUrl,
  findYtDlp,
  downloadDirectMp4,
  missingHelperMessage
};
