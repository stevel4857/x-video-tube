package com.steveknowsweb.xvideotube

/**
 * Desktop Chrome UA. X's web app picks a layout from the user agent, and
 * content.js is written for the desktop DOM (the same page the extension and
 * the desktop app use). A WebView's default UA contains "Android" and "wv",
 * which makes X serve a different page.
 */
object UserAgent {
    const val DESKTOP: String =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"

    fun isDesktopShell(ua: String): Boolean {
        val lower = ua.lowercase()
        return lower.contains("chrome/") &&
            lower.contains("windows nt") &&
            !lower.contains("android") &&
            !lower.contains("wv")
    }
}
