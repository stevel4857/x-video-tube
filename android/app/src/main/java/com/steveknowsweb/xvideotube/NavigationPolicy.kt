package com.steveknowsweb.xvideotube

import java.net.URI

/**
 * Which URLs stay inside the WebView. Mirrors desktop/lib/navigation.js:
 * X, Twitter, t.co, and Google/Apple sign-in stay in the app. Other http(s)
 * links open in the system browser. Non-http URLs are dropped.
 *
 * The content script is injected only on https://x.com and https://twitter.com,
 * matching the extension manifest. Subdomains such as mobile.twitter.com stay
 * in the app but do not get content.js.
 */
object NavigationPolicy {
    const val START_URL = "https://x.com"
    const val HOME_URL = "https://x.com/home"
    const val TIP_URL = "https://buy.stripe.com/eVq3cw2gr7jVcQ1d1xaIM00"
    const val GITHUB_URL = "https://github.com/stevel4857/x-video-tube"

    private val CONTENT_HOSTS = setOf("x.com", "twitter.com")
    private val AUTH_HOSTS = setOf(
        "accounts.google.com",
        "accounts.youtube.com",
        "appleid.apple.com",
        "idmsa.apple.com",
        "gsa.apple.com"
    )

    enum class Decision { ALLOW, EXTERNAL, IGNORE }
    enum class WindowOpen { AUTH_POPUP, MAIN_WINDOW, EXTERNAL, DENY }

    fun hostnameOf(url: String?): String {
        if (url.isNullOrBlank()) return ""
        return try {
            URI(url).host?.lowercase()?.trimEnd('.') ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    fun isXHost(hostname: String?): Boolean {
        val host = hostname?.lowercase()?.trimEnd('.').orEmpty()
        return host == "x.com" || host.endsWith(".x.com") ||
            host == "twitter.com" || host.endsWith(".twitter.com")
    }

    fun isContentScriptUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        return try {
            val uri = URI(url)
            uri.scheme.equals("https", ignoreCase = true) &&
                CONTENT_HOSTS.contains(uri.host?.lowercase()?.trimEnd('.').orEmpty())
        } catch (_: Exception) {
            false
        }
    }

    fun isAuthHost(hostname: String?): Boolean {
        return AUTH_HOSTS.contains(hostname?.lowercase()?.trimEnd('.').orEmpty())
    }

    fun isAuthUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase()
            (scheme == "https" || scheme == "http") && isAuthHost(uri.host)
        } catch (_: Exception) {
            false
        }
    }

    fun isBlankUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return true
        return url == "about:blank" || url == "about:blank#blocked"
    }

    fun isInAppUrl(url: String?): Boolean {
        if (isBlankUrl(url)) return true
        return try {
            val uri = URI(url!!)
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme != "https" && scheme != "http") return false
            val host = uri.host?.lowercase()?.trimEnd('.').orEmpty()
            isXHost(host) || host == "t.co" || isAuthHost(host)
        } catch (_: Exception) {
            false
        }
    }

    fun decideNavigation(url: String?): Decision {
        if (isInAppUrl(url)) return Decision.ALLOW
        return try {
            val scheme = URI(url).scheme?.lowercase()
            if (scheme == "https" || scheme == "http") Decision.EXTERNAL else Decision.IGNORE
        } catch (_: Exception) {
            Decision.IGNORE
        }
    }

    fun decideWindowOpen(url: String?): WindowOpen {
        if (isBlankUrl(url) || isAuthUrl(url)) return WindowOpen.AUTH_POPUP
        if (isInAppUrl(url)) return WindowOpen.MAIN_WINDOW
        return when (decideNavigation(url)) {
            Decision.EXTERNAL -> WindowOpen.EXTERNAL
            else -> WindowOpen.DENY
        }
    }

    /** An OAuth popup that has landed on X should hand the session to the main WebView. */
    fun shouldReturnAuthToMain(url: String?): Boolean {
        return isXHost(hostnameOf(url))
    }
}
