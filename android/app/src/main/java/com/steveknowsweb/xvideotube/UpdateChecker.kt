package com.steveknowsweb.xvideotube

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI

/**
 * Finds a newer Android APK on the public GitHub Releases list.
 *
 * Desktop tags such as v1.5.0-desktop are ignored unless the release also
 * contains an X-Video-Tube APK. The version comes from the APK file name when
 * it has one, and from the tag otherwise. Network failures stay in [CheckResult.Failed]
 * so a launch check can stay quiet.
 */
object UpdateChecker {
    const val RELEASES_URL = "https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15"
    const val RELEASES_PAGE = "https://github.com/stevel4857/x-video-tube/releases"
    const val ACCEPT = "application/vnd.github+json"

    private const val MAX_BODY_BYTES = 2_000_000
    private const val TIMEOUT_MS = 8_000
    private val EXACT_VERSION = Regex("""^(\d+)\.(\d+)\.(\d+)$""")
    private val TAG_VERSION = Regex("""^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$""")
    private val APK_ASSET = Regex("""^X-Video-Tube-.+\.apk$""")
    private val APK_VERSION = Regex("""^X-Video-Tube-(\d+\.\d+\.\d+)\.apk$""")
    private val APK_FILE = Regex("""^X-Video-Tube-[A-Za-z0-9._-]+\.apk$""")

    data class SemVer(val major: Int, val minor: Int, val patch: Int) : Comparable<SemVer> {
        override fun compareTo(other: SemVer): Int {
            if (major != other.major) return major.compareTo(other.major)
            if (minor != other.minor) return minor.compareTo(other.minor)
            return patch.compareTo(other.patch)
        }

        override fun toString(): String = "$major.$minor.$patch"

        companion object {
            fun parse(raw: String?): SemVer? {
                val match = EXACT_VERSION.matchEntire(raw?.trim().orEmpty()) ?: return null
                return fromParts(match.groupValues[1], match.groupValues[2], match.groupValues[3])
            }

            fun fromParts(major: String, minor: String, patch: String): SemVer? {
                val a = major.toIntOrNull() ?: return null
                val b = minor.toIntOrNull() ?: return null
                val c = patch.toIntOrNull() ?: return null
                if (a < 0 || b < 0 || c < 0) return null
                return SemVer(a, b, c)
            }
        }
    }

    data class UpdateOffer(
        val version: SemVer,
        val downloadUrl: String,
        val assetName: String,
        val releasePageUrl: String
    ) {
        val versionName: String get() = version.toString()
    }

    sealed class CheckResult {
        data class Update(val offer: UpdateOffer) : CheckResult()
        data object UpToDate : CheckResult()
        data object Failed : CheckResult()
    }

    fun userAgent(version: String): String = "X-Video-Tube/$version"

    fun versionFromApkName(name: String): SemVer? {
        val match = APK_VERSION.matchEntire(name.trim()) ?: return null
        return SemVer.parse(match.groupValues[1])
    }

    fun versionFromTag(tag: String?): SemVer? {
        val match = TAG_VERSION.matchEntire(tag?.trim().orEmpty()) ?: return null
        return SemVer.fromParts(match.groupValues[1], match.groupValues[2], match.groupValues[3])
    }

    fun safeApkFileName(name: String?): String? {
        val base = name?.trim().orEmpty()
        if (!APK_FILE.matches(base) || base.contains("..")) return null
        return base
    }

    fun isSafeDownloadUrl(value: String?): Boolean {
        val uri = httpsUri(value) ?: return false
        val host = uri.host?.lowercase() ?: return false
        val path = uri.rawPath ?: return false
        return when (host) {
            "objects.githubusercontent.com", "release-assets.githubusercontent.com" -> true
            "github.com" -> path.startsWith("/stevel4857/x-video-tube/releases/download/")
            else -> false
        }
    }

    fun isSafeReleasePage(value: String?): Boolean {
        val uri = httpsUri(value) ?: return false
        if (uri.host?.lowercase() != "github.com") return false
        val path = (uri.rawPath ?: "").trimEnd('/')
        return path == "/stevel4857/x-video-tube/releases" ||
            path.startsWith("/stevel4857/x-video-tube/releases/")
    }

    fun safeReleasePage(value: String?): String {
        return if (isSafeReleasePage(value)) value!!.trim() else RELEASES_PAGE
    }

    /**
     * Parses a releases payload. A non-array body (rate limit, error page) is
     * [CheckResult.Failed], so the app does not claim the install is current.
     */
    fun interpretReleases(json: String?, currentVersion: String): CheckResult {
        val current = SemVer.parse(currentVersion) ?: return CheckResult.Failed
        val text = json?.trim().orEmpty()
        if (!text.startsWith("[")) return CheckResult.Failed
        val array = try {
            JSONArray(text)
        } catch (_: Exception) {
            return CheckResult.Failed
        }
        val offer = try {
            newestAndroidUpdate(array, current)
        } catch (_: Exception) {
            return CheckResult.Failed
        }
        return if (offer == null) CheckResult.UpToDate else CheckResult.Update(offer)
    }

    fun check(currentVersion: String): CheckResult {
        val body = try {
            fetchReleaseJson(currentVersion)
        } catch (_: Exception) {
            return CheckResult.Failed
        }
        return interpretReleases(body, currentVersion)
    }

    private fun newestAndroidUpdate(array: JSONArray, current: SemVer): UpdateOffer? {
        var best: UpdateOffer? = null
        for (i in 0 until array.length()) {
            val release = array.optJSONObject(i) ?: continue
            if (release.optBoolean("draft", false) || release.optBoolean("prerelease", false)) continue
            val tagVersion = versionFromTag(release.optString("tag_name"))
            val page = safeReleasePage(release.optString("html_url"))
            val assets = release.optJSONArray("assets") ?: continue
            for (j in 0 until assets.length()) {
                val offer = offerFromAsset(assets.optJSONObject(j), tagVersion, page, current) ?: continue
                val chosen = best
                if (chosen == null || offer.version > chosen.version) best = offer
            }
        }
        return best
    }

    private fun offerFromAsset(
        asset: JSONObject?,
        tagVersion: SemVer?,
        page: String,
        current: SemVer
    ): UpdateOffer? {
        if (asset == null) return null
        val name = asset.optString("name").trim()
        if (!APK_ASSET.matches(name)) return null
        val version = versionFromApkName(name) ?: tagVersion ?: return null
        if (version <= current) return null
        val download = asset.optString("browser_download_url").trim()
        if (!isSafeDownloadUrl(download)) return null
        val fileName = safeApkFileName(name) ?: return null
        return UpdateOffer(version, download, fileName, page)
    }

    private fun fetchReleaseJson(currentVersion: String): String {
        return getText(
            RELEASES_URL,
            userAgent(currentVersion),
            ::isSafeApiUrl,
            redirectsLeft = 3,
            deadlineMs = System.currentTimeMillis() + TIMEOUT_MS
        )
    }

    private fun isSafeApiUrl(value: String): Boolean {
        val uri = httpsUri(value) ?: return false
        if (uri.host?.lowercase() != "api.github.com") return false
        val path = (uri.rawPath ?: "").trimEnd('/')
        return path == "/repos/stevel4857/x-video-tube/releases"
    }

    private fun getText(
        url: String,
        userAgent: String,
        allow: (String) -> Boolean,
        redirectsLeft: Int,
        deadlineMs: Long
    ): String {
        if (!allow(url)) throw IOException("refusing url")
        val remaining = deadlineMs - System.currentTimeMillis()
        if (remaining <= 0L) throw IOException("timeout")
        val timeout = remaining.toInt().coerceAtMost(TIMEOUT_MS).coerceAtLeast(1)
        val connection = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            useCaches = false
            connectTimeout = timeout
            readTimeout = timeout
            setRequestProperty("Accept", ACCEPT)
            setRequestProperty("User-Agent", userAgent)
        }
        try {
            val code = connection.responseCode
            if (code in 300..399) {
                val location = connection.getHeaderField("Location")
                if (location.isNullOrBlank() || redirectsLeft <= 0) throw IOException("redirect")
                val next = URI(url).resolve(location.trim()).toString()
                return getText(next, userAgent, allow, redirectsLeft - 1, deadlineMs)
            }
            if (code != HttpURLConnection.HTTP_OK) throw IOException("status $code")
            connection.inputStream.use { return readLimited(it, MAX_BODY_BYTES) }
        } finally {
            connection.disconnect()
        }
    }

    private fun readLimited(stream: InputStream, max: Int): String {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            total += count
            if (total > max) throw IOException("response too large")
            output.write(buffer, 0, count)
        }
        return output.toString(Charsets.UTF_8.name())
    }

    private fun httpsUri(value: String?): URI? {
        if (value.isNullOrBlank()) return null
        val uri = try {
            URI(value.trim())
        } catch (_: Exception) {
            return null
        }
        if (!uri.isAbsolute || !uri.scheme.equals("https", ignoreCase = true)) return null
        if (!uri.rawUserInfo.isNullOrEmpty()) return null
        val host = uri.host?.lowercase() ?: return null
        if (host.endsWith(".") || host.contains("%")) return null
        val authority = uri.rawAuthority?.lowercase() ?: return null
        if (authority.contains('%') || authority.contains('@') || authority.contains('\\')) return null
        if (uri.port != -1 && uri.port != 443) return null
        val path = uri.rawPath ?: return null
        if (path.contains("..") || path.contains('\\')) return null
        return uri
    }
}
