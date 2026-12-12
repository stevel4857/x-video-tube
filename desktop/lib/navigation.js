// URL policy for the desktop shell.
// X, Twitter, and the Google/Apple sign-in hosts stay inside the app.
// Everything else http(s) opens in the system browser. Non-http URLs are ignored.

const HOME_URL = "https://x.com/home";
const TIP_URL = "https://buy.stripe.com/eVq3cw2gr7jVcQ1d1xaIM00";
const GITHUB_URL = "https://github.com/stevel4857/x-video-tube";

// Exact hosts the extension content script is allowed to run on (manifest matches).
const CONTENT_SCRIPT_HOSTS = new Set(["x.com", "twitter.com"]);

// Top-level navigations that are part of signing in to X.
const AUTH_HOSTS = new Set([
  "accounts.google.com",
  "accounts.youtube.com",
  "appleid.apple.com",
  "idmsa.apple.com",
  "gsa.apple.com"
]);

function hostnameOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

function isXHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com");
}

function isContentScriptUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    return CONTENT_SCRIPT_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAuthHost(hostname) {
  return AUTH_HOSTS.has(String(hostname || "").toLowerCase().replace(/\.$/, ""));
}

function isAuthUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return isAuthHost(u.hostname);
  } catch {
    return false;
  }
}

function isBlankUrl(url) {
  if (!url) return true;
  return url === "about:blank" || url === "about:blank#blocked";
}

function isInAppUrl(url) {
  if (isBlankUrl(url)) return true;
  try {
    const u = new URL(url);
    if (u.protocol === "chrome-extension:") return true;
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    if (isXHost(host) || host === "t.co" || isAuthHost(host)) return true;
    return false;
  } catch {
    return false;
  }
}

// will-navigate / will-redirect: allow, open externally, or drop.
function decideNavigation(url) {
  if (isInAppUrl(url)) return "allow";
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "http:") return "external";
  } catch { /* ignore */ }
  return "ignore";
}

// window.open / target=_blank.
// auth-popup: Google/Apple (or about:blank, which those flows open first)
// x-window: an in-app window for an X/Twitter/t.co URL
// external: system browser
// deny: do nothing
function decideWindowOpen(url) {
  if (isBlankUrl(url) || isAuthUrl(url)) return "auth-popup";
  if (isInAppUrl(url)) return "x-window";
  if (decideNavigation(url) === "external") return "external";
  return "deny";
}

// An OAuth popup that has landed back on X should hand the session to the main window.
function shouldReturnAuthToMain(url) {
  const host = hostnameOf(url);
  return !!host && isXHost(host);
}

module.exports = {
  HOME_URL,
  TIP_URL,
  GITHUB_URL,
  CONTENT_SCRIPT_HOSTS,
  AUTH_HOSTS,
  hostnameOf,
  isXHost,
  isContentScriptUrl,
  isAuthHost,
  isAuthUrl,
  isBlankUrl,
  isInAppUrl,
  decideNavigation,
  decideWindowOpen,
  shouldReturnAuthToMain
};
