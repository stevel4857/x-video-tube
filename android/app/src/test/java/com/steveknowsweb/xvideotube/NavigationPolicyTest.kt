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
}
