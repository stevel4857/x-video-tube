const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { manifestsToTry, shellManifest } = require("./extension");

test("load attempts keep content scripts and do not mutate the original manifest", () => {
  const original = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
  const snapshot = JSON.stringify(original);
  const attempts = manifestsToTry(original);

  assert.equal(attempts[0].name, "manifest");
  assert.equal(attempts[0].manifest.version, "1.6.3");
  assert.equal(attempts[0].manifest.manifest_version, 3);
  assert.deepEqual(attempts[0].manifest.content_scripts[0].js, ["app-cover.js"]);
  assert.equal(attempts[0].manifest.content_scripts[0].run_at, "document_start");
  assert.deepEqual(attempts[0].manifest.content_scripts[1].js, ["content.js"]);
  assert.deepEqual(attempts[0].manifest.content_scripts[1].css, ["content.css"]);
  assert.equal(attempts[0].manifest.content_scripts[1].run_at, "document_idle");
  assert.ok(attempts[0].manifest.commands);
  assert.ok(attempts[0].manifest.action);

  assert.equal(attempts[1].manifest.commands, undefined);
  assert.equal(attempts[1].manifest.action, undefined);
  assert.ok(attempts[1].manifest.background);
  assert.deepEqual(attempts[1].manifest.content_scripts, original.content_scripts);

  assert.equal(attempts[2].manifest.background, undefined);
  assert.deepEqual(attempts[2].manifest.content_scripts[0].js, ["app-cover.js"]);
  assert.deepEqual(attempts[2].manifest.content_scripts[1].js, ["content.js"]);

  assert.equal(JSON.stringify(original), snapshot);
});

test("the shell copy drops content scripts and leaves the repo manifest alone", () => {
  const original = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
  const snapshot = JSON.stringify(original);
  const shell = shellManifest(original);
  assert.equal(shell.content_scripts.length, 1);
  assert.deepEqual(shell.content_scripts[0].js, ["app-cover.js"]);
  assert.equal(shell.content_scripts[0].run_at, "document_start");
  assert.equal(shell.content_scripts[0].css, undefined);
  assert.equal(shell.version, "1.6.3");
  assert.deepEqual(original.content_scripts[0].js, ["app-cover.js"]);
  assert.deepEqual(original.content_scripts[1].js, ["content.js"]);
  assert.equal(JSON.stringify(original), snapshot);
});
