package com.steveknowsweb.xvideotube

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UserAgentTest {
    @Test
    fun desktopChromeDoesNotLookLikeAWebView() {
        assertTrue(UserAgent.isDesktopShell(UserAgent.DESKTOP))
        assertFalse(UserAgent.DESKTOP.lowercase().contains("android"))
        assertFalse(UserAgent.DESKTOP.lowercase().contains("wv"))
        val webView = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36"
        assertFalse(UserAgent.isDesktopShell(webView))
    }
}
