// Dedicated pop-out for Watch Stage "Full link" pages.
// Only http(s) URLs are allowed. The window shares the app session so a
// signed-in page can play, and it does not load MorphX's preload.

const EXTERNAL_WINDOW_WIDTH = 1100;
const EXTERNAL_WINDOW_HEIGHT = 760;

function safeExternalWindowUrl(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function externalWindowPreferences(session) {
  const prefs = {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: false,
    backgroundThrottling: false
  };
  if (session) prefs.session = session;
  return prefs;
}

function externalWindowOptions(session) {
  return {
    width: EXTERNAL_WINDOW_WIDTH,
    height: EXTERNAL_WINDOW_HEIGHT,
    minWidth: 640,
    minHeight: 480,
    title: "Full link",
    autoHideMenuBar: false,
    backgroundColor: "#0f0f0f",
    webPreferences: externalWindowPreferences(session)
  };
}

module.exports = {
  EXTERNAL_WINDOW_WIDTH,
  EXTERNAL_WINDOW_HEIGHT,
  safeExternalWindowUrl,
  externalWindowPreferences,
  externalWindowOptions
};
