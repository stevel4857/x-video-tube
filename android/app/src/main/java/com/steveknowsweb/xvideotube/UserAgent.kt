package com.steveknowsweb.xvideotube

/**
 * Chrome for Android, taken from this WebView's own default user agent.
 *
 * A stock WebView UA contains "; wv" and "Version/4.0". X treats those as an
 * embedded browser. Stripping just those tokens leaves the phone or tablet's
 * real Android version, device, and Chrome version in place, so the User-Agent
 * header matches the device that actually loaded the page.
 */
object UserAgent {
    private val VERSION_TOKEN = Regex("""Version/[\d.]+ """)

    fun chromeMobile(webViewDefault: String?): String {
        val raw = webViewDefault?.trim().orEmpty()
        if (raw.isEmpty()) return ""
        return raw
            .replace("; wv)", ")")
            .replace(";wv)", ")")
            .replace(VERSION_TOKEN, "")
    }

    /** True for the tokens Google and X use to recognize an embedded WebView. */
    fun containsWebViewMarker(ua: String): Boolean {
        val lower = ua.lowercase()
        return lower.contains("; wv") || lower.contains(";wv") || Regex("""\bversion/\d""").containsMatchIn(lower)
    }

    fun isAndroidChrome(ua: String): Boolean {
        val lower = ua.lowercase()
        return lower.contains("linux; android") &&
            lower.contains("chrome/") &&
            !lower.contains("windows") &&
            !containsWebViewMarker(lower)
    }
}
