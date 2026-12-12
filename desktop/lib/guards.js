const {
  decideNavigation,
  decideWindowOpen,
  shouldReturnAuthToMain,
  isContentScriptUrl,
  HOME_URL
} = require("./navigation");

const roles = new Map();
const guarded = new WeakSet();

function registerMain(webContents) {
  roles.set(webContents.id, "main");
}

function attachGuards(contents, deps) {
  if (!contents || contents.isDestroyed() || guarded.has(contents)) return;
  if (typeof contents.getType === "function" && contents.getType() !== "window") return;
  guarded.add(contents);

  const onNavigate = (event, url) => {
    if (!url) return;
    const role = roles.get(contents.id) || "unknown";
    if (role === "auth" && shouldReturnAuthToMain(url)) {
      event.preventDefault();
      returnAuthToMain(deps);
      closeContents(contents, deps);
      return;
    }
    const decision = decideNavigation(url);
    if (decision === "allow") return;
    event.preventDefault();
    if (decision === "external") deps.openExternal(url);
  };

  contents.on("will-navigate", onNavigate);
  contents.on("will-redirect", onNavigate);

  contents.on("did-start-navigation", (_event, url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace || !url) return;
    if (!roles.has(contents.id)) {
      const open = decideWindowOpen(url);
      if (open === "auth-popup") roles.set(contents.id, "auth");
      else if (open === "x-window") roles.set(contents.id, "page");
      else roles.set(contents.id, "other");
    }
  });

  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideWindowOpen(url || "about:blank");
    if (decision === "external") {
      deps.openExternal(url);
      return { action: "deny" };
    }
    if (decision === "deny") return { action: "deny" };
    const popup = decision === "auth-popup";
    return {
      action: "allow",
      overrideBrowserWindowOptions: popup ? deps.authWindowOptions() : deps.pageWindowOptions()
    };
  });

  contents.on("will-attach-webview", (event) => event.preventDefault());
}

function closeContents(contents, deps) {
  const win = deps.fromWebContents(contents);
  if (win && !win.isDestroyed()) win.close();
}

function returnAuthToMain(deps) {
  const main = deps.getMainWindow();
  if (!main || main.isDestroyed()) return;
  const current = main.webContents.getURL() || "";
  // Refresh X so the new sign-in cookies apply. If the main window itself is
  // still on the Google or Apple page, leave that navigation alone.
  if (shouldReturnAuthToMain(current) || isContentScriptUrl(current)) main.webContents.reload();
  else if (!current.startsWith("http")) main.loadURL(deps.homeUrl || HOME_URL);
  if (main.isMinimized()) main.restore();
  main.focus();
}

module.exports = { attachGuards, registerMain };
