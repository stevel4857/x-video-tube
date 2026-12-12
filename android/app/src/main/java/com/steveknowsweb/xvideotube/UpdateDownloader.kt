package com.steveknowsweb.xvideotube

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI

/**
 * Downloads one APK over HTTPS. Each redirect has to stay on GitHub's release
 * hosts. The file is written beside [dest] and renamed only after the body
 * looks like a zip (an APK is a zip).
 */
object UpdateDownloader {
    const val MAX_BYTES = 150L * 1024L * 1024L
    private const val MAX_REDIRECTS = 5
    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 20_000

    class Cancelled : IOException("cancelled")

    fun download(
        url: String,
        dest: File,
        userAgent: String,
        isCancelled: () -> Boolean,
        onConnection: (HttpURLConnection) -> Unit,
        onProgress: (read: Long, total: Long) -> Unit
    ) {
        if (UpdateChecker.safeApkFileName(dest.name) != dest.name) throw IOException("unsafe file name")
        val dir = dest.parentFile ?: throw IOException("missing download directory")
        dir.mkdirs()
        dir.listFiles()?.forEach { file ->
            if (file.isFile) file.delete()
        }
        val partial = File(dir, dest.name + ".partial")
        try {
            transfer(url, partial, userAgent, isCancelled, onConnection, onProgress, MAX_REDIRECTS)
            if (isCancelled()) throw Cancelled()
            if (!looksLikeZip(partial)) throw IOException("download was not an apk")
            if (dest.exists() && !dest.delete()) throw IOException("could not replace previous download")
            if (!partial.renameTo(dest)) {
                partial.copyTo(dest, overwrite = true)
                if (!partial.delete() && partial.exists()) partial.delete()
            }
        } catch (err: Exception) {
            partial.delete()
            throw err
        }
    }

    private fun transfer(
        url: String,
        dest: File,
        userAgent: String,
        isCancelled: () -> Boolean,
        onConnection: (HttpURLConnection) -> Unit,
        onProgress: (read: Long, total: Long) -> Unit,
        redirectsLeft: Int
    ) {
        if (isCancelled()) throw Cancelled()
        if (!UpdateChecker.isSafeDownloadUrl(url)) throw IOException("refusing download url")
        if (redirectsLeft < 0) throw IOException("too many redirects")
        val connection = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            setRequestProperty("Accept", "application/octet-stream")
            setRequestProperty("User-Agent", userAgent)
        }
        onConnection(connection)
        try {
            if (isCancelled()) throw Cancelled()
            val code = connection.responseCode
            if (code in 300..399) {
                val location = connection.getHeaderField("Location")
                if (location.isNullOrBlank()) throw IOException("redirect")
                val next = URI(url).resolve(location.trim()).toString()
                connection.disconnect()
                transfer(next, dest, userAgent, isCancelled, onConnection, onProgress, redirectsLeft - 1)
                return
            }
            if (code != HttpURLConnection.HTTP_OK) throw IOException("status $code")
            val total = connection.contentLengthLong
            if (total > MAX_BYTES) throw IOException("download is too large")
            connection.inputStream.use { input ->
                dest.outputStream().use { output ->
                    val buffer = ByteArray(16 * 1024)
                    var read = 0L
                    while (true) {
                        if (isCancelled()) throw Cancelled()
                        val count = input.read(buffer)
                        if (count < 0) break
                        read += count
                        if (read > MAX_BYTES) throw IOException("download is too large")
                        output.write(buffer, 0, count)
                        onProgress(read, total)
                    }
                }
            }
            if (dest.length() <= 0L) throw IOException("empty download")
        } finally {
            connection.disconnect()
        }
    }

    private fun looksLikeZip(file: File): Boolean {
        if (file.length() < 4L) return false
        file.inputStream().use { input ->
            return input.read() == 'P'.code && input.read() == 'K'.code
        }
    }
}
