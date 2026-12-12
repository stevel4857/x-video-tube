// Manifest load order. Electron supports content_scripts, background, and
// chrome.storage / chrome.runtime, but not chrome.commands or chrome.action.
// Those unsupported keys are warnings on current Electron; if a build rejects
// the manifest outright, later attempts drop them without touching the repo files.

function cloneManifest(manifest) {
  return JSON.parse(JSON.stringify(manifest));
}

// The shell injects content.js itself, and only after X has a session.
// The copy Electron loads therefore has no content script, so a logged-out
// login page cannot be covered by the grid. The repo manifest is not written.
function shellManifest(original) {
  const manifest = cloneManifest(original);
  delete manifest.content_scripts;
  return manifest;
}

function manifestsToTry(original) {
  const full = cloneManifest(original);
  const withoutUi = cloneManifest(original);
  delete withoutUi.action;
  delete withoutUi.commands;
  const scriptsOnly = cloneManifest(withoutUi);
  delete scriptsOnly.background;
  return [
    { name: "manifest", manifest: full },
    { name: "without-action-commands", manifest: withoutUi },
    { name: "content-scripts-only", manifest: scriptsOnly }
  ];
}

module.exports = { manifestsToTry, shellManifest };
