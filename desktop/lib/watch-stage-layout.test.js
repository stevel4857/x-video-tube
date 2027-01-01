const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const root = path.join(__dirname, "..", "..");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844, wrapToolbar: true, wrapActions: true },
  { name: "tablet", width: 768, height: 1024, wrapToolbar: false, wrapActions: true },
  { name: "laptop", width: 1024, height: 768, wrapToolbar: false, wrapActions: true },
  { name: "desktop", width: 1280, height: 800, wrapToolbar: false, wrapActions: true }
];

function mediaBlock(source, query) {
  const start = source.indexOf(query);
  assert.ok(start !== -1, "missing " + query);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + query);
}

test("Watch Stage layout breakpoints cover phone, tablet, laptop, and desktop", () => {
  const actions = mediaBlock(css, "@media (max-width: 1400px)");
  assert.match(actions, /\.xvt-watch-actions \{[\s\S]*flex:\s*1 1 100%/);
  assert.match(actions, /\.xvt-watch-actions \{[\s\S]*flex-wrap:\s*wrap/);
  assert.match(actions, /--xvt-stage-bottom:\s*168px/);
  assert.match(css, /\.xvt-watch-caption \{[\s\S]*max-height:\s*calc\(1\.35em \* 2\)/);
  assert.match(css, /--xvt-stage-bottom:\s*calc\(236px \+ env\(safe-area-inset-bottom/);
  assert.match(css, /#xvt-overlay\.xvt-chrome-open \.xvt-chrome-menus-inner \{[\s\S]*overflow:\s*visible/);

  const phone = mediaBlock(css, "Phone Watch Stage toolbar");
  assert.match(phone, /@media \(max-width: 599px\)/);
  assert.match(phone, /--xvt-stage-top:\s*108px/);
  assert.match(phone, /flex-wrap:\s*wrap/);
  assert.match(phone, /\.xvt-theater-scroll \{ display: contents; \}/);
  assert.match(phone, /\.xvt-sleep-btn/);
  assert.match(phone, /\.xvt-full-btn/);
  assert.match(phone, /\.xvt-comments-btn/);
  assert.match(phone, /\.xvt-tip-heart \{ order: 2;/);
  assert.match(phone, /\.xvt-menu-btn \{ order: 3; \}/);

  for (const viewport of VIEWPORTS) {
    assert.equal(viewport.width <= 1400, viewport.wrapActions, viewport.name + " action wrap");
    assert.equal(viewport.width <= 599, viewport.wrapToolbar, viewport.name + " toolbar wrap");
  }

  assert.match(mobile, /@media \(max-width: 1400px\) \{[\s\S]*\.xvt-watch-actions \{[\s\S]*flex-wrap:\s*wrap/);
  assert.match(mobile, /@media \(max-width: 599px\) \{[\s\S]*--xvt-stage-top:\s*108px/);
  assert.match(mobile, /@media \(max-width: 599px\) \{[\s\S]*\.xvt-theater-scroll \{ display: contents; \}/);
  assert.doesNotMatch(phone, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(actions, /YouTube|Pinterest|TikTok|Reddit/i);
});

function chromePath() {
  for (const candidate of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const found = spawnSync("which", [candidate], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  return "";
}

function fixtureHtml() {
  return `<!doctype html>
<html class="xvt-theater xvt-theater-active">
<head>
<meta charset="utf-8">
<style>${css}</style>
<style>
  html, body { margin: 0; background: #000; }
  [data-xvt-stage-player="1"] { background: #111; }
</style>
</head>
<body>
  <div id="xvt-theater-bar" class="xvt-visible">
    <div class="xvt-theater-scroll">
      <button class="xvt-logo xvt-logo-compact" type="button" aria-label="Home">XV</button>
      <button class="xvt-btn xvt-btn-primary xvt-back-btn" type="button">← Back</button>
      <button class="xvt-theater-title xvt-channel-link" type="button"><span class="xvt-theater-title-text">Theater</span></button>
      <span class="xvt-bar-spacer"></span>
      <button class="xvt-btn xvt-nav-btn" type="button">‹ Prev</button>
      <button class="xvt-btn xvt-nav-btn" type="button">Next ›</button>
      <span class="xvt-queue-pos" hidden></span>
      <button class="xvt-btn xvt-autoplay-btn xvt-active" type="button">Autoplay: ON</button>
      <button class="xvt-btn xvt-sleep-btn" type="button" aria-label="Sleep timer">☾</button>
      <button class="xvt-btn xvt-full-btn" type="button">Fullscreen</button>
      <button class="xvt-btn xvt-comments-btn" type="button">💬<span class="xvt-comments-btn-label">Comments</span></button>
    </div>
    <a class="xvt-tip-heart" href="#tip" aria-label="Leave a tip">♥</a>
    <button class="xvt-menu-btn" type="button" aria-label="Menu">☰</button>
  </div>
  <div data-xvt-stage-player="1"></div>
  <div id="xvt-watch-controls">
    <button class="xvt-watch-ctrl" type="button" aria-label="Pause">Pause</button>
    <button class="xvt-watch-ctrl" type="button" aria-label="Mute">Mute</button>
    <input class="xvt-watch-volume" type="range" min="0" max="1" value="1" aria-label="Volume">
    <input class="xvt-watch-scrub" type="range" min="0" max="10" value="0" aria-label="Seek">
    <span class="xvt-watch-time">0:00 / 0:00</span>
    <button class="xvt-watch-ctrl" type="button" aria-label="Fullscreen">Fullscreen</button>
  </div>
  <div id="xvt-watch-meta" class="xvt-visible">
    <img class="xvt-watch-avatar" alt="">
    <div class="xvt-watch-author"><div class="xvt-watch-name">NASA</div><div class="xvt-watch-handle">@NASA</div></div>
    <div class="xvt-watch-caption-wrap"><div class="xvt-watch-caption">This year was big for exploration and discovery, and we're keeping that momentum. From Artemis III, which will test two commercial lunar landers, to science missions on and off our planet, see what we have planned for 2027 and beyond. A longer caption keeps going so the action buttons must stay fully visible under the clamped text, including Save, Bookmark, and Copy link.</div></div>
    <div class="xvt-watch-actions">
      <button class="xvt-watch-action xvt-watch-like" type="button"><span class="xvt-watch-action-label">Like</span></button>
      <button class="xvt-watch-action xvt-watch-save" type="button"><span class="xvt-watch-action-label">Save</span></button>
      <button class="xvt-watch-action xvt-watch-bookmark" type="button"><span class="xvt-watch-action-label">Bookmark on X</span></button>
      <button class="xvt-watch-action xvt-watch-share" type="button"><span class="xvt-watch-action-label">Copy link</span></button>
    </div>
  </div>
  <script>
    window.measureWatchStage = function () {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const bar = document.getElementById("xvt-theater-bar");
      const meta = document.getElementById("xvt-watch-meta");
      const controls = [...bar.querySelectorAll("button, a, .xvt-queue-pos")].filter((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && rect.width > 0 && rect.height > 0;
      });
      const actions = [...document.querySelectorAll(".xvt-watch-actions .xvt-watch-action")];
      const metaBox = meta.getBoundingClientRect();
      function clipped(el, insideMeta) {
        const rect = el.getBoundingClientRect();
        const outsideViewport = rect.left < -1 || rect.right > vw + 1 || rect.top < -1 || rect.bottom > vh + 1;
        if (!insideMeta) return outsideViewport;
        return outsideViewport || rect.bottom > metaBox.bottom + 1 || rect.top < metaBox.top - 1;
      }
      function overlaps(a, b) {
        const A = a.getBoundingClientRect();
        const B = b.getBoundingClientRect();
        return Math.min(A.right, B.right) - Math.max(A.left, B.left) > 1
          && Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top) > 1;
      }
      const heart = bar.querySelector(".xvt-tip-heart");
      const menu = bar.querySelector(".xvt-menu-btn");
      const autoplay = bar.querySelector(".xvt-autoplay-btn");
      const fullscreen = bar.querySelector(".xvt-full-btn");
      const stageBar = document.getElementById("xvt-watch-controls");
      const stageControls = stageBar ? [...stageBar.querySelectorAll("button, input, .xvt-watch-time")].filter((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && rect.width > 0 && rect.height > 0;
      }) : [];
      return {
        vw, vh,
        barHeight: bar.getBoundingClientRect().height,
        metaHeight: meta.getBoundingClientRect().height,
        clippedControls: controls.filter((el) => clipped(el, false)).map((el) => el.className || el.ariaLabel),
        clippedStageControls: stageControls.filter((el) => clipped(el, false)).map((el) => el.getAttribute("aria-label") || el.className),
        stageControlCount: stageControls.length,
        clippedActions: actions.filter((el) => clipped(el, true)).map((el) => el.textContent.trim()),
        heartMenuOverlap: overlaps(heart, menu),
        autoplayText: (autoplay.innerText || "").replace(/\\s+/g, " ").trim(),
        fullscreenText: ((fullscreen && (fullscreen.innerText || fullscreen.textContent)) || "").replace(/\\s+/g, " ").trim(),
        controlCount: controls.length,
        actionCount: actions.length
      };
    };
  </script>
</body>
</html>`;
}

async function withChrome(run) {
  const bin = chromePath();
  if (!bin) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-watch-layout-"));
  const htmlPath = path.join(dir, "stage.html");
  fs.writeFileSync(htmlPath, fixtureHtml());
  const port = 9300 + Math.floor(Math.random() * 200);
  const chrome = spawn(bin, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--window-size=1280,800",
    "--disable-dev-shm-usage",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dir}/profile`,
    "about:blank"
  ], { stdio: "ignore" });
  try {
    const started = Date.now();
    let version = null;
    while (Date.now() - started < 8000) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (res.ok) {
          version = await res.json();
          break;
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(version, "headless Chrome did not start");
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((target) => target.type === "page");
    assert.ok(page, "headless Chrome page missing");
    return await run({ port, htmlPath, page });
  } finally {
    chrome.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function measureViewport(page, htmlPath, width, height) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
  });
  const send = (method, params = {}) => {
    const thisId = ++id;
    ws.send(JSON.stringify({ id: thisId, method, params }));
    return new Promise((resolve) => pending.set(thisId, resolve));
  };
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  await send("Page.enable");
  await send("Runtime.enable");
  const metrics = { width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height };
  await send("Emulation.setDeviceMetricsOverride", metrics);
  await send("Page.navigate", { url: "file://" + htmlPath });
  await new Promise((resolve) => setTimeout(resolve, 200));
  await send("Emulation.setDeviceMetricsOverride", metrics);
  await send("Runtime.evaluate", { expression: "window.dispatchEvent(new Event('resize'))" });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const result = await send("Runtime.evaluate", {
    expression: "window.measureWatchStage()",
    returnByValue: true
  });
  ws.close();
  return result.result.result.value;
}

test("Watch Stage controls stay on screen at 390, 768, 1024, and 1280", async (t) => {
  const measured = await withChrome(async ({ htmlPath, page }) => {
    const rows = [];
    for (const viewport of VIEWPORTS) {
      rows.push({
        viewport,
        layout: await measureViewport(page, htmlPath, viewport.width, viewport.height)
      });
    }
    return rows;
  });
  if (!measured) {
    t.skip("Chrome is not installed");
    return;
  }
  for (const row of measured) {
    const { viewport, layout } = row;
    assert.equal(layout.vw, viewport.width, viewport.name + " width");
    assert.equal(layout.controlCount >= 8, true, viewport.name + " missing toolbar controls");
    assert.deepEqual(layout.clippedControls, [], viewport.name + " toolbar clipped: " + layout.clippedControls.join(", "));
    assert.equal(layout.stageControlCount >= 5, true, viewport.name + " missing stage controls");
    assert.deepEqual(layout.clippedStageControls, [], viewport.name + " stage controls clipped: " + layout.clippedStageControls.join(", "));
    assert.deepEqual(layout.clippedActions, [], viewport.name + " actions clipped: " + layout.clippedActions.join(", "));
    assert.equal(layout.heartMenuOverlap, false, viewport.name + " heart overlaps menu");
    assert.equal(layout.actionCount, 4);
    if (viewport.wrapToolbar) {
      assert.ok(layout.barHeight >= 96, viewport.name + " toolbar should use two rows");
      assert.match(layout.autoplayText, /Autoplay/);
    } else {
      assert.ok(layout.barHeight <= 64, viewport.name + " toolbar should stay one row");
    }
    if (viewport.wrapActions) {
      assert.ok(layout.metaHeight >= 120, viewport.name + " meta should wrap actions");
    }
    if (viewport.width === 768) assert.match(layout.fullscreenText || "", /Fullscreen/);
  }
  const shortPhone = await withChrome(async ({ htmlPath, page }) => measureViewport(page, htmlPath, 390, 671));
  if (shortPhone) {
    assert.deepEqual(shortPhone.clippedStageControls, [], "390x671 stage controls clipped: " + shortPhone.clippedStageControls.join(", "));
    assert.equal(shortPhone.stageControlCount >= 5, true, "390x671 missing stage controls");
  }
});
