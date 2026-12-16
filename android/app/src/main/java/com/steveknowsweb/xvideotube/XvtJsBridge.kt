package com.steveknowsweb.xvideotube

import android.webkit.JavascriptInterface

/** Page-world entry for the chrome.storage.local shim. Methods run off the UI thread. */
class XvtJsBridge(private val store: XvtStore) {
    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun storageGet(payload: String?): String = store.query(payload)

    @JavascriptInterface
    fun storageSet(payload: String?): String = store.update(payload)
}
