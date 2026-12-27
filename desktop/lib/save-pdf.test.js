const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  escapeHtml,
  savePdfFilename,
  buildPostHtml,
  buildFallbackPdf,
  runAction,
  sniffImageMime
} = require("../../plugins/save-pdf/index.js");
const { validateManifest, renderHtmlToPdfWithWindow } = require("./plugins");

const SAVE_PDF = path.join(__dirname, "..", "..", "plugins", "save-pdf");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "xvt-save-pdf-"));
}

function mockCtx(dir, extras = {}) {
  return {
    pluginDir: extras.pluginDir || dir,
    downloadsDir: extras.downloadsDir || dir,
    fetch: extras.fetch || (async () => ({ ok: false })),
    renderHtmlToPdf: extras.renderHtmlToPdf
  };
}

const SAMPLE = {
  postUrl: "https://x.com/ada/status/111",
  title: "Notes on the engine",
  text: "First line\nSecond line with <script>alert(1)</script>",
  author: "@ada",
  authorName: "Ada Lovelace",
  timestamp: "2026-12-01T00:00:00.000Z",
  images: ["https://pbs.twimg.com/media/engine.jpg"],
  mode: "read"
};

test("save-pdf manifest validates for the read-card surface", () => {
  const parsed = validateManifest(JSON.parse(fs.readFileSync(path.join(SAVE_PDF, "manifest.json"), "utf8")), SAVE_PDF);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.manifest.id, "save-pdf");
  assert.equal(parsed.manifest.actions[0].label, "Save PDF");
  assert.equal(parsed.manifest.actions[0].busyLabel, "Saving PDF…");
  assert.equal(parsed.manifest.actions[0].surface, "read-card");
});

test("HTML escaping keeps untrusted post text from becoming markup", () => {
  assert.equal(escapeHtml(`<img src=x onerror="alert(1)">`), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  const html = buildPostHtml(SAMPLE, ["https://pbs.twimg.com/media/engine.jpg"]);
  assert.match(html, /Ada Lovelace/);
  assert.match(html, /@ada/);
  assert.match(html, /Notes on the engine/);
  assert.match(html, /https:\/\/x.com\/ada\/status\/111/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /img-src data: https:/);
});

test("save-pdf filenames stay sanitized", () => {
  assert.equal(savePdfFilename("@ada", "Notes on the engine", "", "https://x.com/ada/status/111"), "ada-Notes on the engine-111.pdf");
  assert.equal(savePdfFilename("a/b", "clip<>", "", "https://x.com/ada/status/222"), "ab-clip-222.pdf");
  assert.match(savePdfFilename("", "", "", ""), /^post-post-\d+\.pdf$/);
  assert.equal(savePdfFilename("..", "../secret", "", "https://x.com/ada/status/333").includes(".."), false);
});

test("fallback PDF generation writes a readable PDF with escaped text", async () => {
  const dir = tempDir();
  const result = await runAction("save-current-pdf", SAMPLE, mockCtx(dir));
  assert.equal(result.ok, true);
  assert.equal(path.basename(result.filePath), "ada-Notes on the engine-111.pdf");
  assert.equal(path.basename(path.dirname(result.filePath)), "MorphX PDFs");
  const pdf = fs.readFileSync(result.filePath);
  assert.equal(pdf.slice(0, 5).toString("utf8"), "%PDF-");
  assert.match(pdf.toString("latin1"), /Ada Lovelace/);
  assert.match(pdf.toString("latin1"), /%%EOF/);
  assert.match(result.message, /^Saved /);
});

test("the plugin prefers the host HTML-to-PDF helper when it is present", async () => {
  const dir = tempDir();
  let seen = null;
  const ctx = mockCtx(dir, {
    renderHtmlToPdf: async (html, outputPath) => {
      seen = { html, outputPath };
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, buildFallbackPdf(SAMPLE, []));
      return outputPath;
    }
  });
  const result = await runAction("save-current-pdf", {
    ...SAMPLE,
    text: "Hello <b>world</b>"
  }, ctx);
  assert.equal(result.ok, true);
  assert.ok(seen);
  assert.match(seen.html, /Hello &lt;b&gt;world&lt;\/b&gt;/);
  assert.doesNotMatch(seen.html, /<b>world<\/b>/);
  assert.equal(seen.outputPath, result.filePath);
});

test("renderHtmlToPdf uses a sandboxed window and writes the PDF bytes", async () => {
  const dir = tempDir();
  const dest = path.join(dir, "out.pdf");
  const prefs = [];
  class FakeWindow {
    constructor(opts) {
      prefs.push(opts.webPreferences);
      this.webContents = {
        printToPDF: async () => Buffer.from("%PDF-1.4 fake\n%%EOF\n")
      };
    }
    async loadFile(file) {
      this.loaded = fs.readFileSync(file, "utf8");
    }
    isDestroyed() { return false; }
    destroy() { this.destroyed = true; }
  }
  await renderHtmlToPdfWithWindow(FakeWindow, "<html><body>Safe</body></html>", dest);
  assert.equal(prefs[0].nodeIntegration, false);
  assert.equal(prefs[0].javascript, false);
  assert.equal(prefs[0].sandbox, true);
  assert.equal(prefs[0].contextIsolation, true);
  assert.equal(fs.readFileSync(dest, "utf8").startsWith("%PDF-"), true);
});

test("image sniffing accepts jpeg magic bytes", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(sniffImageMime(jpeg), "image/jpeg");
  assert.equal(sniffImageMime(Buffer.from("not-an-image")), "");
});
