package com.steveknowsweb.xvideotube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NavigationPolicyTest {
    @Test
    fun keepsXTwitterAndSignInInsideTheApp() {
        val inside = listOf(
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
            "about:blank"
        )
        for (url in inside) {
            assertEquals(url, NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation(url))
            assertTrue(url, NavigationPolicy.isInAppUrl(url))
        }
    }

    @Test
    fun opensTipJarGitHubAndOtherSitesExternally() {
        val outside = listOf(
            NavigationPolicy.TIP_URL,
            "https://buy.stripe.com/test",
            "https://steveknowsweb.com/",
            "https://www.steveknowsweb.com/about",
            NavigationPolicy.GITHUB_URL,
            "https://github.com/stevel4857/x-video-tube/issues",
            "https://www.google.com/",
            "https://example.com/x.com",
            "https://notx.com/",
            "https://x.com.evil.com/",
            "https://eviltwitter.com/"
        )
        for (url in outside) {
            assertEquals(url, NavigationPolicy.Decision.EXTERNAL, NavigationPolicy.decideNavigation(url))
            assertEquals(url, NavigationPolicy.WindowOpen.EXTERNAL, NavigationPolicy.decideWindowOpen(url))
        }
    }

    @Test
    fun dropsNonHttpUrls() {
        for (url in listOf("javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "not a url")) {
            assertEquals(url, NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation(url))
            assertEquals(url, NavigationPolicy.WindowOpen.DENY, NavigationPolicy.decideWindowOpen(url))
        }
        assertEquals(NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation("chrome-extension://abc/popup.html"))
    }

    @Test
    fun classifiesPopups() {
        assertEquals(NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen("about:blank"))
        assertEquals(NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen(""))
        assertEquals(NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen(null))
        assertEquals(NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen("https://accounts.google.com/signin"))
        assertEquals(NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen("https://appleid.apple.com/auth/authorize"))
        assertEquals(NavigationPolicy.WindowOpen.MAIN_WINDOW, NavigationPolicy.decideWindowOpen("https://x.com/ada/status/111"))
        assertEquals(
            "https://x.com/ada/status/111?xvt=native",
            NavigationPolicy.nativePostUrl("https://x.com/ada/status/111")
        )
        assertEquals(
            "https://x.com/i/status/111?s=20&xvt=native",
            NavigationPolicy.nativePostUrl("https://x.com/i/status/111?s=20")
        )
        assertEquals(
            "https://twitter.com/ada/status/111?xvt=native#top",
            NavigationPolicy.nativePostUrl("https://twitter.com/ada/status/111#top")
        )
        assertEquals(
            "https://x.com/ada/status/111?xvt=native",
            NavigationPolicy.nativePostUrl("https://x.com/ada/status/111?xvt=native")
        )
        assertEquals(
            "https://x.com/ada/status/111?xvt=theater",
            NavigationPolicy.nativePostUrl("https://x.com/ada/status/111?xvt=theater")
        )
        assertEquals("https://x.com/home", NavigationPolicy.nativePostUrl("https://x.com/home"))
        assertEquals("https://example.com/ada/status/111", NavigationPolicy.nativePostUrl("https://example.com/ada/status/111"))
        assertEquals(NavigationPolicy.WindowOpen.MAIN_WINDOW, NavigationPolicy.decideWindowOpen("https://twitter.com/home"))
        assertEquals(NavigationPolicy.WindowOpen.MAIN_WINDOW, NavigationPolicy.decideWindowOpen("https://t.co/xyz"))
    }

    @Test
    fun contentScriptsMatchOnlyHttpsXAndTwitter() {
        assertTrue(NavigationPolicy.isContentScriptUrl("https://x.com/home"))
        assertTrue(NavigationPolicy.isContentScriptUrl("https://twitter.com/i/flow/login"))
        assertFalse(NavigationPolicy.isContentScriptUrl("https://mobile.twitter.com/"))
        assertFalse(NavigationPolicy.isContentScriptUrl("http://x.com/home"))
        assertFalse(NavigationPolicy.isContentScriptUrl("https://accounts.google.com/"))
        assertFalse(NavigationPolicy.isContentScriptUrl("https://www.x.com/"))
        assertEquals(NavigationPolicy.START_URL, "https://x.com")
        assertEquals(NavigationPolicy.HOME_URL, "https://x.com/home")
    }

    @Test
    fun oauthPopupsReturnHomeOnlyAfterTheyReachX() {
        assertTrue(NavigationPolicy.shouldReturnAuthToMain("https://x.com/home"))
        assertTrue(NavigationPolicy.shouldReturnAuthToMain("https://twitter.com/"))
        assertTrue(NavigationPolicy.shouldReturnAuthToMain("https://mobile.x.com/"))
        assertFalse(NavigationPolicy.shouldReturnAuthToMain("https://accounts.google.com/"))
        assertFalse(NavigationPolicy.shouldReturnAuthToMain("https://t.co/abc"))
        assertFalse(NavigationPolicy.shouldReturnAuthToMain("https://github.com/"))
    }

    @Test
    fun loginChallengesAndGoogleOauthHostsStayInTheApp() {
        val inside = listOf(
            "https://myaccount.google.com/security",
            "https://oauth2.googleapis.com/token",
            "https://apis.google.com/js/platform.js",
            "https://www.googleapis.com/oauth2/v2/userinfo",
            "https://ssl.gstatic.com/accounts/o1/logo.png",
            "https://www.gstatic.com/recaptcha/api2/",
            "https://client-api.arkoselabs.com/fc/gt2/public_key",
            "https://iframe.arkoselabs.com/index.html",
            "https://api.funcaptcha.com/fc/gc/",
            "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/",
            "https://www.recaptcha.net/recaptcha/api2/anchor",
            "https://hcaptcha.com/1/api.js",
            "https://newassets.hcaptcha.com/captcha/v1"
        )
        for (url in inside) {
            assertEquals(url, NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation(url))
            assertEquals(url, NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen(url))
            assertFalse(url, NavigationPolicy.shouldInjectContent(url))
        }
    }

    @Test
    fun gridIsNotInjectedOnLoginOrAccountAccess() {
        val blocked = listOf(
            "https://x.com/i/flow/login",
            "https://x.com/i/flow/login?redirect_after_login=%2Fhome",
            "https://x.com/i/flow/signup",
            "https://x.com/i/flow/",
            "https://twitter.com/login",
            "https://twitter.com/login/",
            "https://x.com/logout",
            "https://x.com/signup",
            "https://x.com/account/access",
            "https://x.com/account/access/",
            "https://x.com/account/login_challenge",
            "https://x.com/account/verify_password",
            "https://x.com/i/oauth/authorize",
            "https://x.com/oauth/authenticate",
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://appleid.apple.com/auth/authorize",
            "https://iframe.arkoselabs.com/"
        )
        for (url in blocked) {
            assertFalse(url, NavigationPolicy.shouldInjectContent(url))
        }
        assertTrue(NavigationPolicy.isContentScriptUrl("https://x.com/i/flow/login"))
        assertTrue(NavigationPolicy.shouldInjectContent("https://x.com/home"))
        assertTrue(NavigationPolicy.shouldInjectContent("https://twitter.com/explore"))
        assertTrue(NavigationPolicy.shouldInjectContent("https://x.com/settings/profile"))
        assertTrue(NavigationPolicy.shouldInjectContent("https://x.com/account/accessibility"))
        assertFalse(NavigationPolicy.isLoginPath("/account/accessibility"))
        assertTrue(NavigationPolicy.isLoginPath("/i/flow/login"))
        assertTrue(NavigationPolicy.isLoginPath("/account/access"))
        assertTrue(NavigationPolicy.loginGuardJs().contains("/i/flow/"))
        assertTrue(NavigationPolicy.loginGuardJs().contains("/account/access"))
        assertTrue(NavigationPolicy.loginGuardJs().contains("/login"))
    }

    @Test
    fun composerClosesAfterASentPostLeavesCompose() {
        assertTrue(NavigationPolicy.composerIsOpen("https://x.com/compose/post"))
        assertTrue(NavigationPolicy.composerWasSent("https://x.com/nasa/status/99", true))
        assertTrue(NavigationPolicy.composerWasSent("https://x.com/home", true))
        assertFalse(NavigationPolicy.composerWasSent("https://x.com/home", false))
        assertFalse(NavigationPolicy.composerWasSent("https://x.com/i/flow/login", true))
        assertFalse(NavigationPolicy.composerWasSent("https://x.com/compose/post", true))
    }

    @Test
    fun loggedOutLandingAndLoginScreensStayUncovered() {
        val guest = "guest_id=v1%3A170000; ct0=csrf; gt=111; personalization_id=abc"
        val loggedOutUrls = listOf(
            "https://x.com",
            "https://x.com/",
            "https://x.com/home",
            "https://twitter.com/home",
            "https://x.com/explore"
        )
        for (url in loggedOutUrls) {
            assertTrue(url, NavigationPolicy.shouldInjectContent(url))
            assertFalse(url, NavigationPolicy.shouldShowGrid(url, null))
            assertFalse(url, NavigationPolicy.shouldShowGrid(url, ""))
            assertFalse(url, NavigationPolicy.shouldShowGrid(url, guest))
            assertFalse(url, NavigationPolicy.hasXSession(guest))
        }
        val session = "ct0=csrf; auth_token=abc123; twid=u%3D44196397"
        val loginUrls = listOf(
            "https://x.com/i/flow/login",
            "https://x.com/i/flow/signup",
            "https://x.com/login",
            "https://x.com/signup",
            "https://x.com/account/access",
            "https://twitter.com/i/flow/login"
        )
        for (url in loginUrls) {
            assertFalse(url, NavigationPolicy.shouldInjectContent(url))
            assertFalse(url, NavigationPolicy.shouldShowGrid(url, session))
        }
    }

    @Test
    fun signedInSessionUsesAuthTokenOrTwidAndThenShowsTheGrid() {
        assertTrue(NavigationPolicy.hasXSession("auth_token=abc123"))
        assertTrue(NavigationPolicy.hasXSession("ct0=csrf; auth_token=abc123; guest_id=v1%3A1"))
        assertTrue(NavigationPolicy.hasXSession("twid=u%3D44196397"))
        assertTrue(NavigationPolicy.hasXSession("twid=\"u%3D42\""))
        assertTrue(NavigationPolicy.hasXSession("twid=u=42"))
        assertFalse(NavigationPolicy.hasXSession(null))
        assertFalse(NavigationPolicy.hasXSession("auth_token="))
        assertFalse(NavigationPolicy.hasXSession("auth_token=; twid="))
        assertFalse(NavigationPolicy.hasXSession("ct0=only-a-guest"))
        assertFalse(NavigationPolicy.hasXSession("guest_id=v1%3A1; gt=9"))
        assertFalse(NavigationPolicy.hasXSession("not_auth_token=abc123"))
        assertFalse(NavigationPolicy.hasXSession("twid=u%3D"))
        assertFalse(NavigationPolicy.hasXSession("twid=guest"))
        assertEquals("abc123", NavigationPolicy.cookieValue("auth_token=abc123; twid=u%3D1", "auth_token"))

        val authOnly = "auth_token=abc123"
        val twidOnly = "guest_id=v1%3A1; twid=u%3D99"
        for (cookies in listOf(authOnly, twidOnly)) {
            assertTrue(cookies, NavigationPolicy.shouldShowGrid("https://x.com/home", cookies))
            assertTrue(cookies, NavigationPolicy.shouldShowGrid("https://x.com/", cookies))
            assertTrue(cookies, NavigationPolicy.shouldShowGrid("https://twitter.com/explore", cookies))
            assertFalse(cookies, NavigationPolicy.shouldShowGrid("https://x.com/i/flow/login", cookies))
            assertFalse(cookies, NavigationPolicy.shouldShowGrid("https://example.com/", cookies))
        }
    }

    @Test
    fun googleIntentUrlsStayInsideAsHttps() {
        val intent = "intent://accounts.google.com/o/oauth2/v2/auth?client_id=1#Intent;scheme=https;package=com.google.android.gms;end"
        assertEquals(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=1",
            NavigationPolicy.navigationTarget(intent)
        )
        assertEquals(NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation(intent))
        assertEquals(NavigationPolicy.WindowOpen.AUTH_POPUP, NavigationPolicy.decideWindowOpen(intent))

        val fallback = "intent://ignored.example/path#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Faccounts.google.com%2Fsignin;end"
        assertEquals("https://accounts.google.com/signin", NavigationPolicy.navigationTarget(fallback))
        assertEquals(NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation(fallback))

        val external = "intent://example.com/leave#Intent;scheme=https;end"
        assertEquals("https://example.com/leave", NavigationPolicy.navigationTarget(external))
        assertEquals(NavigationPolicy.Decision.EXTERNAL, NavigationPolicy.decideNavigation(external))
        assertEquals(NavigationPolicy.WindowOpen.EXTERNAL, NavigationPolicy.decideWindowOpen(external))
        assertFalse(NavigationPolicy.isExternalBrowserUrl(external))
        assertFalse(NavigationPolicy.shouldOpenExternally(external, hasGesture = true, isRedirect = false))
        assertTrue(NavigationPolicy.isExternalBrowserUrl("https://example.com/leave"))

        assertEquals(NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation("intent:#Intent;scheme=android-app;package=com.google.android.gms;end"))
        assertEquals(NavigationPolicy.WindowOpen.DENY, NavigationPolicy.decideWindowOpen("intent:#Intent;scheme=android-app;end"))
        assertFalse(NavigationPolicy.isAppHandoffUrl(intent))
        assertTrue(NavigationPolicy.shouldLoadRewrittenIntent(intent, NavigationPolicy.navigationTarget(intent)))
        assertFalse(NavigationPolicy.shouldOpenExternally(intent, hasGesture = true, isRedirect = false))
    }

    @Test
    fun automaticRedirectsStayInTheAppUntilTheUserTaps() {
        val external = "https://example.com/from-script"
        assertEquals(NavigationPolicy.Decision.EXTERNAL, NavigationPolicy.decideNavigation(external))
        assertFalse(NavigationPolicy.shouldOpenExternally(external, hasGesture = false, isRedirect = false))
        assertFalse(NavigationPolicy.shouldOpenExternally(external, hasGesture = false, isRedirect = true))
        assertFalse(NavigationPolicy.shouldOpenExternally(external, hasGesture = true, isRedirect = true))
        assertTrue(NavigationPolicy.shouldOpenExternally(external, hasGesture = true, isRedirect = false))
        assertTrue(NavigationPolicy.shouldOpenExternally(NavigationPolicy.GITHUB_URL, hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.shouldOpenExternally("https://x.com/home", hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.shouldOpenExternally("https://twitter.com/home", hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.shouldOpenExternally("https://mobile.x.com/", hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.shouldOpenExternally("https://t.co/abc", hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.isExternalBrowserUrl("https://x.com/home"))
        assertFalse(NavigationPolicy.isExternalBrowserUrl("https://twitter.com/home"))
        assertTrue(NavigationPolicy.isExternalBrowserUrl(NavigationPolicy.GITHUB_URL))
    }

    @Test
    fun appHandoffLinksNeverLeaveTheApp() {
        val blocked = listOf(
            "https://x.app.link/e/abc",
            "https://twitter.app.link/home",
            "https://foo.app.link/bar",
            "https://app.link/open",
            "https://bnc.lt/xyz",
            "https://get.bnc.lt/xyz",
            "https://play.google.com/store/apps/details?id=com.twitter.android",
            "https://market.android.com/details?id=com.twitter.android",
            "https://apps.apple.com/app/x/id333903271",
            "https://itunes.apple.com/app/id333903271",
            "twitter://user?screen_name=jack",
            "x://user?screen_name=jack",
            "market://details?id=com.twitter.android",
            "intent://home#Intent;scheme=twitter;package=com.twitter.android;end",
            "intent:#Intent;package=com.twitter.android;scheme=x;end"
        )
        for (url in blocked) {
            assertEquals(url, NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation(url))
            assertEquals(url, NavigationPolicy.WindowOpen.DENY, NavigationPolicy.decideWindowOpen(url))
            assertFalse(url, NavigationPolicy.shouldOpenExternally(url, hasGesture = true, isRedirect = false))
            assertFalse(url, NavigationPolicy.isExternalBrowserUrl(url))
            assertTrue(url, NavigationPolicy.isAppHandoffUrl(url))
        }
        assertEquals(NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation("https://t.co/keep"))
        assertFalse(NavigationPolicy.isAppHandoffUrl("https://t.co/keep"))
        assertFalse(NavigationPolicy.isAppHandoffUrl("https://x.com/home"))
        assertFalse(NavigationPolicy.isAppHandoffUrl("https://twitter.com/home"))
    }

    @Test
    fun twitterPackageIntentsLoadXInsideOrAreDropped() {
        val withXFallback = "intent://user?screen_name=jack#Intent;scheme=twitter;package=com.twitter.android;S.browser_fallback_url=https%3A%2F%2Fx.com%2Fjack;end"
        assertEquals("https://x.com/jack", NavigationPolicy.navigationTarget(withXFallback))
        assertEquals(NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation(withXFallback))
        assertEquals(NavigationPolicy.WindowOpen.MAIN_WINDOW, NavigationPolicy.decideWindowOpen(withXFallback))
        assertTrue(NavigationPolicy.shouldLoadRewrittenIntent(withXFallback, NavigationPolicy.navigationTarget(withXFallback)))
        assertTrue(NavigationPolicy.isAppHandoffUrl(withXFallback))
        assertFalse(NavigationPolicy.shouldOpenExternally(withXFallback, hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.isExternalBrowserUrl(withXFallback))
        assertFalse(NavigationPolicy.isExternalBrowserUrl("https://x.com/jack"))

        val noFallback = "intent://timeline#Intent;scheme=twitter;package=com.twitter.android;end"
        assertEquals(null, NavigationPolicy.navigationTarget(noFallback))
        assertEquals(NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation(noFallback))
        assertFalse(NavigationPolicy.shouldOpenExternally(noFallback, hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.shouldLoadRewrittenIntent(noFallback, NavigationPolicy.navigationTarget(noFallback)))

        val httpsBody = "intent://x.com/home#Intent;scheme=https;package=com.twitter.android;end"
        assertEquals("https://x.com/home", NavigationPolicy.navigationTarget(httpsBody))
        assertEquals(NavigationPolicy.Decision.ALLOW, NavigationPolicy.decideNavigation(httpsBody))
        assertTrue(NavigationPolicy.shouldLoadRewrittenIntent(httpsBody, "https://x.com/home"))
        assertFalse(NavigationPolicy.shouldOpenExternally(httpsBody, hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.isExternalBrowserUrl(httpsBody))

        val playFallback = "intent://home#Intent;scheme=twitter;package=com.twitter.android;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.twitter.android;end"
        assertEquals(null, NavigationPolicy.navigationTarget(playFallback))
        assertEquals(NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation(playFallback))
        assertFalse(NavigationPolicy.shouldOpenExternally(playFallback, hasGesture = true, isRedirect = false))
        assertFalse(NavigationPolicy.isExternalBrowserUrl("https://play.google.com/store/apps/details?id=com.twitter.android"))

        val component = "intent://home#Intent;scheme=twitter;component=com.twitter.android/com.twitter.android.StartActivity;end"
        assertEquals(NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation(component))
        assertTrue(NavigationPolicy.isAppHandoffUrl(component))
        assertFalse(NavigationPolicy.shouldOpenExternally(component, hasGesture = true, isRedirect = false))
    }

    @Test
    fun authPopupReloadsXAndDoesNotReloadAnInProgressGooglePage() {
        assertEquals(NavigationPolicy.Handoff.RELOAD, NavigationPolicy.authHandoff("https://x.com/i/flow/login"))
        assertEquals(NavigationPolicy.Handoff.RELOAD, NavigationPolicy.authHandoff("https://twitter.com/home"))
        assertEquals(NavigationPolicy.Handoff.NONE, NavigationPolicy.authHandoff("https://accounts.google.com/o/oauth2/v2/auth"))
        assertEquals(NavigationPolicy.Handoff.HOME, NavigationPolicy.authHandoff("about:blank"))
        assertEquals(NavigationPolicy.Handoff.HOME, NavigationPolicy.authHandoff(null))
        assertEquals(null, NavigationPolicy.popupRole("about:blank"))
        assertEquals(NavigationPolicy.PopupRole.AUTH, NavigationPolicy.popupRole("https://accounts.google.com/signin"))
        assertEquals(NavigationPolicy.PopupRole.AUTH, NavigationPolicy.popupRole("https://client-api.arkoselabs.com/fc"))
        assertEquals(NavigationPolicy.PopupRole.PAGE, NavigationPolicy.popupRole("https://x.com/ada/status/1"))
        val origins = NavigationPolicy.documentStartOrigins()
        assertEquals(setOf("https://x.com", "https://twitter.com"), origins)
        assertTrue(origins.none { it.contains("*") })
    }
}
