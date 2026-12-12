package com.steveknowsweb.xvideotube

import androidx.webkit.UserAgentMetadata
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewIdentityTest {
    @Test
    fun clientHintsStayOnTheAndroidDeviceAndDropTheWebViewBrand() {
        val device = metadata(
            brands = listOf(
                brand("Chromium", "131", "131.0.6778.135"),
                brand("Android WebView", "131", "131.0.6778.135"),
                brand("Not_A Brand", "24", "24.0.0.0")
            ),
            mobile = true,
            platform = "Android",
            platformVersion = "14.0.0",
            architecture = "arm",
            model = "Pixel 8",
            bitness = 64,
            fullVersion = "131.0.6778.135"
        )
        val hints = WebViewIdentity.chromeAndroidMetadata(device)
        assertEquals("Android", hints.platform)
        assertEquals("14.0.0", hints.platformVersion)
        assertEquals("arm", hints.architecture)
        assertEquals("Pixel 8", hints.model)
        assertEquals("131.0.6778.135", hints.fullVersion)
        assertEquals(64, hints.bitness)
        assertTrue(hints.isMobile)
        assertFalse(hints.isWow64)
        assertEquals(listOf("Chromium", "Google Chrome", "Not_A Brand"), hints.brandVersionList.map { it.brand })
        assertTrue(hints.brandVersionList.none { it.brand.contains("WebView") })
        assertEquals("131.0.6778.135", hints.brandVersionList[1].fullVersion)
        assertFalse(hints.platform.equals("Windows", ignoreCase = true))
        assertFalse(hints.architecture.equals("x86", ignoreCase = true))
    }

    @Test
    fun tabletHintsStayNonMobile() {
        val device = metadata(
            brands = listOf(brand("Android WebView", "142", "142.0.7444.171")),
            mobile = false,
            platform = "Android",
            platformVersion = "13.0.0",
            architecture = "arm64",
            model = "Pixel Tablet",
            bitness = 64,
            fullVersion = "142.0.7444.171"
        )
        val hints = WebViewIdentity.chromeAndroidMetadata(device)
        assertFalse(hints.isMobile)
        assertEquals("Android", hints.platform)
        assertEquals("arm64", hints.architecture)
        assertEquals("Pixel Tablet", hints.model)
        assertEquals("Google Chrome", hints.brandVersionList.single().brand)
        assertEquals("142", hints.brandVersionList.single().majorVersion)
    }

    private fun brand(name: String, major: String, full: String): UserAgentMetadata.BrandVersion {
        return UserAgentMetadata.BrandVersion.Builder()
            .setBrand(name)
            .setMajorVersion(major)
            .setFullVersion(full)
            .build()
    }

    private fun metadata(
        brands: List<UserAgentMetadata.BrandVersion>,
        mobile: Boolean,
        platform: String,
        platformVersion: String,
        architecture: String,
        model: String,
        bitness: Int,
        fullVersion: String
    ): UserAgentMetadata {
        return UserAgentMetadata.Builder()
            .setBrandVersionList(brands)
            .setMobile(mobile)
            .setPlatform(platform)
            .setPlatformVersion(platformVersion)
            .setArchitecture(architecture)
            .setModel(model)
            .setBitness(bitness)
            .setFullVersion(fullVersion)
            .setWow64(false)
            .build()
    }
}
