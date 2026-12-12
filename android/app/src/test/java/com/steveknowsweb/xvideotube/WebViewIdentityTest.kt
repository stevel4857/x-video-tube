package com.steveknowsweb.xvideotube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewIdentityTest {
    @Test
    fun clientHintsMatchDesktopChromeAndDoNotSayWebView() {
        val metadata = WebViewIdentity.metadata()
        assertFalse(metadata.isMobile)
        assertEquals(UserAgent.PLATFORM, metadata.platform)
        assertEquals(UserAgent.PLATFORM_VERSION, metadata.platformVersion)
        assertEquals(UserAgent.ARCHITECTURE, metadata.architecture)
        assertEquals("", metadata.model)
        assertEquals(UserAgent.CHROME_FULL, metadata.fullVersion)
        assertEquals(UserAgent.BITNESS, metadata.bitness)
        assertFalse(metadata.isWow64)
        val brands = metadata.brandVersionList.map { it.brand }
        assertEquals(listOf("Chromium", "Google Chrome", "Not_A Brand"), brands)
        assertTrue(brands.none { it.contains("WebView") })
        assertTrue(UserAgent.isDesktopShell(UserAgent.DESKTOP))
        assertFalse(UserAgent.containsWebViewMarker(UserAgent.DESKTOP))
    }
}
