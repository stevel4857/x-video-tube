const test = require("node:test");
const assert = require("node:assert/strict");
const nav = require("./navigation");

test("the composer window sits on top of its parent", () => {
  const plan = nav.composerWindowPlan({ x: 80, y: 40, width: 1440, height: 900 });
  assert.equal(plan.width, 700);
  assert.equal(plan.height, 800);
  assert.equal(plan.x, 80 + 370);
  assert.equal(plan.y, 40 + 50);
  assert.equal(plan.title, "Post video");
  assert.equal(plan.modal, true);
  assert.equal(plan.skipTaskbar, true);
});

test("the composer window closes after a sent post leaves /compose", () => {
  assert.equal(nav.composerIsOpen("https://x.com/compose/post"), true);
  assert.equal(nav.composerWasSent("https://x.com/nasa/status/99", true), true);
  assert.equal(nav.composerWasSent("https://x.com/home", true), true);
  assert.equal(nav.composerWasSent("https://x.com/home", false), false);
  assert.equal(nav.composerWasSent("https://x.com/i/flow/login", true), false);
  assert.equal(nav.composerWasSent("https://x.com/compose/post", true), false);
});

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

test("tip jar is the dedicated X Video Tube Stripe payment link", () => {
  assert.equal(nav.TIP_URL, "https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01");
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

test("logged-out pages and login URLs do not get the grid", () => {
  const guest = "guest_id=v1%3A170000; ct0=csrf; gt=111; personalization_id=abc";
  const guestCookies = [
    { name: "guest_id", value: "v1:170000" },
    { name: "ct0", value: "csrf" },
    { name: "gt", value: "111" }
  ];
  for (const url of ["https://x.com", "https://x.com/", "https://x.com/home", "https://twitter.com/home", "https://x.com/explore"]) {
    assert.equal(nav.shouldInjectContent(url), true, url);
    assert.equal(nav.shouldShowGrid(url, null), false, url);
    assert.equal(nav.shouldShowGrid(url, ""), false, url);
    assert.equal(nav.shouldShowGrid(url, guest), false, url);
    assert.equal(nav.shouldShowGrid(url, guestCookies), false, url);
    assert.equal(nav.hasXSession(guest), false);
    assert.equal(nav.hasXSession(guestCookies), false);
  }
  const session = "ct0=csrf; auth_token=abc123; twid=u%3D44196397";
  for (const url of [
    "https://x.com/i/flow/login",
    "https://x.com/i/flow/signup",
    "https://x.com/login",
    "https://x.com/signup",
    "https://x.com/account/access",
    "https://twitter.com/i/flow/login"
  ]) {
    assert.equal(nav.shouldInjectContent(url), false, url);
    assert.equal(nav.shouldShowGrid(url, session), false, url);
  }
});

test("a signed-in session is auth_token or twid, then the grid can show", () => {
  assert.equal(nav.hasXSession("auth_token=abc123"), true);
  assert.equal(nav.hasXSession("ct0=csrf; auth_token=abc123; guest_id=v1%3A1"), true);
  assert.equal(nav.hasXSession("twid=u%3D44196397"), true);
  assert.equal(nav.hasXSession('twid="u%3D42"'), true);
  assert.equal(nav.hasXSession("twid=u=42"), true);
  assert.equal(nav.hasXSession([{ name: "auth_token", value: "abc123" }]), true);
  assert.equal(nav.hasXSession([{ name: "twid", value: "u%3D99" }]), true);
  assert.equal(nav.hasXSession([{ name: "twid", value: "u=99" }]), true);
  assert.equal(nav.hasXSession(null), false);
  assert.equal(nav.hasXSession("auth_token="), false);
  assert.equal(nav.hasXSession("auth_token=; twid="), false);
  assert.equal(nav.hasXSession("ct0=only-a-guest"), false);
  assert.equal(nav.hasXSession("not_auth_token=abc123"), false);
  assert.equal(nav.hasXSession("twid=u%3D"), false);
  assert.equal(nav.hasXSession("twid=guest"), false);
  assert.equal(nav.hasXSession([{ name: "ct0", value: "only" }]), false);
  assert.equal(nav.cookieValue("auth_token=abc123; twid=u%3D1", "auth_token"), "abc123");
  assert.equal(nav.isLoginPath("/account/accessibility"), false);
  assert.equal(nav.isLoginPath("/i/flow/login"), true);
  assert.equal(nav.isLoginPath("/account/access"), true);
  assert.equal(nav.isLoginPath("/account/login_challenge"), true);
  assert.equal(nav.isLoginPath("/account/verify_password"), true);

  for (const cookies of ["auth_token=abc123", [{ name: "guest_id", value: "v1:1" }, { name: "twid", value: "u%3D99" }]]) {
    assert.equal(nav.shouldShowGrid("https://x.com/home", cookies), true);
    assert.equal(nav.shouldShowGrid("https://x.com/", cookies), true);
    assert.equal(nav.shouldShowGrid("https://twitter.com/explore", cookies), true);
    assert.equal(nav.shouldShowGrid("https://x.com/i/flow/login", cookies), false);
    assert.equal(nav.shouldShowGrid("https://example.com/", cookies), false);
  }
});

test("Open on X URLs stay on the native page and are not injected", () => {
  assert.equal(nav.nativeSurfaceUrl("https://x.com/ada/status/111"), "https://x.com/ada/status/111?xvt=native");
  assert.equal(
    nav.nativeSurfaceUrl("https://x.com/compose/post?in_reply_to=111"),
    "https://x.com/compose/post?in_reply_to=111&xvt=native"
  );
  assert.equal(nav.nativeSurfaceUrl("https://example.com/watch"), "https://example.com/watch");
  assert.equal(nav.isNativeSurfaceUrl("https://x.com/ada/status/111?xvt=native"), true);
  assert.equal(nav.shouldInjectContent("https://x.com/ada/status/111?xvt=native"), false);
  assert.equal(nav.shouldInjectContent("https://x.com/compose/post?xvt=native"), false);
  assert.equal(nav.shouldShowGrid("https://x.com/ada/status/111?xvt=native", "auth_token=abc"), false);
});

test("OAuth popups return to the main window only after they reach X", () => {
  assert.equal(nav.shouldReturnAuthToMain("https://x.com/home"), true);
  assert.equal(nav.shouldReturnAuthToMain("https://twitter.com/"), true);
  assert.equal(nav.shouldReturnAuthToMain("https://mobile.x.com/"), true);
  assert.equal(nav.shouldReturnAuthToMain("https://accounts.google.com/"), false);
  assert.equal(nav.shouldReturnAuthToMain("https://t.co/abc"), false);
  assert.equal(nav.shouldReturnAuthToMain("https://github.com/"), false);
});
