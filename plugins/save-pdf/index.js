// Save to PDF plugin for MorphX Desktop. Runs in the Electron main process.
const fs = require("fs");
const path = require("path");

const SAVE_ACTIONS = new Set(["save-current-pdf", "save-watch-pdf", "save-mosaic-pdf"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 8;
const MAX_TEXT = 12000;

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

function postIdFromUrl(postUrl) {
  const match = String(postUrl || "").match(/\/status\/(\d{1,30})(?:[/?#]|$)/i);
  return match ? match[1] : "";
}

function slugFromText(title, text) {
  const source = String(title || "").trim() || String(text || "").trim().split(/\n/)[0] || "";
  return sanitizePart(source, "post");
}

function savePdfFilename(author, title, text, postUrl) {
  const id = postIdFromUrl(postUrl) || String(Date.now());
  return sanitizePart(author, "post") + "-" + slugFromText(title, text) + "-" + id + ".pdf";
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

function safeSourceUrl(value) {
  const url = parseHttpUrl(value);
  if (!url || url.protocol !== "https:") return "";
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  if (host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com")) {
    return url.href;
  }
  return url.href;
}

function safeImageUrl(value) {
  const url = parseHttpUrl(value);
  if (!url || url.protocol !== "https:") return "";
  return url.href;
}

function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return "";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "image/gif";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return "";
}

function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    const size = buf.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
    }
    if (size < 2) break;
    offset += 2 + size;
  }
  return null;
}

function collectImages(payload) {
  const out = [];
  const seen = new Set();
  const list = Array.isArray(payload && payload.images) ? payload.images : [];
  for (const raw of list) {
    const url = safeImageUrl(raw);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
    if (out.length >= MAX_IMAGES) break;
  }
  return out;
}

function normalizePayload(payload) {
  const src = payload && typeof payload === "object" ? payload : {};
  const text = String(src.text || src.title || "").slice(0, MAX_TEXT);
  const title = String(src.title || "").slice(0, 280);
  return {
    postUrl: safeSourceUrl(src.postUrl),
    title,
    text,
    author: String(src.author || "").slice(0, 80),
    authorName: String(src.authorName || "").slice(0, 80),
    timestamp: String(src.timestamp || "").slice(0, 80),
    images: collectImages(src),
    mode: String(src.mode || "").slice(0, 40)
  };
}

function headingFor(post) {
  const title = String(post.title || "").trim();
  const text = String(post.text || "").trim();
  if (title && title !== text) return title;
  return "";
}

function formatTimestamp(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const date = new Date(raw);
  if (!Number.isNaN(date.getTime()) && /\d{4}/.test(raw)) {
    return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  }
  return raw;
}

function authorLine(post) {
  const name = String(post.authorName || "").trim();
  const handle = String(post.author || "").trim();
  const tagged = handle ? (handle.startsWith("@") ? handle : "@" + handle.replace(/^@+/, "")) : "";
  if (name && tagged && name !== tagged && name !== tagged.slice(1)) return name + " " + tagged;
  return name || tagged || "Post";
}

function buildPostHtml(payload, embeddedImages) {
  const post = normalizePayload(payload);
  const heading = headingFor(post);
  const body = String(post.text || post.title || "").trim() || "This post has no text.";
  const when = formatTimestamp(post.timestamp);
  const source = post.postUrl;
  const images = Array.isArray(embeddedImages) ? embeddedImages.filter(Boolean) : [];
  const imageHtml = images.map((src) => (
    "<figure class=\"photo\"><img src=\"" + escapeHtml(src) + "\" alt=\"\"></figure>"
  )).join("");
  const sourceHtml = source
    ? "<p class=\"source\">Source: <a href=\"" + escapeHtml(source) + "\">" + escapeHtml(source) + "</a></p>"
    : "";
  return "<!DOCTYPE html>\n" +
    "<html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: https:; style-src 'unsafe-inline';\">" +
    "<title>" + escapeHtml(heading || authorLine(post)) + "</title>" +
    "<style>" +
    "@page { size: Letter; margin: 0.7in; }" +
    "html, body { margin: 0; padding: 0; background: #fff; color: #111; }" +
    "body { font: 15px/1.55 Georgia, 'Times New Roman', serif; }" +
    "header { border-bottom: 1px solid #ddd; padding-bottom: 12px; margin-bottom: 18px; }" +
    ".kicker { font: 12px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #555; letter-spacing: 0.02em; text-transform: uppercase; }" +
    "h1 { font: 700 26px/1.25 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 8px 0 0; }" +
    ".who { font: 600 16px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 0; }" +
    ".when { font: 13px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #555; margin: 4px 0 0; }" +
    ".body { white-space: pre-wrap; overflow-wrap: anywhere; }" +
    ".photo { margin: 18px 0 0; }" +
    ".photo img { display: block; max-width: 100%; height: auto; }" +
    ".source { margin-top: 22px; font: 12px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #333; overflow-wrap: anywhere; }" +
    ".source a { color: #1a4f9c; }" +
    "</style></head><body>" +
    "<header>" +
    "<div class=\"kicker\">Saved from X</div>" +
    (heading ? "<h1>" + escapeHtml(heading) + "</h1>" : "") +
    "<p class=\"who\">" + escapeHtml(authorLine(post)) + "</p>" +
    (when ? "<p class=\"when\">" + escapeHtml(when) + "</p>" : "") +
    "</header>" +
    "<div class=\"body\">" + escapeHtml(body) + "</div>" +
    imageHtml +
    sourceHtml +
    "</body></html>";
}

async function fetchImageBuffer(url, fetchImpl) {
  const href = safeImageUrl(url);
  if (!href) return null;
  const res = await fetchImpl(href, { redirect: "follow" });
  if (!res || !res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
  const mime = sniffImageMime(buf);
  if (!mime) return null;
  return { mime, buf };
}

async function embedImages(urls, fetchImpl) {
  const embedded = [];
  const raw = [];
  for (const url of urls) {
    try {
      const image = await fetchImageBuffer(url, fetchImpl);
      if (!image) continue;
      raw.push(image);
      embedded.push("data:" + image.mime + ";base64," + image.buf.toString("base64"));
    } catch {
      // Keep the PDF even if one image fails.
    }
  }
  return { embedded, raw };
}

function pdfEscape(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x09\x0a\x0d\x20-\x7e]/g, "?");
}

function wrapPdfLines(text, width) {
  const lines = [];
  for (const paragraph of String(text || "").split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const next = current ? current + " " + word : word;
      if (next.length > width && current) {
        lines.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function pdfObject(id, body) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
  return Buffer.concat([
    Buffer.from(id + " 0 obj\n", "utf8"),
    payload,
    Buffer.from("\nendobj\n", "utf8")
  ]);
}

function buildFallbackPdf(payload, rawImages) {
  const post = normalizePayload(payload);
  const heading = headingFor(post);
  const body = String(post.text || post.title || "").trim() || "This post has no text.";
  const lines = [];
  lines.push("Saved from X");
  if (heading) lines.push(heading);
  lines.push(authorLine(post));
  const when = formatTimestamp(post.timestamp);
  if (when) lines.push(when);
  lines.push("");
  lines.push(...wrapPdfLines(body, 86));
  if (post.postUrl) {
    lines.push("");
    lines.push("Source: " + post.postUrl);
  }

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 54;
  const lineHeight = 16;
  const usable = pageHeight - margin * 2;
  const linesPerPage = Math.max(1, Math.floor(usable / lineHeight));
  const pages = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push({ type: "text", lines: lines.slice(i, i + linesPerPage) });
  }
  for (const image of rawImages || []) {
    if (image && image.mime === "image/jpeg") {
      const size = jpegSize(image.buf) || { width: 800, height: 600 };
      pages.push({ type: "image", image, size });
    }
  }
  if (!pages.length) pages.push({ type: "text", lines: ["Saved from X"] });

  const objects = [];
  const add = (bodyObj) => {
    objects.push(bodyObj);
    return objects.length;
  };

  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>");
  const pageSlots = [];

  for (const page of pages) {
    if (page.type === "image") {
      const img = page.image.buf;
      const maxW = pageWidth - margin * 2;
      const maxH = pageHeight - margin * 2;
      const scale = Math.min(maxW / Math.max(1, page.size.width), maxH / Math.max(1, page.size.height), 1);
      const drawW = Math.max(1, Math.round(page.size.width * scale));
      const drawH = Math.max(1, Math.round(page.size.height * scale));
      const imageId = add(Buffer.concat([
        Buffer.from(
          "<< /Type /XObject /Subtype /Image /Width " + page.size.width +
          " /Height " + page.size.height +
          " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + img.length +
          " >>\nstream\n",
          "utf8"
        ),
        img,
        Buffer.from("\nendstream", "utf8")
      ]));
      const content = "q " + drawW + " 0 0 " + drawH + " " + margin + " " + (pageHeight - margin - drawH) + " cm /Im" + imageId + " Do Q";
      const contentId = add("<< /Length " + Buffer.byteLength(content) + " >>\nstream\n" + content + "\nendstream");
      const pageId = add({
        page: true,
        imageId,
        contentId
      });
      pageSlots.push(pageId);
    } else {
      const ops = ["BT", "/F1 12 Tf", "14 TL", margin + " " + (pageHeight - margin) + " Td"];
      page.lines.forEach((line, index) => {
        if (index) ops.push("T*");
        ops.push("(" + pdfEscape(line) + ") Tj");
      });
      ops.push("ET");
      const content = ops.join("\n");
      const contentId = add("<< /Length " + Buffer.byteLength(content) + " >>\nstream\n" + content + "\nendstream");
      const pageId = add({
        page: true,
        fontId,
        contentId
      });
      pageSlots.push(pageId);
    }
  }

  const pagesId = objects.length + 1;
  const catalogId = objects.length + 2;
  const kids = pageSlots.map((id) => id + " 0 R").join(" ");
  add("<< /Type /Pages /Kids [" + kids + "] /Count " + pageSlots.length + " >>");
  add("<< /Type /Catalog /Pages " + pagesId + " 0 R >>");

  const chunks = [Buffer.from("%PDF-1.4\n", "utf8")];
  const offsets = [0];
  let cursor = chunks[0].length;
  for (let i = 0; i < objects.length; i++) {
    const entry = objects[i];
    let bodyObj = entry;
    if (entry && typeof entry === "object" && entry.page) {
      if (entry.imageId) {
        bodyObj = "<< /Type /Page /Parent " + pagesId + " 0 R /MediaBox [0 0 " + pageWidth + " " + pageHeight + "] " +
          "/Resources << /XObject << /Im" + entry.imageId + " " + entry.imageId + " 0 R >> >> /Contents " + entry.contentId + " 0 R >>";
      } else {
        bodyObj = "<< /Type /Page /Parent " + pagesId + " 0 R /MediaBox [0 0 " + pageWidth + " " + pageHeight + "] " +
          "/Resources << /Font << /F1 " + entry.fontId + " 0 R >> >> /Contents " + entry.contentId + " 0 R >>";
      }
    }
    const obj = pdfObject(i + 1, bodyObj);
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  let xref = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    xref += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  xref += "trailer\n<< /Size " + (objects.length + 1) + " /Root " + catalogId + " 0 R >>\n";
  xref += "startxref\n" + cursor + "\n%%EOF\n";
  chunks.push(Buffer.from(xref, "utf8"));
  return Buffer.concat(chunks);
}

async function writePdf(html, payload, rawImages, dest, ctx) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (ctx && typeof ctx.renderHtmlToPdf === "function") {
    await ctx.renderHtmlToPdf(html, dest);
    if (!fs.existsSync(dest) || fs.statSync(dest).size < 8) {
      throw new Error("Could not write this PDF.");
    }
    return;
  }
  fs.writeFileSync(dest, buildFallbackPdf(payload, rawImages));
}

async function runAction(actionId, payload, ctx) {
  if (!SAVE_ACTIONS.has(actionId)) {
    return { ok: false, message: "Unknown Save to PDF action." };
  }
  const post = normalizePayload(payload);
  if (!post.text && !post.title && !post.images.length && !post.postUrl) {
    return { ok: false, message: "This post does not have savable details yet." };
  }
  const folder = path.join((ctx && ctx.downloadsDir) || "", "MorphX PDFs");
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch {
    return { ok: false, message: "Could not create the MorphX PDFs folder." };
  }
  const filename = savePdfFilename(post.author, post.title, post.text, post.postUrl);
  const dest = path.join(folder, filename);
  try {
    const fetched = await embedImages(post.images, (ctx && ctx.fetch) || fetch);
    const html = buildPostHtml(post, fetched.embedded);
    await writePdf(html, post, fetched.raw, dest, ctx || {});
  } catch (err) {
    fs.rmSync(dest, { force: true });
    return { ok: false, message: err && err.message ? err.message : "Could not save this PDF." };
  }
  return {
    ok: true,
    message: "Saved " + filename,
    filePath: dest
  };
}

module.exports = {
  runAction,
  escapeHtml,
  savePdfFilename,
  buildPostHtml,
  buildFallbackPdf,
  normalizePayload,
  sanitizePart,
  postIdFromUrl,
  sniffImageMime
};
