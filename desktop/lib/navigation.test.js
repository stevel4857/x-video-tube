const test = require("node:test");
const assert = require("node:assert/strict");
const nav = require("./navigation");

test("keeps X, Twitter, and sign-in hosts inside the app", () => {
  const inside = [
    "https://x.com/home",
    "https://x.com/i/flow/login",
    "https://twitter.com/home",
    "https://mobile.twitter.com/",
    "http://x.com/home",
    "https://t.co/abc123",
    "https://api.twitter.com/oauth/authenticate",
    "https://api.x.com/oauth/authorize",
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=1",
    "https://accounts.youtube.com/accounts/CheckConnection",
    "https://appleid.apple.com/auth/authorize",
    "https://idmsa.apple.com/appleauth/auth/authorize",
    "https://gsa.apple.com/",
    "about:blank",
    "chrome-extension://abcdefghijklmnop/popup.html"
  ];
  for (const url of inside) {
    assert.equal(nav.decideNavigation(url), "allow", url);
    assert.equal(nav.isInAppUrl(url), true, url);
  }
});

test("opens tip jar, GitHub, and other sites externally", () => {
  const outside = [
    nav.TIP_URL,
    "https://buy.stripe.com/test",
    "https://steveknowsweb.com/",
    "https://www.steveknowsweb.com/about",
    nav.GITHUB_URL,
    "https://github.com/stevel4857/x-video-tube/issues",
    "https://www.google.com/",
    "https://example.com/x.com",
    "https://notx.com/",
    "https://x.com.evil.com/",
    "https://eviltwitter.com/"
  ];
  for (const url of outside) {
    assert.equal(nav.decideNavigation(url), "external", url);
    assert.equal(nav.decideWindowOpen(url), "external", url);
  }
});

test("drops non-http URLs instead of handing them to the system browser", () => {
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "not a url"]) {
    assert.equal(nav.decideNavigation(url), "ignore", url);
    assert.equal(nav.decideWindowOpen(url), "deny", url);
  }
});

test("classifies popups: OAuth, X pages, and blank windows", () => {
  assert.equal(nav.decideWindowOpen("about:blank"), "auth-popup");
  assert.equal(nav.decideWindowOpen(""), "auth-popup");
  assert.equal(nav.decideWindowOpen("https://accounts.google.com/signin"), "auth-popup");
  assert.equal(nav.decideWindowOpen("https://appleid.apple.com/auth/authorize"), "auth-popup");
  assert.equal(nav.decideWindowOpen("https://x.com/ada/status/111"), "x-window");
  assert.equal(nav.decideWindowOpen("https://twitter.com/home"), "x-window");
  assert.equal(nav.decideWindowOpen("https://t.co/xyz"), "x-window");
});

test("content scripts match only https x.com and twitter.com, like the manifest", () => {
  assert.equal(nav.isContentScriptUrl("https://x.com/home"), true);
  assert.equal(nav.isContentScriptUrl("https://twitter.com/i/flow/login"), true);
  assert.equal(nav.isContentScriptUrl("https://mobile.twitter.com/"), false);
  assert.equal(nav.isContentScriptUrl("http://x.com/home"), false);
  assert.equal(nav.isContentScriptUrl("https://accounts.google.com/"), false);
  assert.equal(nav.isContentScriptUrl("https://www.x.com/"), false);
});

test("OAuth popups return to the main window only after they reach X", () => {
  assert.equal(nav.shouldReturnAuthToMain("https://x.com/home"), true);
  assert.equal(nav.shouldReturnAuthToMain("https://twitter.com/"), true);
  assert.equal(nav.shouldReturnAuthToMain("https://mobile.x.com/"), true);
  assert.equal(nav.shouldReturnAuthToMain("https://accounts.google.com/"), false);
  assert.equal(nav.shouldReturnAuthToMain("https://t.co/abc"), false);
  assert.equal(nav.shouldReturnAuthToMain("https://github.com/"), false);
});
