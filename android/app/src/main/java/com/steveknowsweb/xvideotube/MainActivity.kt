package com.steveknowsweb.xvideotube

import android.annotation.SuppressLint
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.view.KeyEvent
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.ValueCallback
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updateLayoutParams
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import kotlin.collections.ArrayDeque

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var column: View
    private lateinit var miniBar: View
    private lateinit var statusScrim: View
    private lateinit var fullscreen: FrameLayout
    private lateinit var exitFullscreen: View
    private val hideFullscreenChrome = Runnable {
        if (customView != null && ::exitFullscreen.isInitialized) exitFullscreen.visibility = View.GONE
    }
    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private val popups = ArrayDeque<Popup>()
    private val assetCache = HashMap<String, String>()
    private val store by lazy { XvtStore(File(filesDir, "xvt-storage.json")) }
    private var shellReady = false
    private var gridLive = false
    private var gridGeneration = 0
    private var updates: UpdatePrompt? = null
    private var composerDialog: Dialog? = null
    private var composerWeb: WebView? = null
    private var fullLinkDialog: Dialog? = null
    private var fullLinkWeb: WebView? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickComposerFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val callback = fileCallback
        fileCallback = null
        callback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
    }

    private class Popup(val webView: WebView, val dialog: Dialog) {
        var role: NavigationPolicy.PopupRole? = null
        var reachedX: Boolean = false
        var handedOff: Boolean = false
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        try {
            setContentView(R.layout.activity_main)
        } catch (err: Exception) {
            Log.e(TAG, "WebView failed to inflate", err)
            showWebViewMissing()
            return
        }
        column = findViewById(R.id.column)
        miniBar = findViewById(R.id.mini_bar)
        statusScrim = findViewById(R.id.status_scrim)
        fullscreen = findViewById(R.id.fullscreen)
        exitFullscreen = findViewById(R.id.exit_fullscreen)
        exitFullscreen.setOnClickListener { hideFullscreen() }
        fullscreen.setOnClickListener { revealFullscreenChrome() }
        webView = findViewById(R.id.webview)
        applyInsets()
        wireMain(webView)
        findViewById<View>(R.id.home).setOnClickListener {
            webView.loadUrl(NavigationPolicy.HOME_URL)
        }
        findViewById<View>(R.id.reload).setOnClickListener { webView.reload() }
        findViewById<View>(R.id.toggle_grid).setOnClickListener { dispatchToggle() }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = handleBack()
        })
        shellReady = true
        updates = UpdatePrompt(this).also { prompt ->
            prompt.attach(findViewById(R.id.check_updates))
            prompt.checkSilently()
        }
        val restored = savedInstanceState?.let { webView.restoreState(it) } != null
        if (!restored) webView.loadUrl(NavigationPolicy.START_URL)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (shellReady) webView.saveState(outState)
    }

    override fun onPause() {
        if (shellReady) {
            CookieManager.getInstance().flush()
            webView.onPause()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (shellReady) webView.onResume()
        updates?.onHostResume()
    }

    override fun onDestroy() {
        updates?.onDestroy()
        if (shellReady) {
            composerDialog?.dismiss()
            popups.toList().forEach { it.dialog.dismiss() }
            hideFullscreen()
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun showWebViewMissing() {
        val text = TextView(this).apply {
            setText(R.string.webview_missing)
            setTextColor(0xFFF1F1F1.toInt())
            setBackgroundColor(0xFF0F0F0F.toInt())
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(48, 48, 48, 48)
        }
        setContentView(text)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finish()
        })
    }

    private fun applyInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.root)) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            statusScrim.updateLayoutParams { height = bars.top }
            val keyboard = ime.bottom > 0 && customView == null
            miniBar.visibility = if (keyboard || customView != null) View.GONE else View.VISIBLE
            miniBar.setPadding(bars.left, 0, bars.right, if (keyboard) 0 else bars.bottom)
            column.setPadding(0, 0, 0, if (keyboard) ime.bottom else 0)
            insets
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configure(target: WebView) {
        target.setBackgroundColor(0xFF0F0F0F.toInt())
        target.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            // Watch Stage starts playback from the card tap. Leaving this on
            // makes Android drop that play() because the gesture already ended.
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
            loadsImagesAutomatically = true
            setGeolocationEnabled(false)
            if (Build.VERSION.SDK_INT >= 33) isAlgorithmicDarkeningAllowed = false
        }
        // Chrome Android UA, this device's Android client hints, and no
        // X-Requested-With package header. A Windows hint set on this WebView
        // sends the password login back to the start of the flow.
        WebViewIdentity.apply(target.settings)
        WebViewIdentity.acceptCookies(target)
        target.isNestedScrollingEnabled = false
        target.overScrollMode = View.OVER_SCROLL_NEVER
        target.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        target.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
    }

    private fun wireMain(target: WebView) {
        configure(target)
        target.addJavascriptInterface(
            XvtJsBridge(
                store,
                this,
                { openPostComposer(it) },
                { openFullLinkWindow(it) },
                { hideFullscreen() },
                { customView != null }
            ),
            "XvtAndroid"
        )
        installDocumentStart(target)
        target.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return routeMain(view, request)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                persistCookies()
                // A full navigation replaces the document, so the old grid is gone.
                // An in-flight inject from the previous document must not land here.
                if (view === webView) {
                    gridLive = false
                    gridGeneration++
                }
            }

            override fun onPageCommitVisible(view: WebView, url: String) {
                syncGrid(view, url)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                persistCookies()
                if (url != null && url == view.url) syncGrid(view, url)
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                // X signs in and out with history.pushState. The document does
                // not reload, so this is the signal to add or remove the grid.
                syncGrid(view, url)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Log.w(TAG, "Renderer gone; reloading")
                if (view === webView) reloadAfterCrash()
                return true
            }
        }
        target.webChromeClient = shellChrome()
    }

    private fun routeMain(view: WebView, request: WebResourceRequest): Boolean {
        // Subframes (api.x.com, abs.twimg.com, Arkose) load normally. Returning
        // false lets the WebView follow an http(s) login redirect itself,
        // including Set-Cookie on the way to /home. Do not loadUrl() an http
        // URL from here. intent:// is the exception: the WebView must not see
        // that URL, or Android opens com.twitter.android.
        if (!request.isForMainFrame) return false
        val raw = request.url?.toString() ?: return true
        val target = NavigationPolicy.navigationTarget(raw) ?: return true
        if (loadIntentInApp(view, raw, target)) return true
        return when (NavigationPolicy.decideNavigation(target)) {
            NavigationPolicy.Decision.ALLOW -> false
            NavigationPolicy.Decision.EXTERNAL -> {
                // A script or a redirect (Home loading x.com, which then bounces
                // at the official app) has no tap. Leave the current page up.
                if (NavigationPolicy.shouldOpenExternally(target, request.hasGesture(), request.isRedirect)) {
                    openExternal(target)
                }
                true
            }
            NavigationPolicy.Decision.IGNORE -> true
        }
    }

    private fun shellChrome(): WebChromeClient {
        return object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                showCustomView(view, callback)
            }

            override fun onShowCustomView(view: View?, requestedOrientation: Int, callback: CustomViewCallback?) {
                showCustomView(view, callback)
            }

            override fun onHideCustomView() {
                hideFullscreen()
            }

            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                return openPopup(resultMsg)
            }

            override fun onCloseWindow(window: WebView) {
                popups.firstOrNull { it.webView === window }?.dialog?.dismiss()
            }

            override fun onJsPrompt(view: WebView?, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean {
                prompt(message, defaultValue, result)
                return true
            }

            override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
                alert(message, result)
                return true
            }

            override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
                confirm(message, result)
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                val grant = request.resources.filter { it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID }.toTypedArray()
                if (grant.isNotEmpty()) request.grant(grant) else request.deny()
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: WebChromeClient.FileChooserParams?
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                val intent = try {
                    fileChooserParams?.createIntent()
                } catch (_: Exception) {
                    null
                } ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                return try {
                    pickComposerFile.launch(intent)
                    true
                } catch (_: ActivityNotFoundException) {
                    fileCallback = null
                    filePathCallback?.onReceiveValue(null)
                    false
                }
            }

            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
                callback?.invoke(origin, false, false)
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                val text = consoleMessage.message() ?: return true
                if (text.startsWith("X Video Tube")) Log.w(TAG, text)
                return true
            }
        }
    }

    private fun showCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
        if (view == null) {
            callback?.onCustomViewHidden()
            return
        }
        if (customView != null) {
            callback?.onCustomViewHidden()
            return
        }
        customView = view
        customCallback = callback
        fullscreen.addView(view, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        view.setOnTouchListener { _, _ ->
            revealFullscreenChrome()
            false
        }
        fullscreen.visibility = View.VISIBLE
        fullscreen.bringToFront()
        revealFullscreenChrome()
        miniBar.visibility = View.GONE
        val controller = WindowCompat.getInsetsController(window, fullscreen)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun hideFullscreen() {
        val view = customView ?: return
        customView = null
        val callback = customCallback
        customCallback = null
        fullscreen.removeView(view)
        fullscreen.removeCallbacks(hideFullscreenChrome)
        if (::exitFullscreen.isInitialized) exitFullscreen.visibility = View.GONE
        fullscreen.visibility = View.GONE
        if (shellReady) miniBar.visibility = View.VISIBLE
        WindowCompat.getInsetsController(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        callback?.onCustomViewHidden()
    }

    private fun revealFullscreenChrome() {
        if (customView == null || !::exitFullscreen.isInitialized) return
        exitFullscreen.visibility = View.VISIBLE
        exitFullscreen.bringToFront()
        fullscreen.removeCallbacks(hideFullscreenChrome)
        fullscreen.postDelayed(hideFullscreenChrome, 4000)
    }

    fun openFullLinkWindow(url: String) {
        val target = url.trim()
        val scheme = try {
            Uri.parse(target).scheme?.lowercase()
        } catch (_: Exception) {
            null
        }
        if (scheme != "https" && scheme != "http") return
        fullLinkDialog?.dismiss()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF000000.toInt())
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(0xFF0F0F0F.toInt())
            setPadding(32, 24, 24, 24)
            gravity = Gravity.CENTER_VERTICAL
        }
        val title = TextView(this).apply {
            text = "Full link"
            setTextColor(0xFFF1F1F1.toInt())
            textSize = 16f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val close = TextView(this).apply {
            text = "Close"
            setTextColor(0xFF0F0F0F.toInt())
            setBackgroundColor(0xFFF1F1F1.toInt())
            textSize = 14f
            setPadding(36, 18, 36, 18)
            setOnClickListener { fullLinkDialog?.dismiss() }
        }
        bar.addView(title)
        bar.addView(close)
        val web = WebView(this)
        configure(web)
        WebViewIdentity.acceptCookies(web)
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val raw = request.url?.toString() ?: return true
                val next = NavigationPolicy.navigationTarget(raw) ?: return true
                if (NavigationPolicy.isBlankUrl(next)) return false
                val nextScheme = try {
                    Uri.parse(next).scheme?.lowercase()
                } catch (_: Exception) {
                    null
                }
                return nextScheme != "https" && nextScheme != "http"
            }
        }
        web.webChromeClient = shellChrome()
        root.addView(bar)
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.setContentView(root)
        dialog.setCancelable(true)
        dialog.setOnKeyListener { _, keyCode, event ->
            if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                if (web.canGoBack()) web.goBack() else dialog.dismiss()
                true
            } else {
                false
            }
        }
        dialog.setOnDismissListener {
            web.destroy()
            if (fullLinkWeb === web) fullLinkWeb = null
            if (fullLinkDialog === dialog) fullLinkDialog = null
        }
        fullLinkDialog = dialog
        fullLinkWeb = web
        dialog.show()
        web.loadUrl(target)
    }

    fun openPostComposer(url: String) {
        composerDialog?.dismiss()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF000000.toInt())
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(0xFF0F0F0F.toInt())
            setPadding(32, 24, 24, 24)
            gravity = Gravity.CENTER_VERTICAL
        }
        val title = TextView(this).apply {
            text = "Post video"
            setTextColor(0xFFF1F1F1.toInt())
            textSize = 16f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val close = TextView(this).apply {
            text = "Close"
            setTextColor(0xFF0F0F0F.toInt())
            setBackgroundColor(0xFFF1F1F1.toInt())
            textSize = 14f
            setPadding(36, 18, 36, 18)
            setOnClickListener { composerDialog?.dismiss() }
        }
        bar.addView(title)
        bar.addView(close)
        val web = WebView(this)
        configure(web)
        WebViewIdentity.acceptCookies(web)
        var sawCompose = false
        fun note(next: String?) {
            if (NavigationPolicy.composerIsOpen(next)) sawCompose = true
            else if (NavigationPolicy.composerWasSent(next, sawCompose)) composerDialog?.dismiss()
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val raw = request.url?.toString() ?: return true
                val target = NavigationPolicy.navigationTarget(raw) ?: return true
                if (NavigationPolicy.isBlankUrl(target)) return false
                if (loadIntentInApp(view, raw, target)) return true
                return when (NavigationPolicy.decideNavigation(target)) {
                    NavigationPolicy.Decision.ALLOW -> false
                    NavigationPolicy.Decision.EXTERNAL -> {
                        if (NavigationPolicy.shouldOpenExternally(target, request.hasGesture(), request.isRedirect)) {
                            openExternal(target)
                        }
                        true
                    }
                    NavigationPolicy.Decision.IGNORE -> true
                }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                note(url)
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                note(url)
            }
        }
        web.webChromeClient = shellChrome()
        root.addView(bar)
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.setContentView(root)
        dialog.setCancelable(true)
        dialog.setOnKeyListener { _, keyCode, event ->
            if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                if (web.canGoBack()) web.goBack() else dialog.dismiss()
                true
            } else {
                false
            }
        }
        dialog.setOnDismissListener {
            web.destroy()
            if (composerWeb === web) composerWeb = null
            if (composerDialog === dialog) composerDialog = null
        }
        composerDialog = dialog
        composerWeb = web
        dialog.show()
        web.loadUrl(url)
    }

    private fun openPopup(resultMsg: Message): Boolean {
        val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
        val popupView = WebView(this)
        configure(popupView)
        installDocumentStart(popupView)
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.setContentView(
            popupView,
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        )
        dialog.setCancelable(true)
        val popup = Popup(popupView, dialog)
        popupView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return routePopup(view, request, popup)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                persistCookies()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                persistCookies()
                if (popup.role == NavigationPolicy.PopupRole.AUTH && NavigationPolicy.shouldReturnAuthToMain(url)) {
                    popup.reachedX = true
                    // Let this callback return before the dialog destroys the WebView.
                    view.post { handoffAuth(popup) }
                }
            }
        }
        popupView.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                return openPopup(resultMsg)
            }

            override fun onCloseWindow(window: WebView) {
                // A finished Google/Apple popup closes itself after the session
                // cookie is stored. Closing it early (Back) must not reload X.
                if (popup.reachedX) handoffAuth(popup) else dialog.dismiss()
            }

            override fun onJsPrompt(view: WebView?, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean {
                prompt(message, defaultValue, result)
                return true
            }
        }
        dialog.setOnDismissListener {
            popups.remove(popup)
            popupView.destroy()
        }
        popups.addLast(popup)
        dialog.show()
        transport.webView = popupView
        resultMsg.sendToTarget()
        return true
    }

    private fun routePopup(view: WebView, request: WebResourceRequest, popup: Popup): Boolean {
        if (!request.isForMainFrame) return false
        val raw = request.url?.toString() ?: return true
        val url = NavigationPolicy.navigationTarget(raw) ?: return true
        if (NavigationPolicy.isBlankUrl(url)) return false
        if (popup.role == null) popup.role = NavigationPolicy.popupRole(url)
        if (popup.role == NavigationPolicy.PopupRole.AUTH && NavigationPolicy.shouldReturnAuthToMain(url)) {
            // Commit this navigation. Cancelling it drops the Set-Cookie on
            // X's callback, and loading that URL again in the main WebView
            // spends a one-time code and bounces back to login. An intent://
            // URL is not that callback: load the https target instead.
            if (loadIntentInApp(view, raw, url)) return true
            return false
        }
        return when (NavigationPolicy.decideWindowOpen(url)) {
            NavigationPolicy.WindowOpen.AUTH_POPUP -> {
                popup.role = NavigationPolicy.PopupRole.AUTH
                if (loadIntentInApp(view, raw, url)) true else false
            }
            NavigationPolicy.WindowOpen.MAIN_WINDOW -> {
                persistCookies()
                popup.dialog.dismiss()
                webView.loadUrl(NavigationPolicy.nativePostUrl(url) ?: url)
                true
            }
            NavigationPolicy.WindowOpen.EXTERNAL -> {
                if (NavigationPolicy.shouldOpenExternally(url, request.hasGesture(), request.isRedirect)) {
                    openExternal(url)
                }
                popup.dialog.dismiss()
                true
            }
            NavigationPolicy.WindowOpen.DENY -> true
        }
    }

    /**
     * Replace an intent:// navigation with its in-app https URL. Returning
     * false would let the WebView hand the intent to the package resolver.
     */
    private fun loadIntentInApp(view: WebView, raw: String, target: String): Boolean {
        if (!NavigationPolicy.shouldLoadRewrittenIntent(raw, target)) return false
        view.loadUrl(target)
        return true
    }

    private fun handoffAuth(popup: Popup) {
        if (popup.handedOff) return
        popup.handedOff = true
        persistCookies()
        if (shellReady) {
            when (NavigationPolicy.authHandoff(webView.url)) {
                NavigationPolicy.Handoff.RELOAD -> webView.reload()
                NavigationPolicy.Handoff.HOME -> webView.loadUrl(NavigationPolicy.HOME_URL)
                NavigationPolicy.Handoff.NONE -> Unit
            }
        }
        popup.dialog.dismiss()
    }

    private fun persistCookies() {
        CookieManager.getInstance().flush()
    }

    private fun openExternal(url: String) {
        // ACTION_VIEW on x.com, twitter.com, *.app.link, or an intent for
        // com.twitter.android is what flips the tablet into the official X app.
        if (!NavigationPolicy.isExternalBrowserUrl(url)) {
            Log.w(TAG, "Refusing to hand off ${NavigationPolicy.hostnameOf(url).ifEmpty { "a non-http url" }}")
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (err: ActivityNotFoundException) {
            Log.w(TAG, "No app can open $url")
        }
    }

    private fun prompt(message: String?, defaultValue: String?, result: JsPromptResult) {
        if (isFinishing) {
            result.cancel()
            return
        }
        val input = EditText(this).apply {
            setText(defaultValue.orEmpty())
            setSelection(text?.length ?: 0)
            setPadding(48, 32, 48, 16)
        }
        var settled = false
        fun settle(block: () -> Unit) {
            if (settled) return
            settled = true
            block()
        }
        android.app.AlertDialog.Builder(this)
            .setMessage(message)
            .setView(input)
            .setPositiveButton(android.R.string.ok) { _, _ -> settle { result.confirm(input.text?.toString().orEmpty()) } }
            .setNegativeButton(android.R.string.cancel) { _, _ -> settle { result.cancel() } }
            .setOnCancelListener { settle { result.cancel() } }
            .show()
    }

    private fun alert(message: String?, result: JsResult) {
        if (isFinishing) {
            result.cancel()
            return
        }
        android.app.AlertDialog.Builder(this)
            .setMessage(message)
            .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
            .setOnCancelListener { result.confirm() }
            .show()
    }

    private fun confirm(message: String?, result: JsResult) {
        if (isFinishing) {
            result.cancel()
            return
        }
        var settled = false
        fun settle(block: () -> Unit) {
            if (settled) return
            settled = true
            block()
        }
        android.app.AlertDialog.Builder(this)
            .setMessage(message)
            .setPositiveButton(android.R.string.ok) { _, _ -> settle { result.confirm() } }
            .setNegativeButton(android.R.string.cancel) { _, _ -> settle { result.cancel() } }
            .setOnCancelListener { settle { result.cancel() } }
            .show()
    }

    private fun handleBack() {
        if (!shellReady) {
            finish()
            return
        }
        when (BackPolicy.step(popups.isNotEmpty(), customView != null, BackPolicy.PageOverlay(), false)) {
            BackPolicy.Step.CLOSE_POPUP -> popups.lastOrNull()?.dialog?.dismiss()
            BackPolicy.Step.CLOSE_FULLSCREEN -> hideFullscreen()
            else -> webView.evaluateJavascript(BackPolicy.PROBE) { raw ->
                if (!shellReady) return@evaluateJavascript
                val page = BackPolicy.parseProbeResult(raw)
                when (BackPolicy.step(false, customView != null, page, webView.canGoBack())) {
                    BackPolicy.Step.CLOSE_FULLSCREEN -> hideFullscreen()
                    BackPolicy.Step.PRESS_ESCAPE -> webView.evaluateJavascript(BackPolicy.ESCAPE, null)
                    BackPolicy.Step.WEBVIEW_BACK -> webView.goBack()
                    else -> finish()
                }
            }
        }
    }

    private fun dispatchToggle() {
        webView.evaluateJavascript(
            "(function(){if(window.__xvtDispatchMessage){window.__xvtDispatchMessage({type:'xvt-command-toggle'});}})();",
            null
        )
    }

    private fun installDocumentStart(target: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        try {
            // Origin rules are scheme + host, not a path glob. "https://x.com/*"
            // throws and the catch below would skip the shim entirely.
            val cover = try {
                readAsset("app-cover.js")
            } catch (err: Exception) {
                Log.w(TAG, "App cover missing", err)
                ""
            }
            val observer = try {
                readAsset("page-graphql.js")
            } catch (err: Exception) {
                Log.w(TAG, "GraphQL observer missing", err)
                ""
            }
            WebViewCompat.addDocumentStartJavaScript(
                target,
                Injector.documentStart(readAsset("xvt-shim.js"), cover, observer),
                NavigationPolicy.documentStartOrigins()
            )
        } catch (err: Exception) {
            Log.w(TAG, "Document-start inject unavailable", err)
        }
    }

    /**
     * Show the grid only on an ordinary X page that has a logged-in session.
     * A logged-out landing page and the login flow stay uncovered. After a
     * sign-in that only changes history, the same check injects the grid
     * into the current document. After a logout, the grid is removed and the
     * page reloads so content.js cannot put it back.
     */
    private fun syncGrid(view: WebView, url: String?, recheck: Boolean = true) {
        if (!shellReady || view !== webView) return
        val show = NavigationPolicy.shouldShowGrid(url, readSessionCookies())
        if (show) {
            if (!gridLive) injectPage(view)
            return
        }
        if (gridLive) {
            concealGrid(view)
            return
        }
        // The login response can set auth_token just after pushState.
        if (recheck && NavigationPolicy.shouldInjectContent(url)) {
            view.postDelayed({
                if (!shellReady || isFinishing || view !== webView) return@postDelayed
                syncGrid(view, view.url, recheck = false)
            }, SESSION_RECHECK_MS)
        }
    }

    private fun concealGrid(view: WebView) {
        gridLive = false
        gridGeneration++
        view.evaluateJavascript(Injector.removeGrid(), null)
        view.reload()
    }

    private fun readSessionCookies(): String? {
        val manager = CookieManager.getInstance()
        val x = manager.getCookie("https://x.com")
        val twitter = manager.getCookie("https://twitter.com")
        if (x.isNullOrBlank()) return twitter
        if (twitter.isNullOrBlank()) return x
        return "$x; $twitter"
    }

    private fun injectPage(target: WebView) {
        if (gridLive) return
        val generation = ++gridGeneration
        gridLive = true
        val queue = ArrayDeque(Injector.steps)
        fun next() {
            if (generation != gridGeneration || !shellReady) return
            val step = queue.removeFirstOrNull() ?: return
            val script = try {
                when (step.kind) {
                    Injector.Kind.SCRIPT -> Injector.scriptWrapper(readAsset(step.name))
                    Injector.Kind.STYLE -> Injector.styleInstaller(
                        Injector.styleElementId(step.name),
                        readAsset(step.name)
                    )
                }
            } catch (err: Exception) {
                Log.e(TAG, "Could not read ${step.name}", err)
                gridLive = false
                return
            }
            target.evaluateJavascript(script) {
                if (generation == gridGeneration) next()
            }
        }
        next()
    }

    private fun readAsset(name: String): String {
        return assetCache.getOrPut(name) {
            assets.open(name).bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
    }

    private fun reloadAfterCrash() {
        val parent = webView.parent as? ViewGroup ?: return
        val index = parent.indexOfChild(webView)
        val params = webView.layoutParams
        parent.removeView(webView)
        webView.destroy()
        val fresh = WebView(this)
        fresh.id = R.id.webview
        parent.addView(fresh, index, params ?: LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1f
        ))
        webView = fresh
        gridLive = false
        gridGeneration++
        wireMain(fresh)
        fresh.loadUrl(NavigationPolicy.START_URL)
    }

    private companion object {
        const val TAG = "XVideoTube"
        const val SESSION_RECHECK_MS = 500L
    }
}
