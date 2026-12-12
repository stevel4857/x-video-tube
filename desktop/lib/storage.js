// File-backed chrome.storage.local used only when Electron does not inject the
// extension content script. The real extension path uses Chromium's own storage.

const fs = require("fs");
const path = require("path");

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

class XvtStore {
  constructor(file) {
    this.file = file;
    this.data = {};
    this._load();
  }

  _load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) this.data = parsed;
    } catch {
      this.data = {};
    }
  }

  _save() {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  // Mirrors chrome.storage.local.get: an object argument is a defaults map.
  get(keys) {
    if (keys == null) return clone(this.data);
    if (typeof keys === "string") {
      const out = {};
      if (Object.prototype.hasOwnProperty.call(this.data, keys)) out[keys] = clone(this.data[keys]);
      return out;
    }
    if (Array.isArray(keys)) {
      const out = {};
      for (const key of keys) {
        if (BLOCKED_KEYS.has(key)) continue;
        if (Object.prototype.hasOwnProperty.call(this.data, key)) out[key] = clone(this.data[key]);
      }
      return out;
    }
    if (typeof keys === "object") {
      const out = {};
      for (const [key, fallback] of Object.entries(keys)) {
        if (BLOCKED_KEYS.has(key)) continue;
        out[key] = Object.prototype.hasOwnProperty.call(this.data, key) ? clone(this.data[key]) : clone(fallback);
      }
      return out;
    }
    return {};
  }

  // Returns a chrome.storage.onChanged "changes" object for the local area.
  set(items) {
    const changes = {};
    if (!items || typeof items !== "object" || Array.isArray(items)) return changes;
    let dirty = false;
    for (const [key, value] of Object.entries(items)) {
      if (BLOCKED_KEYS.has(key)) continue;
      const had = Object.prototype.hasOwnProperty.call(this.data, key);
      const oldValue = had ? clone(this.data[key]) : undefined;
      const newValue = clone(value);
      this.data[key] = newValue;
      const change = { newValue };
      if (had) change.oldValue = oldValue;
      changes[key] = change;
      dirty = true;
    }
    if (dirty) this._save();
    return changes;
  }
}

module.exports = { XvtStore };
