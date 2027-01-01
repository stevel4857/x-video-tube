// X Video Tube - background service worker.
// Sets the default (Video Mode ON) on first install and relays the Alt+V shortcut.

const DEFAULTS = { xvtEnabled: true, xvtDefaultApplied: false };

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(DEFAULTS, (s) => {
    if (!s.xvtDefaultApplied) {
      chrome.storage.local.set({ xvtEnabled: true, xvtDefaultApplied: true });
    }
  });
});

if (chrome.commands && chrome.commands.onCommand && typeof chrome.commands.onCommand.addListener === "function") {
  chrome.commands.onCommand.addListener((command) => {
    if (command !== "toggle-video-mode") return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) return;
      chrome.tabs.sendMessage(tab.id, { type: "xvt-command-toggle" }, () => {
        // Ignore "no receiver" errors on non-X tabs.
        void chrome.runtime.lastError;
      });
    });
  });
}
