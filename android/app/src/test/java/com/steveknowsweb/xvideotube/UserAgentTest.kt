package com.steveknowsweb.xvideotube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UserAgentTest {
    @Test
    fun desktopChromeDoesNotLookLikeAWebView() {
        assertTrue(UserAgent.isDesktopShell(UserAgent.DESKTOP))
        assertFalse(UserAgent.DESKTOP.lowercase().contains("android"))
        assertFalse(UserAgent.containsWebViewMarker(UserAgent.DESKTOP))
        val webView = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36"
        assertTrue(UserAgent.containsWebViewMarker(webView))
        assertFalse(UserAgent.isDesktopShell(webView))
        val withWv = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36"
        assertTrue(UserAgent.containsWebViewMarker(withWv))
        assertFalse(UserAgent.CHROME_BRANDS.any { it.name.contains("WebView") })
        assertEquals(false, UserAgent.CHROME_BRANDS.isEmpty())
        assertTrue(UserAgent.CHROME_BRANDS.any { it.name == "Google Chrome" && it.full == UserAgent.CHROME_FULL })
    }
}
