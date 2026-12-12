package com.steveknowsweb.xvideotube

/**
 * Desktop Chrome identity. X's web app picks a layout from the user agent, and
 * content.js is written for the desktop DOM (the same page the extension and
 * the desktop app use).
 *
 * The string alone is not enough. Android WebView still sends client hints
 * (`Sec-CH-UA`, `navigator.userAgentData`) that say "Android WebView", with
 * `sec-ch-ua-mobile: ?1` and `sec-ch-ua-platform: "Android"`. X's login treats
 * that mismatch as an embedded WebView and sends every sign-in method back to
 * the login screen. [WebViewIdentity] overwrites those hints so they describe
 * this same desktop Chrome build. A default WebView UA also contains "; wv"
 * and "Version/4.0"; this string has neither.
 */
object UserAgent {
    const val CHROME_MAJOR: String = "142"
    const val CHROME_FULL: String = "142.0.0.0"

    const val DESKTOP: String =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$CHROME_FULL Safari/537.36"

    data class Brand(val name: String, val major: String, val full: String)

    /** Low-entropy brands a real Chrome sends. "Android WebView" is not one of them. */
    val CHROME_BRANDS: List<Brand> = listOf(
        Brand("Chromium", CHROME_MAJOR, CHROME_FULL),
        Brand("Google Chrome", CHROME_MAJOR, CHROME_FULL),
        Brand("Not_A Brand", "24", "24.0.0.0")
    )

    const val PLATFORM: String = "Windows"
    const val PLATFORM_VERSION: String = "15.0.0"
    const val ARCHITECTURE: String = "x86"
    const val BITNESS: Int = 64

    fun isDesktopShell(ua: String): Boolean {
        val lower = ua.lowercase()
        return lower.contains("chrome/") &&
            lower.contains("windows nt") &&
            !lower.contains("android") &&
            !containsWebViewMarker(lower)
    }

    /** True for the tokens Google and X use to recognize an embedded WebView. */
    fun containsWebViewMarker(ua: String): Boolean {
        val lower = ua.lowercase()
        return lower.contains("; wv") || lower.contains(";wv") || Regex("""\bversion/\d""").containsMatchIn(lower)
    }
}
