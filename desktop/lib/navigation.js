// URL policy for the desktop shell.
// X, Twitter, and the Google/Apple sign-in hosts stay inside the app.
// Everything else http(s) opens in the system browser. Non-http URLs are ignored.
//
// The video grid is injected only on an ordinary https x.com or twitter.com
// page that has a logged-in session. auth_token is the HttpOnly session
// cookie. twid set to u= and a user id counts too. ct0, guest_id, and gt are
// set for guests and do not count. Login, signup, and account-access URLs
// stay uncovered even when a session cookie is still present.

const HOME_URL = "https://x.com/home";
const TIP_URL = "https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01";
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

const LOGIN_EXACT = new Set(["/login", "/logout", "/signup"]);
const LOGIN_TREE = ["/i/flow", "/oauth", "/account/access", "/i/oauth"];
const LOGIN_PREFIX = ["/account/login", "/account/verify"];
const TWID_USER = /^u=\d+$/;

function normalizePath(path) {
  if (!path) return "";
  let value = String(path).split("?")[0].split("#")[0].toLowerCase();
  if (!value.startsWith("/")) return "";
  if (value.length > 1 && value.endsWith("/")) value = value.slice(0, -1);
  return value;
}

function isLoginPath(path) {
  const normalized = normalizePath(path);
  if (!normalized) return false;
  if (LOGIN_EXACT.has(normalized)) return true;
  if (LOGIN_TREE.some((base) => normalized === base || normalized.startsWith(base + "/"))) return true;
  if (LOGIN_PREFIX.some((prefix) => normalized.startsWith(prefix))) return true;
  return false;
}

function isNativeSurfaceUrl(url) {
  try {
    return new URL(url).searchParams.get("xvt") === "native";
  } catch {
    return false;
  }
}

function nativeSurfaceUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return raw;
    if (!isXHost(parsed.hostname)) return raw;
    parsed.searchParams.set("xvt", "native");
    return parsed.toString();
  } catch {
    return raw;
  }
}

function shouldInjectContent(url) {
  if (!isContentScriptUrl(url)) return false;
  if (isNativeSurfaceUrl(url)) return false;
  try {
    return !isLoginPath(new URL(url).pathname);
  } catch {
    return false;
  }
}

function cookieValue(cookies, name) {
  const want = String(name || "").toLowerCase();
  if (!want) return null;
  if (Array.isArray(cookies)) {
    for (const cookie of cookies) {
      if (!cookie || String(cookie.name || "").toLowerCase() !== want) continue;
      const value = String(cookie.value ?? "").trim().replace(/^"|"$/g, "");
      return value || null;
    }
    return null;
  }
  if (typeof cookies !== "string" || !cookies.trim()) return null;
  for (const part of cookies.split(";")) {
    const piece = part.trim();
    const eq = piece.indexOf("=");
    if (eq <= 0) continue;
    if (piece.slice(0, eq).trim().toLowerCase() !== want) continue;
    const value = piece.slice(eq + 1).trim().replace(/^"|"$/g, "");
    return value || null;
  }
  return null;
}

function decodeCookie(value) {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hasXSession(cookies) {
  if (cookieValue(cookies, "auth_token")) return true;
  const twid = decodeCookie(cookieValue(cookies, "twid"));
  return TWID_USER.test(twid);
}

function shouldShowGrid(url, cookies) {
  return shouldInjectContent(url) && hasXSession(cookies);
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
function composerWindowPlan(bounds) {
  const width = 700;
  const height = 800;
  const box = bounds && Number(bounds.width) > 0
    ? bounds
    : { x: 0, y: 0, width: 1280, height: 900 };
  return {
    width: width,
    height: height,
    x: Math.round(Number(box.x) + (Number(box.width) - width) / 2),
    y: Math.round(Number(box.y) + (Number(box.height) - height) / 2),
    title: "Post video",
    modal: true,
    skipTaskbar: true
  };
}

function composerIsOpen(url) {
  try {
    const path = new URL(url).pathname || "/";
    return path === "/compose" || path.startsWith("/compose/");
  } catch {
    return false;
  }
}

function composerWasSent(url, sawCompose) {
  if (!sawCompose) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "x.com" && host !== "twitter.com") return false;
    const path = parsed.pathname || "/";
    if (path === "/" || path === "/home" || path === "/home/") return true;
    return /\/status\/\d+(?:\/|$)/.test(path);
  } catch {
    return false;
  }
}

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
  isLoginPath,
  shouldInjectContent,
  isNativeSurfaceUrl,
  nativeSurfaceUrl,
  cookieValue,
  hasXSession,
  shouldShowGrid,
  isAuthHost,
  isAuthUrl,
  isBlankUrl,
  isInAppUrl,
  decideNavigation,
  decideWindowOpen,
  shouldReturnAuthToMain,
  composerIsOpen,
  composerWasSent,
  composerWindowPlan
};
