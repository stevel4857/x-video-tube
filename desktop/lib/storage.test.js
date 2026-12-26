const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { XvtStore } = require("./storage");

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-store-"));
  return path.join(dir, "storage.json");
}

test("get applies defaults and set round-trips through the file", () => {
  const file = tempFile();
  const store = new XvtStore(file);
  assert.deepEqual(store.get({ xvtEnabled: true, xvtAutoplay: true, xvtPinnedChannels: [] }), {
    xvtEnabled: true,
    xvtAutoplay: true,
    xvtPinnedChannels: []
  });

  const changes = store.set({ xvtEnabled: false, xvtPinnedChannels: [{ handle: "ada", name: "Ada", avatar: "" }] });
  assert.equal(changes.xvtEnabled.newValue, false);
  assert.equal(changes.xvtEnabled.oldValue, undefined);
  assert.equal(changes.xvtPinnedChannels.newValue[0].handle, "ada");

  const again = new XvtStore(file);
  assert.deepEqual(again.get({ xvtEnabled: true, xvtAutoplay: true }), {
    xvtEnabled: false,
    xvtAutoplay: true
  });
  assert.equal(again.get({ xvtPinnedChannels: [] }).xvtPinnedChannels[0].handle, "ada");
  assert.equal(again.set({ xvtEnabled: true }).xvtEnabled.oldValue, false);
});

test("user preferences survive a store reload", () => {
  const file = tempFile();
  const store = new XvtStore(file);
  store.set({
    xvtAutoTranslate: false,
    xvtChromeMenus: true,
    xvtViewMode: "read",
    xvtAutoplay: false,
    xvtSleepChoice: "30",
    xvtStudioTab: "analytics"
  });
  const again = new XvtStore(file);
  assert.deepEqual(again.get({
    xvtAutoTranslate: null,
    xvtChromeMenus: null,
    xvtViewMode: null,
    xvtAutoplay: true,
    xvtSleepChoice: "off",
    xvtStudioTab: "content"
  }), {
    xvtAutoTranslate: false,
    xvtChromeMenus: true,
    xvtViewMode: "read",
    xvtAutoplay: false,
    xvtSleepChoice: "30",
    xvtStudioTab: "analytics"
  });
});

test("ignores prototype keys", () => {
  const store = new XvtStore(tempFile());
  const changes = store.set({ ["__proto__"]: { polluted: true }, constructor: "no", xvtEnabled: true });
  assert.deepEqual(Object.keys(changes), ["xvtEnabled"]);
  assert.equal(store.get(null).polluted, undefined);
});
