const test = require("node:test");
const assert = require("node:assert/strict");
const { safeExternalWindowUrl, externalWindowPreferences } = require("./external-window");

test("safeExternalWindowUrl accepts http(s) and rejects script, file, and data URLs", () => {
  assert.equal(safeExternalWindowUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeExternalWindowUrl("http://example.com/a"), "http://example.com/a");
  assert.equal(safeExternalWindowUrl("  https://example.com/a  "), "https://example.com/a");
  assert.equal(safeExternalWindowUrl("javascript:alert(1)"), "");
  assert.equal(safeExternalWindowUrl("JAVASCRIPT:alert(1)"), "");
  assert.equal(safeExternalWindowUrl("file:///tmp/page.html"), "");
  assert.equal(safeExternalWindowUrl("data:text/html,hello"), "");
  assert.equal(safeExternalWindowUrl("about:blank"), "");
});

test("pop-out webPreferences stay sandboxed and isolated", () => {
  const prefs = externalWindowPreferences({ id: "session" });
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(prefs.preload, undefined);
  assert.deepEqual(prefs.session, { id: "session" });
});
