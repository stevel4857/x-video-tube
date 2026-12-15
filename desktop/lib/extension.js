// Manifest load order. Electron supports content_scripts, background, and
// chrome.storage / chrome.runtime, but not chrome.commands or chrome.action.
// Those unsupported keys are warnings on current Electron; if a build rejects
// the manifest outright, later attempts drop them without touching the repo files.

function cloneManifest(manifest) {
  return JSON.parse(JSON.stringify(manifest));
}

// The shell injects content.js itself, and only after X has a session.
// The copy Electron loads therefore does not register content.js, so a
// logged-out login page cannot be covered by the grid. The document-start
// cover script stays: it only hides X when a later navigation is already
// known to be a Video Mode page. The repo manifest is not written.
function shellManifest(original) {
  const manifest = cloneManifest(original);
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  manifest.content_scripts = scripts
    .filter((entry) => entry && entry.run_at === "document_start")
    .map((entry) => {
      const copy = cloneManifest(entry);
      if (Array.isArray(copy.js)) copy.js = copy.js.filter((file) => file !== "content.js");
      delete copy.css;
      return copy;
    })
    .filter((entry) => Array.isArray(entry.js) && entry.js.length > 0);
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
