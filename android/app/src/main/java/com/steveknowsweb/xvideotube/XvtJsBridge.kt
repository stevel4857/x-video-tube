package com.steveknowsweb.xvideotube

import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.webkit.JavascriptInterface

/** Page-world entry for the chrome.storage.local shim. Methods run off the UI thread. */
class XvtJsBridge(
    private val store: XvtStore,
    private val app: Context,
    private val openComposerUi: (String) -> Unit,
    private val openExternalWindowUi: (String) -> Unit = {},
    private val exitFullscreenUi: () -> Unit = {},
    private val fullscreenActiveUi: () -> Boolean = { false }
) {
    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun storageGet(payload: String?): String = store.query(payload)

    @JavascriptInterface
    fun storageSet(payload: String?): String = store.update(payload)

    @JavascriptInterface
    fun openComposer(url: String?) {
        val target = url ?: return
        if (!target.startsWith("https://x.com/compose/post") && !target.startsWith("https://twitter.com/compose/post")) return
        val activity = app as? Activity ?: return
        activity.runOnUiThread { openComposerUi(target) }
    }

    /** Leaves native WebView fullscreen and HTML fullscreen. */
    @JavascriptInterface
    fun exitFullscreen() {
        val activity = app as? Activity ?: return
        activity.runOnUiThread { exitFullscreenUi() }
    }

    @JavascriptInterface
    fun fullscreenActive(): Boolean = fullscreenActiveUi()

    /** Opens a Watch Stage full-link page in an in-app overlay. http(s) only. */
    @JavascriptInterface
    fun openExternalWindow(url: String?) {
        val target = httpUrl(url) ?: return
        val activity = app as? Activity ?: return
        activity.runOnUiThread { openExternalWindowUi(target) }
    }

    private fun httpUrl(raw: String?): String? {
        val text = raw?.trim().orEmpty()
        if (text.isEmpty()) return null
        val uri = try {
            Uri.parse(text)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https" && scheme != "http") return null
        if (uri.host.isNullOrBlank()) return null
        return uri.toString()
    }

    /** Enqueues an MP4 into the public Downloads folder. Returns the download id, or "error". */
    @JavascriptInterface
    fun saveVideo(url: String?, filename: String?): String {
        val target = videoUrl(url) ?: return "error"
        val name = videoName(filename)
        val manager = app.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager ?: return "error"
        val request = DownloadManager.Request(target)
            .setMimeType("video/mp4")
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        return try {
            manager.enqueue(request).toString()
        } catch (_: Exception) {
            "error"
        }
    }

    private fun videoUrl(raw: String?): Uri? {
        val uri = try {
            Uri.parse(raw ?: return null)
        } catch (_: Exception) {
            return null
        }
        if (uri.scheme != "https") return null
        val host = uri.host?.lowercase() ?: return null
        if (host != "video.twimg.com" && !host.endsWith(".video.twimg.com")) return null
        return uri
    }

    private fun videoName(raw: String?): String {
        val cleaned = (raw ?: "")
            .replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001F]"), "")
            .trim()
            .trimEnd('.')
            .take(80)
        val base = if (cleaned.isEmpty()) "video.mp4" else cleaned
        return if (base.endsWith(".mp4", ignoreCase = true)) base else "$base.mp4"
    }
}
