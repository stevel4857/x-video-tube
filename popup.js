// X Video Tube - popup: Video Mode toggle + quick video search.
(() => {
  "use strict";
  if (typeof globalThis.chrome === "undefined" && typeof globalThis.browser !== "undefined") {
    globalThis.chrome = globalThis.browser;
  }
  const toggle = document.getElementById("toggle");
  const state = document.getElementById("state");
  const form = document.getElementById("search-form");
  const query = document.getElementById("query");
  const sort = document.getElementById("sort");
  const status = document.getElementById("status");

  function show(enabled) {
    toggle.checked = enabled;
    state.textContent = enabled ? "On" : "Off";
  }

  chrome.storage.local.get({ xvtEnabled: true }, (s) => show(s.xvtEnabled !== false));

  toggle.addEventListener("change", () => {
    const enabled = toggle.checked;
    chrome.storage.local.set({ xvtEnabled: enabled }, () => show(enabled));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.xvtEnabled) show(changes.xvtEnabled.newValue !== false);
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = query.value.trim();
    const full = q ? `${q} filter:native_video` : "filter:native_video";
    let url = `https://x.com/search?q=${encodeURIComponent(full)}`;
    if (sort.value === "live") url += "&f=live";
    chrome.storage.local.set({ xvtEnabled: true }, () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs && tabs[0];
        if (tab && tab.id && /^https:\/\/(x|twitter)\.com\//.test(tab.url || "")) {
          chrome.tabs.update(tab.id, { url });
        } else {
          chrome.tabs.create({ url });
        }
        window.close();
      });
    });
    status.textContent = "";
  });
})();
