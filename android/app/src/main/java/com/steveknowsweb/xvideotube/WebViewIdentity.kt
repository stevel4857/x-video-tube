package com.steveknowsweb.xvideotube

import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature

/**
 * Makes a WebView present one coherent desktop Chrome identity, and stores
 * cookies where sign-in can read them again.
 *
 * [WebSettings.setUserAgentString] only replaces the User-Agent header.
 * Client hints stay on the WebView default ("Android WebView", mobile,
 * Android) unless [UserAgentMetadata] is set. X compares the two and bounces
 * the login screen when they disagree. Google's account page does the same
 * when the brand list still says WebView.
 */
object WebViewIdentity {
    fun apply(settings: WebSettings) {
        settings.userAgentString = UserAgent.DESKTOP
        if (WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) {
            try {
                WebSettingsCompat.setUserAgentMetadata(settings, metadata())
            } catch (_: RuntimeException) {
                // The feature check can still race a WebView upgrade.
            }
        }
        // The origin-trial that honored this list has ended, so current
        // WebView builds still attach X-Requested-With. Calling it is
        // harmless where the trial is gone and correct where it is not.
        // X's bounce is the client-hint brand, which metadata() covers.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            try {
                @Suppress("DEPRECATION")
                WebSettingsCompat.setRequestedWithHeaderOriginAllowList(settings, emptySet())
            } catch (_: RuntimeException) {
                // Same race as above. Login does not depend on this call.
            }
        }
    }

    fun metadata(): UserAgentMetadata {
        val brands = UserAgent.CHROME_BRANDS.map { brand ->
            UserAgentMetadata.BrandVersion.Builder()
                .setBrand(brand.name)
                .setMajorVersion(brand.major)
                .setFullVersion(brand.full)
                .build()
        }
        return UserAgentMetadata.Builder()
            .setBrandVersionList(brands)
            .setFullVersion(UserAgent.CHROME_FULL)
            .setPlatform(UserAgent.PLATFORM)
            .setPlatformVersion(UserAgent.PLATFORM_VERSION)
            .setArchitecture(UserAgent.ARCHITECTURE)
            .setModel("")
            .setMobile(false)
            .setBitness(UserAgent.BITNESS)
            .setWow64(false)
            .build()
    }

    /** First-party and third-party cookies, on this WebView. Popups need their own call. */
    fun acceptCookies(target: WebView) {
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(target, true)
    }
}
