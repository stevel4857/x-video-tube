package com.steveknowsweb.xvideotube

import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder

/**
 * Which URLs stay inside the WebView. Mirrors desktop/lib/navigation.js for
 * X, Twitter, t.co, and Google/Apple sign-in, then adds the hosts X's login
 * actually navigates through on Android.
 *
 * Arkose, FunCaptcha, and the Cloudflare challenge open as top-level
 * navigations or popups. Sending those to the system browser drops the
 * WebView cookie jar, and the login screen comes back. The same is true of
 * the extra Google OAuth hosts that sit between accounts.google.com and x.com.
 *
 * The grid (content.js, content.css, the mobile overrides, and the storage
 * shim) is injected only on https://x.com and https://twitter.com, and not
 * on the login / challenge paths. The shim sets chrome.runtime.id, which
 * X's login treats as a tampered browser.
 *
 * A logged-out visit to https://x.com or https://x.com/home still renders
 * X's login screen on that URL. The grid stays off until CookieManager shows
 * a real session: auth_token, or twid set to a numeric user id. ct0 and
 * guest_id exist for guests too, so they do not count. Login, signup, and
 * account access stay uncovered even when those session cookies are still present.
 *
 * x.com on a phone that has the official X app installed will redirect, or
 * navigate an intent, at com.twitter.android. Those handoffs (Branch links,
 * store listings, twitter://, x://, market://, and intent:// aimed at that
 * package) are ignored. A real tap on an ordinary http(s) link can still
 * open in the browser. A redirect or a script navigation cannot.
 */
object NavigationPolicy {
    const val START_URL = "https://x.com"
    const val HOME_URL = "https://x.com/home"
    const val TIP_URL = "https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01"
    const val GITHUB_URL = "https://github.com/stevel4857/x-video-tube"

    private val CONTENT_HOSTS = setOf("x.com", "twitter.com")

    private val AUTH_EXACT = setOf(
        "accounts.google.com",
        "accounts.youtube.com",
        "myaccount.google.com",
        "oauth2.googleapis.com",
        "apis.google.com",
        "www.googleapis.com",
        "ssl.gstatic.com",
        "www.gstatic.com",
        "appleid.apple.com",
        "idmsa.apple.com",
        "gsa.apple.com",
        "challenges.cloudflare.com"
    )

    /** Apex and any subdomain. cloudflare.com itself stays external. */
    private val AUTH_SUFFIXES = listOf(
        "arkoselabs.com",
        "funcaptcha.com",
        "recaptcha.net",
        "hcaptcha.com"
    )

    private const val X_APP_PACKAGE = "com.twitter.android"

    /** Play / App Store listings. Any subdomain counts, the apex does too. */
    private val STORE_HOSTS = listOf(
        "play.google.com",
        "market.android.com",
        "apps.apple.com",
        "itunes.apple.com"
    )

    private val TWID_USER = Regex("""^u=\d+$""")

    private val LOGIN_EXACT = listOf("/login", "/logout", "/signup")

    /** Exact path or that path plus a slash and more. */
    private val LOGIN_TREE = listOf("/i/flow", "/oauth", "/account/access", "/i/oauth")

    /** Prefix, so /account/login_challenge and /account/verify_password match. */
    private val LOGIN_PREFIX = listOf("/account/login", "/account/verify")

    enum class Decision { ALLOW, EXTERNAL, IGNORE }
    enum class WindowOpen { AUTH_POPUP, MAIN_WINDOW, EXTERNAL, DENY }
    enum class PopupRole { AUTH, PAGE }
    enum class Handoff { RELOAD, HOME, NONE }

    fun documentStartOrigins(): Set<String> = setOf("https://x.com", "https://twitter.com")

    /**
     * JS condition, same paths as [isLoginPath]. The document-start shim uses
     * it because origin rules cannot exclude a path.
     */
    fun loginGuardJs(): String {
        val exact = LOGIN_EXACT.joinToString(" || ") { "path === ${JSONObject.quote(it)}" }
        val tree = LOGIN_TREE.joinToString(" || ") {
            val base = JSONObject.quote(it)
            val child = JSONObject.quote("$it/")
            "(path === $base || path.indexOf($child) === 0)"
        }
        val prefix = LOGIN_PREFIX.joinToString(" || ") { "path.indexOf(${JSONObject.quote(it)}) === 0" }
        return "($exact || $tree || $prefix)"
    }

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

    fun isLoginPath(path: String?): Boolean {
        val normalized = normalizePath(path) ?: return false
        if (normalized in LOGIN_EXACT) return true
        if (LOGIN_TREE.any { normalized == it || normalized.startsWith("$it/") }) return true
        if (LOGIN_PREFIX.any { normalized.startsWith(it) }) return true
        return false
    }

    /** Grid assets. Login and third-party auth pages are not among them. */
    fun shouldInjectContent(url: String?): Boolean {
        if (!isContentScriptUrl(url)) return false
        val path = try {
            URI(url).path
        } catch (_: Exception) {
            return false
        }
        return !isLoginPath(path)
    }

    /**
     * The grid may cover this page. The URL has to be an ordinary X page, and
     * [cookieHeader] has to be a logged-in X session. [cookieHeader] is the
     * string from CookieManager.getCookie, which includes HttpOnly cookies.
     */
    fun shouldShowGrid(url: String?, cookieHeader: String?): Boolean {
        return shouldInjectContent(url) && hasXSession(cookieHeader)
    }

    /**
     * True when X has issued a logged-in session.
     *
     * auth_token is the HttpOnly session cookie. It is absent for guests and
     * cleared on logout. twid is the logged-in user id, stored as u= followed
     * by digits (often percent-encoded). Either one is enough, so a session
     * that has only one of them still gets the grid. ct0, guest_id, and gt
     * are set for logged-out visitors and are ignored.
     */
    fun hasXSession(cookieHeader: String?): Boolean {
        val auth = cookieValue(cookieHeader, "auth_token")
        if (!auth.isNullOrBlank()) return true
        val twid = decodeCookie(cookieValue(cookieHeader, "twid")) ?: return false
        return twid.matches(TWID_USER)
    }

    fun cookieValue(header: String?, name: String): String? {
        if (header.isNullOrBlank()) return null
        val want = name.lowercase()
        for (part in header.split(';')) {
            val piece = part.trim()
            if (piece.isEmpty()) continue
            val eq = piece.indexOf('=')
            if (eq <= 0) continue
            val key = piece.substring(0, eq).trim().lowercase()
            if (key != want) continue
            val value = piece.substring(eq + 1).trim().trim('"')
            return value.ifEmpty { null }
        }
        return null
    }

    fun isAuthHost(hostname: String?): Boolean {
        val host = hostname?.lowercase()?.trimEnd('.').orEmpty()
        if (host.isEmpty()) return false
        if (AUTH_EXACT.contains(host)) return true
        return AUTH_SUFFIXES.any { host == it || host.endsWith(".$it") }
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

    /**
     * intent:// links become the https URL they carry when that URL stays in
     * the app. An intent aimed at [X_APP_PACKAGE] never becomes an external
     * launch: an in-app fallback such as https://x.com is returned so the
     * WebView can load it, and a missing or store fallback is dropped.
     * Any other string is returned unchanged, including blank.
     */
    fun navigationTarget(url: String?): String? {
        if (url == null) return null
        val trimmed = url.trim()
        if (!trimmed.startsWith("intent:", ignoreCase = true)) return url
        return unwrapIntent(trimmed)
    }

    /**
     * Branch, store, and custom-scheme links that Android resolves to the
     * official X app or a store listing. t.co is not one of these.
     */
    fun isAppHandoffUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val trimmed = url.trim()
        if (trimmed.startsWith("intent:", ignoreCase = true)) {
            val params = intentParams(trimmed)
            if (intentTargetsXApp(params)) return true
            val fallback = intentFallback(params)
            if (fallback != null && isHttpUrl(fallback) && isHandoffHost(hostnameOf(fallback))) return true
            val synthesized = httpFromIntent(trimmed, params)
            return synthesized != null && isHandoffHost(hostnameOf(synthesized))
        }
        return try {
            val uri = URI(trimmed)
            when (uri.scheme?.lowercase()) {
                "http", "https" -> isHandoffHost(uri.host)
                "twitter", "x", "market" -> true
                else -> false
            }
        } catch (_: Exception) {
            false
        }
    }

    /**
     * The WebView must load [target] itself. Returning false from
     * shouldOverrideUrlLoading would let it dispatch the original intent://
     * URL, and Android would open com.twitter.android when that app is installed.
     */
    fun shouldLoadRewrittenIntent(raw: String?, target: String?): Boolean {
        if (raw.isNullOrBlank() || target.isNullOrBlank()) return false
        if (!raw.trim().startsWith("intent:", ignoreCase = true)) return false
        if (isAppHandoffUrl(target) || !isInAppUrl(target)) return false
        return raw.trim() != target
    }

    /**
     * True only for a tap on an ordinary http(s) page. Redirects and script
     * navigations are not taps. X, Twitter, t.co, and app-handoff links never
     * qualify, so they cannot be passed to ACTION_VIEW.
     */
    fun shouldOpenExternally(url: String?, hasGesture: Boolean, isRedirect: Boolean): Boolean {
        if (!hasGesture || isRedirect) return false
        return isExternalBrowserUrl(url)
    }

    /**
     * A plain http(s) URL that may be given to ACTION_VIEW. intent:// strings
     * are refused even when they unwrap to an external page, so the package
     * resolver never sees them. x.com and app-handoff hosts are refused too.
     */
    fun isExternalBrowserUrl(url: String?): Boolean {
        if (url.isNullOrBlank() || isAppHandoffUrl(url)) return false
        val trimmed = url.trim()
        if (!isHttpUrl(trimmed)) return false
        if (isHandoffHost(hostnameOf(trimmed)) || isXHost(hostnameOf(trimmed)) || isInAppUrl(trimmed)) return false
        return decideNavigation(trimmed) == Decision.EXTERNAL
    }

    fun decideNavigation(url: String?): Decision {
        if (url == null) return if (isInAppUrl(null)) Decision.ALLOW else Decision.IGNORE
        val target = navigationTarget(url) ?: return Decision.IGNORE
        if (isAppHandoffUrl(target) || isHandoffHost(hostnameOf(target))) return Decision.IGNORE
        if (isInAppUrl(target)) return Decision.ALLOW
        return try {
            val scheme = URI(target).scheme?.lowercase()
            if (scheme == "https" || scheme == "http") Decision.EXTERNAL else Decision.IGNORE
        } catch (_: Exception) {
            Decision.IGNORE
        }
    }

    /**
     * Status permalinks opened from MorphX keep the native X post visible.
     * [xvt=native] tells content.js to leave the overlay off without turning
     * the saved Video Mode preference off. Theater permalinks stay unchanged.
     */
    fun nativePostUrl(url: String?): String? {
        if (url.isNullOrBlank()) return url
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase()
            if (scheme != "https" && scheme != "http") return url
            if (!isXHost(uri.host)) return url
            val path = uri.path ?: return url
            if (!Regex("""(?:^|/)status(?:es)?/\d+(?:/|$)""").containsMatchIn(path)) return url
            val query = uri.query.orEmpty()
            val params = query.split('&').filter { it.isNotEmpty() }
            if (params.any { it == "xvt=theater" || it.startsWith("xvt=theater") }) return url
            if (params.any { it == "xvt=native" }) return url
            val kept = params.filterNot { it == "xvt" || it.startsWith("xvt=") }
            val nextQuery = (kept + "xvt=native").joinToString("&")
            URI(uri.scheme, uri.authority, uri.path, nextQuery, uri.fragment).toString()
        } catch (_: Exception) {
            url
        }
    }

    fun decideWindowOpen(url: String?): WindowOpen {
        if (url != null && url.trim().startsWith("intent:", ignoreCase = true)) {
            val target = navigationTarget(url) ?: return WindowOpen.DENY
            return decideWindowOpen(target)
        }
        if (isBlankUrl(url) || isAuthUrl(url)) return WindowOpen.AUTH_POPUP
        if (isInAppUrl(url)) return WindowOpen.MAIN_WINDOW
        return when (decideNavigation(url)) {
            Decision.EXTERNAL -> WindowOpen.EXTERNAL
            else -> WindowOpen.DENY
        }
    }

    /** Null for about:blank. The first real URL decides auth vs an ordinary page. */
    fun popupRole(url: String?): PopupRole? {
        if (isBlankUrl(url)) return null
        return when (decideWindowOpen(url)) {
            WindowOpen.AUTH_POPUP -> PopupRole.AUTH
            WindowOpen.MAIN_WINDOW -> PopupRole.PAGE
            else -> null
        }
    }

    fun composerIsOpen(url: String?): Boolean {
        val path = try {
            URI(url ?: return false).path ?: "/"
        } catch (_: Exception) {
            return false
        }
        return path == "/compose" || path.startsWith("/compose/")
    }

    /** Close the composer after a sent post leaves it for Home or the new post. Login stays open. */
    fun composerWasSent(url: String?, sawCompose: Boolean): Boolean {
        if (!sawCompose || url.isNullOrBlank()) return false
        val uri = try {
            URI(url)
        } catch (_: Exception) {
            return false
        }
        if (uri.scheme != "https") return false
        val host = uri.host?.lowercase()?.removePrefix("www.") ?: return false
        if (host != "x.com" && host != "twitter.com") return false
        val path = uri.path ?: "/"
        if (path == "/" || path == "/home" || path == "/home/") return true
        return Regex("/status/\\d+(?:/|$)").containsMatchIn(path)
    }

    /** An OAuth popup that has landed on X should hand the session to the main WebView. */
    fun shouldReturnAuthToMain(url: String?): Boolean {
        return isXHost(hostnameOf(url))
    }

    /**
     * After an auth popup has stored the session, reload X in the main WebView.
     * Loading the callback URL a second time spends a one-time code and lands
     * back on the login screen. A main WebView that is already on Google or
     * Apple is left alone. A blank main WebView opens home.
     */
    fun authHandoff(mainUrl: String?): Handoff {
        if (isXHost(hostnameOf(mainUrl))) return Handoff.RELOAD
        if (mainUrl.isNullOrBlank() || !mainUrl.startsWith("http")) return Handoff.HOME
        return Handoff.NONE
    }

    private fun normalizePath(path: String?): String? {
        if (path.isNullOrBlank()) return null
        var value = path.substringBefore('?').substringBefore('#').lowercase()
        if (!value.startsWith("/")) return null
        if (value.length > 1 && value.endsWith("/")) value = value.dropLast(1)
        return value
    }

    private fun unwrapIntent(url: String): String? {
        val params = intentParams(url)
        val fallback = intentFallback(params)
        if (intentTargetsXApp(params)) {
            return firstInApp(fallback, httpFromIntent(url, params))
        }
        if (fallback != null && isHttpUrl(fallback)) {
            if (isHandoffHost(hostnameOf(fallback))) return null
            return fallback
        }
        val synthesized = httpFromIntent(url, params) ?: return null
        if (isHandoffHost(hostnameOf(synthesized))) return null
        return synthesized
    }

    private fun firstInApp(vararg candidates: String?): String? {
        for (candidate in candidates) {
            if (candidate != null && isHttpUrl(candidate) && isInAppUrl(candidate) && !isHandoffHost(hostnameOf(candidate))) {
                return candidate
            }
        }
        return null
    }

    private fun intentTargetsXApp(params: List<String>): Boolean {
        val pkg = intentValue(params, "package=")
        if (pkg.equals(X_APP_PACKAGE, ignoreCase = true)) return true
        val component = intentValue(params, "component=")
        if (component != null && component.lowercase().startsWith(X_APP_PACKAGE)) return true
        return when (intentValue(params, "scheme=")?.lowercase()) {
            "twitter", "x", "market" -> true
            else -> false
        }
    }

    private fun intentParams(url: String): List<String> {
        val marker = url.indexOf("#Intent;")
        if (marker < 0) return emptyList()
        val intentPart = url.substring(marker + "#Intent;".length).substringBefore(";end")
        return intentPart.split(';').map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun intentFallback(params: List<String>): String? {
        return intentValue(params, "S.browser_fallback_url=")?.let { decodeComponent(it) }
    }

    private fun intentValue(params: List<String>, prefix: String): String? {
        return params.firstOrNull { it.startsWith(prefix) }?.removePrefix(prefix)?.takeIf { it.isNotEmpty() }
    }

    private fun httpFromIntent(url: String, params: List<String>): String? {
        val scheme = intentValue(params, "scheme=")?.lowercase()
        if (scheme != "https" && scheme != "http") return null
        val hierarchical = url.substring("intent:".length).substringBefore("#")
        if (!hierarchical.startsWith("//")) return null
        return "$scheme:$hierarchical"
    }

    private fun isHandoffHost(hostname: String?): Boolean {
        val host = hostname?.lowercase()?.trimEnd('.').orEmpty()
        if (host.isEmpty()) return false
        if (host == "app.link" || host.endsWith(".app.link")) return true
        if (host == "bnc.lt" || host.endsWith(".bnc.lt")) return true
        return STORE_HOSTS.any { host == it || host.endsWith(".$it") }
    }

    private fun decodeComponent(value: String): String? {
        return try {
            URLDecoder.decode(value, Charsets.UTF_8.name())
        } catch (_: Exception) {
            null
        }
    }

    private fun decodeCookie(value: String?): String? {
        if (value.isNullOrBlank()) return null
        return decodeComponent(value) ?: value
    }

    private fun isHttpUrl(url: String): Boolean {
        val scheme = url.substringBefore(':').lowercase()
        return scheme == "https" || scheme == "http"
    }
}
