package com.steveknowsweb.xvideotube

import org.json.JSONObject
import org.json.JSONTokener

/**
 * Android Back walks one layer at a time:
 * sign-in popup, native fullscreen video, then one Escape (Help, then
 * Comments, then Watch Stage — content.js already orders those), then
 * WebView history, then leave the app.
 *
 * A native X post opened with Open on X hides the MorphX overlay, so Back
 * is WebView history and returns to the previous MorphX page.
 */
object BackPolicy {
    enum class Step {
        CLOSE_POPUP,
        CLOSE_FULLSCREEN,
        PRESS_ESCAPE,
        WEBVIEW_BACK,
        EXIT
    }

    data class PageOverlay(
        val helpOpen: Boolean = false,
        val commentsOpen: Boolean = false,
        val watchStage: Boolean = false,
        val foldersOpen: Boolean = false
    ) {
        val open: Boolean get() = helpOpen || commentsOpen || watchStage || foldersOpen
    }

    fun step(
        popupOpen: Boolean,
        fullscreenVideo: Boolean,
        page: PageOverlay,
        canGoBack: Boolean
    ): Step {
        if (popupOpen) return Step.CLOSE_POPUP
        if (fullscreenVideo) return Step.CLOSE_FULLSCREEN
        if (page.open) return Step.PRESS_ESCAPE
        if (canGoBack) return Step.WEBVIEW_BACK
        return Step.EXIT
    }

    /**
     * Returns a JSON object. evaluateJavascript hands that object back as a
     * JSON string. Help uses the hidden attribute; Comments uses .xvt-open;
     * Watch Stage sets xvt-theater on the document element.
     */
    const val PROBE: String = """
        (function(){
          try {
            var help = document.getElementById("xvt-help-modal");
            var comments = document.getElementById("xvt-comments-drawer");
            var folders = document.getElementById("xvt-folder-sheet");
            var root = document.documentElement;
            return {
              help: !!(help && !help.hidden),
              comments: !!(comments && comments.classList.contains("xvt-open")),
              watch: !!(root && (root.classList.contains("xvt-theater") || root.classList.contains("xvt-theater-active"))),
              folders: !!(folders && !folders.hidden)
            };
          } catch (e) {
            return { help: false, comments: false, watch: false };
          }
        })()
    """

    /**
     * Dispatched on window, so content.js sees target === window and does not
     * treat the key as typing in the reply box. Blur dismisses the keyboard.
     */
    const val ESCAPE: String = """
        (function(){
          try {
            var active = document.activeElement;
            if (active && active.blur) active.blur();
          } catch (e) {}
          var event = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
          window.dispatchEvent(event);
        })()
    """

    fun parseProbeResult(callbackValue: String?): PageOverlay {
        if (callbackValue.isNullOrBlank() || callbackValue == "null") return PageOverlay()
        return try {
            val value = JSONTokener(callbackValue).nextValue()
            val obj = when (value) {
                is JSONObject -> value
                is String -> JSONObject(value)
                else -> return PageOverlay()
            }
            PageOverlay(
                helpOpen = obj.optBoolean("help", false),
                commentsOpen = obj.optBoolean("comments", false),
                watchStage = obj.optBoolean("watch", false),
                foldersOpen = obj.optBoolean("folders", false)
            )
        } catch (_: Exception) {
            PageOverlay()
        }
    }
}
