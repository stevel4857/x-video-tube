package com.steveknowsweb.xvideotube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UserAgentTest {
    private val phone =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A.240205.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36"
    private val phoneExpected =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A.240205.002) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36"

    private val tablet =
        "Mozilla/5.0 (Linux; Android 13; Pixel Tablet Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.7444.171 Safari/537.36"
    private val tabletExpected =
        "Mozilla/5.0 (Linux; Android 13; Pixel Tablet Build/TQ3A.230901.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.171 Safari/537.36"

    @Test
    fun stripsWebViewTokensAndKeepsTheDevice() {
        assertEquals(phoneExpected, UserAgent.chromeMobile(phone))
        assertEquals(tabletExpected, UserAgent.chromeMobile(tablet))
        assertTrue(UserAgent.isAndroidChrome(phoneExpected))
        assertTrue(UserAgent.isAndroidChrome(tabletExpected))
        assertFalse(UserAgent.containsWebViewMarker(phoneExpected))
        assertFalse(UserAgent.containsWebViewMarker(tabletExpected))
        assertTrue(phoneExpected.contains("Android 14"))
        assertTrue(phoneExpected.contains("Pixel 8"))
        assertTrue(phoneExpected.contains("Chrome/131.0.6778.135"))
        assertTrue(phoneExpected.contains("Mobile"))
        assertTrue(tabletExpected.contains("Pixel Tablet"))
        assertTrue(tabletExpected.contains("Android 13"))
        assertFalse(tabletExpected.contains(" Mobile"))
        assertFalse(phoneExpected.contains("Windows"))
        assertFalse(tabletExpected.contains("Windows"))
    }

    @Test
    fun reducedWebViewUaBecomesReducedChrome() {
        val reduced =
            "Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.200 Mobile Safari/537.36"
        val expected =
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.200 Mobile Safari/537.36"
        assertEquals(expected, UserAgent.chromeMobile(reduced))
        assertTrue(UserAgent.isAndroidChrome(expected))
    }

    @Test
    fun alreadyCleanChromeUaIsUnchanged() {
        val clean =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36"
        assertEquals(clean, UserAgent.chromeMobile(clean))
        assertEquals(phoneExpected, UserAgent.chromeMobile(UserAgent.chromeMobile(phone)))
        val tight = "Mozilla/5.0 (Linux; Android 14; Pixel 8;wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36"
        assertFalse(UserAgent.containsWebViewMarker(UserAgent.chromeMobile(tight)))
        assertTrue(UserAgent.containsWebViewMarker(phone))
        assertTrue(UserAgent.containsWebViewMarker("Mozilla/5.0 Version/4.0 Chrome/120.0.0.0"))
    }

    @Test
    fun blankUaStaysBlank() {
        assertEquals("", UserAgent.chromeMobile(null))
        assertEquals("", UserAgent.chromeMobile(""))
        assertEquals("", UserAgent.chromeMobile("   "))
    }
}
