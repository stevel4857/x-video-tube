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
        assertEquals(NavigationPolicy.Decision.EXTERNAL, NavigationPolicy.decideNavigation(external))
        assertEquals(NavigationPolicy.WindowOpen.EXTERNAL, NavigationPolicy.decideWindowOpen(external))

        assertEquals(NavigationPolicy.Decision.IGNORE, NavigationPolicy.decideNavigation("intent:#Intent;scheme=android-app;package=com.google.android.gms;end"))
        assertEquals(NavigationPolicy.WindowOpen.DENY, NavigationPolicy.decideWindowOpen("intent:#Intent;scheme=android-app;end"))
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
