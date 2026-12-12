const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { FALLBACK_SHIM, REMOVE_GRID_SCRIPT } = require("./inject");

test("fallback shim covers the chrome APIs the content script calls", () => {
  assert.match(FALLBACK_SHIM, /storageGet/);
  assert.match(FALLBACK_SHIM, /storageSet/);
  assert.match(FALLBACK_SHIM, /subscribeStorage/);
  assert.match(FALLBACK_SHIM, /chrome\.storage\.onChanged/);
  assert.match(FALLBACK_SHIM, /onMessage/);
  assert.match(FALLBACK_SHIM, /xvtDesktop/);
});

test("remove script clears the grid nodes and the overlay classes", () => {
  const removed = [];
  const classes = [];
  const context = {
    document: {
      documentElement: {
        classList: { remove(...names) { classes.push(...names); } },
        querySelectorAll() {
          return [
            { id: "xvt-overlay", remove() { removed.push("xvt-overlay"); } },
            { id: "xvt-fab", remove() { removed.push("xvt-fab"); } }
          ];
        }
      }
    }
  };
  const had = vm.runInNewContext(REMOVE_GRID_SCRIPT, context);
  assert.equal(had, true);
  assert.deepEqual(removed, ["xvt-fab", "xvt-overlay"]);
  assert.deepEqual(classes, ["xvt-overlay-on", "xvt-theater", "xvt-theater-active"]);
});
