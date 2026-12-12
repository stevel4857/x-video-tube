package com.steveknowsweb.xvideotube

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.WindowManager
import android.widget.ImageButton
import android.widget.ProgressBar
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.util.concurrent.Executors

/**
 * One silent check when the activity is created, and the same check from the
 * update icon. Dialogs are shown only for a newer APK, or when the person
 * asked to check.
 */
class UpdatePrompt(private val activity: ComponentActivity) {
    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "xvt-update-check").apply { isDaemon = true }
    }
    private var updateButton: ImageButton? = null
    private var checkInFlight = false
    private var showResult = false
    private var checkingDialog: AlertDialog? = null
    private var checkingRunnable: Runnable? = null
    private var pendingOffer: UpdateChecker.UpdateOffer? = null
    private var awaitingInstallPermission = false
    private var downloadCancelled = false
    private var downloading = false
    private var activeConnection: HttpURLConnection? = null
    private var lastProgressAt = 0L

    fun attach(button: ImageButton) {
        updateButton = button
        button.setOnClickListener { requestCheck(interactive = true) }
    }

    fun checkSilently() {
        requestCheck(interactive = false)
    }

    fun onHostResume() {
        if (!awaitingInstallPermission) return
        awaitingInstallPermission = false
        val offer = pendingOffer ?: return
        if (activity.isFinishing || activity.isDestroyed) return
        if (canInstallPackages()) downloadAndInstall(offer)
    }

    fun onDestroy() {
        downloadCancelled = true
        activeConnection?.disconnect()
        checkingRunnable?.let { activity.window?.decorView?.removeCallbacks(it) }
        checkingDialog?.dismiss()
        executor.shutdownNow()
    }

    private fun requestCheck(interactive: Boolean) {
        if (checkInFlight) {
            if (interactive) {
                showResult = true
                scheduleCheckingDialog()
            }
            return
        }
        checkInFlight = true
        showResult = interactive
        if (interactive) scheduleCheckingDialog()
        val version = BuildConfig.VERSION_NAME
        executor.execute {
            val result = UpdateChecker.check(version)
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                val interactiveResult = showResult
                checkInFlight = false
                dismissChecking()
                present(result, interactiveResult)
            }
        }
    }

    private fun present(result: UpdateChecker.CheckResult, interactive: Boolean) {
        when (result) {
            is UpdateChecker.CheckResult.Update -> {
                markAvailable(true)
                showOffer(result.offer)
            }
            UpdateChecker.CheckResult.UpToDate -> {
                markAvailable(false)
                if (interactive) {
                    alert(activity.getString(R.string.update_up_to_date, BuildConfig.VERSION_NAME))
                }
            }
            UpdateChecker.CheckResult.Failed -> {
                if (interactive) alert(activity.getString(R.string.update_check_failed))
                else Log.d(TAG, "Update check failed")
            }
        }
    }

    private fun showOffer(offer: UpdateChecker.UpdateOffer) {
        pendingOffer = offer
        val dialog = AlertDialog.Builder(activity)
            .setTitle(R.string.update_title)
            .setMessage(
                activity.getString(
                    R.string.update_message,
                    BuildConfig.VERSION_NAME,
                    offer.versionName
                )
            )
            .setPositiveButton(R.string.update_now) { _, _ -> startInstall(offer) }
            .setNegativeButton(R.string.update_later, null)
            .setNeutralButton(R.string.update_release_page) { _, _ -> openReleasePage(offer.releasePageUrl) }
            .create()
        show(dialog)
    }

    private fun startInstall(offer: UpdateChecker.UpdateOffer) {
        pendingOffer = offer
        if (!canInstallPackages()) {
            awaitingInstallPermission = true
            val dialog = AlertDialog.Builder(activity)
                .setMessage(R.string.update_allow_install)
                .setPositiveButton(R.string.update_open_settings) { _, _ -> openInstallSettings() }
                .setNegativeButton(R.string.update_later) { _, _ -> awaitingInstallPermission = false }
                .setOnCancelListener { awaitingInstallPermission = false }
                .create()
            if (show(dialog) == null) awaitingInstallPermission = false
            return
        }
        downloadAndInstall(offer)
    }

    private fun openInstallSettings() {
        val intent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${activity.packageName}")
        )
        try {
            activity.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            awaitingInstallPermission = false
            alert(activity.getString(R.string.update_settings_unavailable))
        }
    }

    private fun downloadAndInstall(offer: UpdateChecker.UpdateOffer) {
        if (downloading) return
        downloading = true
        downloadCancelled = false
        val progress = downloadDialog() ?: run {
            downloading = false
            return
        }
        val (dialog, bar) = progress
        val dest = File(File(activity.cacheDir, "updates"), offer.assetName)
        val thread = Thread({
            try {
                UpdateDownloader.download(
                    url = offer.downloadUrl,
                    dest = dest,
                    userAgent = UpdateChecker.userAgent(BuildConfig.VERSION_NAME),
                    isCancelled = { downloadCancelled },
                    onConnection = { activeConnection = it },
                    onProgress = { read, total -> updateProgress(bar, read, total) }
                )
                activity.runOnUiThread {
                    downloading = false
                    dismiss(dialog)
                    if (!downloadCancelled && !activity.isFinishing) installApk(dest, offer)
                }
            } catch (_: Exception) {
                activity.runOnUiThread {
                    downloading = false
                    dismiss(dialog)
                    if (!downloadCancelled && !activity.isFinishing) showDownloadFailed(offer)
                }
            }
        }, "xvt-update-download")
        thread.isDaemon = true
        thread.start()
    }

    private fun updateProgress(bar: ProgressBar, read: Long, total: Long) {
        val now = SystemClock.uptimeMillis()
        if (read != total && now - lastProgressAt < 80L) return
        lastProgressAt = now
        activity.runOnUiThread {
            if (total > 0L) {
                bar.isIndeterminate = false
                bar.max = 1000
                bar.progress = ((read * 1000L) / total).toInt().coerceIn(0, 1000)
            }
        }
    }

    private fun installApk(file: File, offer: UpdateChecker.UpdateOffer) {
        try {
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                clipData = ClipData.newRawUri("", uri)
            }
            activity.startActivity(intent)
        } catch (_: Exception) {
            showDownloadFailed(offer)
        }
    }

    private fun showDownloadFailed(offer: UpdateChecker.UpdateOffer) {
        val dialog = AlertDialog.Builder(activity)
            .setMessage(R.string.update_download_failed)
            .setPositiveButton(R.string.update_release_page) { _, _ -> openReleasePage(offer.releasePageUrl) }
            .setNegativeButton(R.string.update_later, null)
            .create()
        show(dialog)
    }

    private fun downloadDialog(): Pair<AlertDialog, ProgressBar>? {
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            setPadding(pad, pad, pad, 0)
        }
        val dialog = AlertDialog.Builder(activity)
            .setMessage(R.string.update_downloading)
            .setView(bar)
            .setNegativeButton(android.R.string.cancel) { _, _ -> cancelDownload() }
            .setCancelable(false)
            .create()
        if (show(dialog) == null) return null
        return dialog to bar
    }

    private fun cancelDownload() {
        downloadCancelled = true
        activeConnection?.disconnect()
    }

    private fun canInstallPackages(): Boolean {
        return activity.packageManager.canRequestPackageInstalls()
    }

    private fun openReleasePage(url: String) {
        val page = UpdateChecker.safeReleasePage(url)
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(page)))
        } catch (_: ActivityNotFoundException) {
            Log.w(TAG, "No app can open the release page")
        }
    }

    private fun alert(message: String) {
        show(AlertDialog.Builder(activity).setMessage(message).setPositiveButton(android.R.string.ok, null).create())
    }

    private fun scheduleCheckingDialog() {
        checkingRunnable?.let { activity.window?.decorView?.removeCallbacks(it) }
        val showLater = Runnable {
            if (!checkInFlight || activity.isFinishing || activity.isDestroyed) return@Runnable
            checkingDialog = show(
                AlertDialog.Builder(activity)
                    .setMessage(R.string.update_checking)
                    .setCancelable(false)
                    .create()
            )
        }
        checkingRunnable = showLater
        activity.window?.decorView?.postDelayed(showLater, 400L)
    }

    private fun dismissChecking() {
        checkingRunnable?.let { activity.window?.decorView?.removeCallbacks(it) }
        checkingRunnable = null
        dismiss(checkingDialog)
        checkingDialog = null
    }

    private fun markAvailable(available: Boolean) {
        val button = updateButton ?: return
        val color = if (available) R.color.xvt_accent else R.color.xvt_text
        button.setColorFilter(activity.getColor(color), android.graphics.PorterDuff.Mode.SRC_IN)
        button.contentDescription = activity.getString(
            if (available) R.string.update_available else R.string.check_updates
        )
    }

    private fun show(dialog: AlertDialog): AlertDialog? {
        if (activity.isFinishing || activity.isDestroyed) return null
        return try {
            dialog.show()
            dialog
        } catch (_: WindowManager.BadTokenException) {
            null
        }
    }

    private fun dismiss(dialog: AlertDialog?) {
        try {
            if (dialog != null && dialog.isShowing) dialog.dismiss()
        } catch (_: Exception) {
            // The activity is already gone.
        }
    }

    private companion object {
        const val TAG = "XVideoTube"
    }
}
