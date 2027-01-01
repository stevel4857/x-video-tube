const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { manifestsToTry, shellManifest } = require("./extension");
const { materialize, RUNTIME_FILES } = require("./extension-loader");

test("load attempts keep content scripts and do not mutate the original manifest", () => {
  const original = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
  const snapshot = JSON.stringify(original);
  const attempts = manifestsToTry(original);

  assert.equal(attempts[0].name, "manifest");
  assert.equal(attempts[0].manifest.version, "1.8.20");
  assert.equal(attempts[0].manifest.name, "MorphX: Watch, Read & Mosaic Views for X");
  assert.equal(attempts[0].manifest.description, "Give x.com a whole new look with Watch (video grid), Read (clean threads), and Mosaic (photo wall). Free, open source.");
  assert.equal(attempts[0].manifest.manifest_version, 3);
  assert.deepEqual(attempts[0].manifest.content_scripts[0].js, ["app-cover.js"]);
  assert.equal(attempts[0].manifest.content_scripts[0].run_at, "document_start");
  assert.deepEqual(attempts[0].manifest.content_scripts[1].js, ["page-graphql.js"]);
  assert.equal(attempts[0].manifest.content_scripts[1].run_at, "document_start");
  assert.equal(attempts[0].manifest.content_scripts[1].world, "MAIN");
  assert.deepEqual(attempts[0].manifest.content_scripts[2].js, ["content.js"]);
  assert.deepEqual(attempts[0].manifest.content_scripts[2].css, ["content.css"]);
  assert.equal(attempts[0].manifest.content_scripts[2].run_at, "document_idle");
  assert.ok(attempts[0].manifest.commands);
  assert.ok(attempts[0].manifest.action);

  assert.equal(attempts[1].manifest.commands, undefined);
  assert.equal(attempts[1].manifest.action, undefined);
  assert.ok(attempts[1].manifest.background);
  assert.deepEqual(attempts[1].manifest.content_scripts, original.content_scripts);

  assert.equal(attempts[2].manifest.background, undefined);
  assert.deepEqual(attempts[2].manifest.content_scripts[0].js, ["app-cover.js"]);
  assert.deepEqual(attempts[2].manifest.content_scripts[1].js, ["page-graphql.js"]);
  assert.deepEqual(attempts[2].manifest.content_scripts[2].js, ["content.js"]);

  assert.equal(JSON.stringify(original), snapshot);
});

function loadNativePost() {
  const content = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");
  const start = content.indexOf("/* NATIVE_POST_START */");
  const end = content.indexOf("/* NATIVE_POST_END */");
  assert.ok(start !== -1 && end > start, "native post policy block missing");
  const body = content.slice(start + "/* NATIVE_POST_START */".length, end);
  return new Function(
    body + "\nreturn { openOnXUrl, statusIdFromHref, nativePostQuery, nativePostRecordFresh, nativePostBypassPlan, nativePostResumePlan, SS_NATIVE_POST, NATIVE_POST_TTL_MS };"
  )();
}

function loadMosaicPin() {
  const content = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");
  const readStart = content.indexOf("/* READ_MODE_START */");
  const readEnd = content.indexOf("/* READ_MODE_END */");
  const start = content.indexOf("/* MOSAIC_MODE_START */");
  const end = content.indexOf("/* MOSAIC_MODE_END */");
  assert.ok(readStart !== -1 && readEnd > readStart, "read mode policy block missing");
  assert.ok(start !== -1 && end > start, "mosaic mode policy block missing");
  const body = content.slice(readStart + "/* READ_MODE_START */".length, readEnd) + content.slice(start + "/* MOSAIC_MODE_START */".length, end);
  return new Function(body + "\nreturn { snapshotMosaicPin, mosaicStatusUrl };")();
}

test("the desktop extension copy includes the GraphQL observer", () => {
  assert.equal(RUNTIME_FILES.includes("page-graphql.js"), true);
  const original = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
  const dir = materialize(path.join(__dirname, "..", ".."), shellManifest(original));
  assert.equal(fs.existsSync(path.join(dir, "page-graphql.js")), true);
  const copied = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  assert.deepEqual(copied.content_scripts[1].js, ["page-graphql.js"]);
});

test("the shell copy drops content scripts and leaves the repo manifest alone", () => {
  const original = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
  const snapshot = JSON.stringify(original);
  const shell = shellManifest(original);
  assert.equal(shell.content_scripts.length, 2);
  assert.deepEqual(shell.content_scripts[0].js, ["app-cover.js"]);
  assert.deepEqual(shell.content_scripts[1].js, ["page-graphql.js"]);
  assert.equal(shell.content_scripts[1].world, "MAIN");
  assert.equal(shell.content_scripts[0].run_at, "document_start");
  assert.equal(shell.content_scripts[0].css, undefined);
  assert.equal(shell.version, "1.8.20");
  assert.deepEqual(original.content_scripts[0].js, ["app-cover.js"]);
  assert.deepEqual(original.content_scripts[1].js, ["page-graphql.js"]);
  assert.deepEqual(original.content_scripts[2].js, ["content.js"]);
  assert.equal(JSON.stringify(original), snapshot);
});

const nativePost = loadNativePost();
const mosaicPin = loadMosaicPin();
const contentSource = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");
const coverSource = fs.readFileSync(path.join(__dirname, "..", "..", "app-cover.js"), "utf8");

test("openOnXUrl marks X links as native and leaves other URLs alone", () => {
  assert.equal(nativePost.openOnXUrl("https://x.com/ada/status/111"), "https://x.com/ada/status/111?xvt=native");
  assert.equal(
    nativePost.openOnXUrl("https://x.com/ada/status/111?s=20"),
    "https://x.com/ada/status/111?s=20&xvt=native"
  );
  assert.equal(
    nativePost.openOnXUrl("https://twitter.com/ada/status/111?foo=1&xvt=theater#reply"),
    "https://twitter.com/ada/status/111?foo=1&xvt=native#reply"
  );
  assert.equal(
    nativePost.openOnXUrl("https://x.com/i/status/111#photo"),
    "https://x.com/i/status/111?xvt=native#photo"
  );
  assert.equal(
    nativePost.openOnXUrl("https://x.com/compose/post?in_reply_to=111&text=hi"),
    "https://x.com/compose/post?in_reply_to=111&text=hi&xvt=native"
  );
  assert.equal(nativePost.openOnXUrl("https://example.com/ada/status/111"), "https://example.com/ada/status/111");
  assert.equal(nativePost.openOnXUrl("https://github.com/stevel4857/x-video-tube"), "https://github.com/stevel4857/x-video-tube");
  assert.equal(nativePost.statusIdFromHref("https://x.com/ada/status/111?xvt=native"), "111");
  assert.equal(nativePost.SS_NATIVE_POST, "xvt:nativePost");
});

test("snapshotMosaicPin prefers a handle URL over /i/status/ when the handle is known", () => {
  const image = "https://pbs.twimg.com/media/one.jpg";
  const missing = mosaicPin.snapshotMosaicPin({ id: "111", image: image, handle: "@ada" });
  assert.equal(missing.url, "https://x.com/ada/status/111");
  const intent = mosaicPin.snapshotMosaicPin({
    id: "222",
    image: image,
    handle: "bob",
    url: "https://x.com/i/status/222"
  });
  assert.equal(intent.url, "https://x.com/bob/status/222");
  const kept = mosaicPin.snapshotMosaicPin({
    id: "333",
    image: image,
    handle: "@cara",
    url: "https://x.com/cara/status/333"
  });
  assert.equal(kept.url, "https://x.com/cara/status/333");
  const fallback = mosaicPin.snapshotMosaicPin({ id: "444", image: image });
  assert.equal(fallback.url, "https://x.com/i/status/444");
});

test("native post bypass follows xvt=native or a short-lived session record", () => {
  const now = 1_000_000;
  assert.equal(nativePost.nativePostQuery("?xvt=native"), true);
  assert.equal(nativePost.nativePostQuery("?s=20&xvt=native"), true);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "?xvt=native",
    statusId: "111",
    now: now
  }), true);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "",
    statusId: "111",
    record: { id: "111", at: now - 500 },
    now: now
  }), true);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "",
    statusId: "111",
    record: { id: "222", at: now - 500 },
    now: now
  }), false);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "",
    statusId: "111",
    record: { id: "111", at: now - nativePost.NATIVE_POST_TTL_MS - 1 },
    now: now
  }), false);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "?xvt=theater",
    statusId: "111",
    now: now
  }), false);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "?xvt=native",
    statusId: "",
    now: now
  }), true);
  assert.equal(nativePost.nativePostBypassPlan({
    search: "",
    statusId: "",
    popupWindow: true,
    now: now
  }), true);
  assert.equal(nativePost.nativePostRecordFresh({ id: "111", at: now }, "111", now), true);
});

test("returning from a native post keeps the saved MorphX preference on", () => {
  const resume = nativePost.nativePostResumePlan(true);
  assert.equal(resume.clearBypass, true);
  assert.equal(resume.keepEnabled, true);
  assert.equal(resume.persistEnabledOff, false);
  assert.equal(nativePost.nativePostResumePlan(false).keepEnabled, false);
  assert.match(contentSource, /if \(nativePostBypass\(\)\) return false;/);
  assert.match(contentSource, /fab\.classList\.toggle\("xvt-visible", !openOnXPopupWindow\(\) && \(bypass \|\| \(!enabled && allowed\)\)\)/);
  assert.match(contentSource, /if \(openOnXPopupWindow\(\) \|\| nativePostQuery\(location\.search\)\) return;/);
  assert.match(contentSource, /const href = openOnXUrl\(url \|\| ""\);/);
  assert.match(contentSource, /if \(nativePostBypass\(\)\) clearNativePostBypass\(\);/);
  assert.match(contentSource, /ssSet\(SS_NATIVE_POST, record\)/);
  assert.doesNotMatch(contentSource, /nativePostBypass[\s\S]{0,200}xvtEnabled:\s*false/);
  assert.match(contentSource, /bindOpenOnXLink\(open, pin\.url\)/);
  assert.match(contentSource, /class: "xvt-read-open"/);
  assert.match(contentSource, /bindOpenOnXLink\(open, post\.url \|\| \("https:\/\/x\.com\/i\/status\/" \+ post\.id\)\)/);
  assert.match(contentSource, /bindOpenOnXLink\(link, row\.url\)/);
  assert.match(contentSource, /commentsReplyBtn\.href = href/);
  assert.match(coverSource, /xvt=native/);
  assert.match(coverSource, /xvt:nativePost/);
  assert.match(coverSource, /window\.name === "xvt-open-on-x"/);
  assert.match(contentSource, /https:\/\/api\.x\.com\/graphql\//);
  assert.match(contentSource, /https:\/\/x\.com\/i\/api\/graphql\//);
  assert.match(contentSource, /last\.httpStatus !== 404/);
});
