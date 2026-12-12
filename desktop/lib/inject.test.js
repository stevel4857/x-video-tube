const test = require("node:test");
const assert = require("node:assert/strict");
const { FALLBACK_SHIM } = require("./inject");

test("fallback shim covers the chrome APIs the content script calls", () => {
  assert.match(FALLBACK_SHIM, /storageGet/);
  assert.match(FALLBACK_SHIM, /storageSet/);
  assert.match(FALLBACK_SHIM, /subscribeStorage/);
  assert.match(FALLBACK_SHIM, /chrome\.storage\.onChanged/);
  assert.match(FALLBACK_SHIM, /onMessage/);
  assert.match(FALLBACK_SHIM, /xvtDesktop/);
});
