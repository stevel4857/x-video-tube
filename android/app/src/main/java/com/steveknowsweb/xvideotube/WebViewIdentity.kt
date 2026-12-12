package com.steveknowsweb.xvideotube

import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature

/**
 * Presents one coherent Chrome-for-Android identity and stores cookies where
 * sign-in can read them again.
 *
 * [WebSettings.setUserAgentString] only replaces the User-Agent header. If that
 * string is no longer the system default and client hints are left unset,
 * WebView drops the high-entropy hints (model, architecture, platform version).
 * X's login then sees a Chrome Android UA beside an empty or Windows hint set
 * and sends the password flow back to the login screen.
 *
 * The hints below are the WebView's own Android values: platform, platform
 * version, architecture, model, bitness, and mobile. The only edit is the
 * brand name "Android WebView", which becomes "Google Chrome" so it matches
 * the UA string. Platform stays Android. Architecture stays the device's.
 */
object WebViewIdentity {
    fun apply(settings: WebSettings) {
        val deviceHints = readDeviceHints(settings)
        val chromeUa = UserAgent.chromeMobile(settings.userAgentString)
        if (chromeUa.isNotEmpty()) settings.userAgentString = chromeUa
        if (deviceHints != null) {
            try {
                WebSettingsCompat.setUserAgentMetadata(settings, chromeAndroidMetadata(deviceHints))
            } catch (_: RuntimeException) {
                // The feature check can still race a WebView upgrade.
            }
        }
        suppressRequestedWithHeader(settings)
    }

    /**
     * Same device as [device]. A WebView brand is renamed to Google Chrome;
     * every other field is copied through.
     */
    fun chromeAndroidMetadata(device: UserAgentMetadata): UserAgentMetadata {
        val brands = device.brandVersionList.map { brand ->
            val name = if (brand.brand.contains("webview", ignoreCase = true)) "Google Chrome" else brand.brand
            UserAgentMetadata.BrandVersion.Builder()
                .setBrand(name)
                .setMajorVersion(brand.majorVersion)
                .setFullVersion(brand.fullVersion)
                .build()
        }
        return UserAgentMetadata.Builder(device)
            .setBrandVersionList(brands)
            .build()
    }

    /**
     * An empty allow-list omits `X-Requested-With` on every origin, so x.com,
     * api.x.com, and accounts.google.com do not receive the app package name.
     */
    fun suppressRequestedWithHeader(settings: WebSettings) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) return
        try {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(settings, emptySet())
        } catch (_: RuntimeException) {
            // Same race as the metadata call. Older WebViews keep the header.
        }
    }

    /** First-party and third-party cookies, on this WebView. Popups need their own call. */
    fun acceptCookies(target: WebView) {
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(target, true)
    }

    private fun readDeviceHints(settings: WebSettings): UserAgentMetadata? {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) return null
        return try {
            WebSettingsCompat.getUserAgentMetadata(settings)
        } catch (_: RuntimeException) {
            null
        }
    }
}
