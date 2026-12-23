package com.steveknowsweb.xvideotube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackPolicyTest {
    @Test
    fun walksFullscreenThenWatchThenHistoryThenExit() {
        val watch = BackPolicy.PageOverlay(watchStage = true)
        val comments = BackPolicy.PageOverlay(commentsOpen = true, watchStage = true)
        val help = BackPolicy.PageOverlay(helpOpen = true, commentsOpen = true, watchStage = true)
        assertEquals(
            BackPolicy.Step.CLOSE_POPUP,
            BackPolicy.step(popupOpen = true, fullscreenVideo = true, page = help, canGoBack = true)
        )
        assertEquals(
            BackPolicy.Step.CLOSE_FULLSCREEN,
            BackPolicy.step(popupOpen = false, fullscreenVideo = true, page = watch, canGoBack = true)
        )
        assertEquals(
            BackPolicy.Step.PRESS_ESCAPE,
            BackPolicy.step(false, false, help, true)
        )
        assertEquals(
            BackPolicy.Step.PRESS_ESCAPE,
            BackPolicy.step(false, false, comments, true)
        )
        assertEquals(
            BackPolicy.Step.PRESS_ESCAPE,
            BackPolicy.step(false, false, watch, true)
        )
        assertEquals(
            BackPolicy.Step.PRESS_ESCAPE,
            BackPolicy.step(false, false, BackPolicy.PageOverlay(foldersOpen = true), true)
        )
        assertEquals(
            BackPolicy.Step.WEBVIEW_BACK,
            BackPolicy.step(false, false, BackPolicy.PageOverlay(), true)
        )
        // Native X post view hides MorphX chrome, so Back walks WebView history.
        assertEquals(
            BackPolicy.Step.WEBVIEW_BACK,
            BackPolicy.step(false, false, BackPolicy.PageOverlay(), true)
        )
        assertEquals(
            BackPolicy.Step.EXIT,
            BackPolicy.step(false, false, BackPolicy.PageOverlay(), false)
        )
    }

    @Test
    fun parsesProbeJsonFromEitherCallbackShape() {
        val direct = BackPolicy.parseProbeResult("""{"help":true,"comments":false,"watch":true,"folders":true}""")
        assertTrue(direct.helpOpen)
        assertFalse(direct.commentsOpen)
        assertTrue(direct.watchStage)
        assertTrue(direct.foldersOpen)
        assertTrue(direct.open)

        val quoted = BackPolicy.parseProbeResult("\"{\\\"help\\\":false,\\\"comments\\\":true,\\\"watch\\\":false}\"")
        assertFalse(quoted.helpOpen)
        assertTrue(quoted.commentsOpen)
        assertFalse(quoted.watchStage)

        assertFalse(BackPolicy.parseProbeResult(null).open)
        assertFalse(BackPolicy.parseProbeResult("null").open)
        assertFalse(BackPolicy.parseProbeResult("nope").open)
    }

    @Test
    fun probeAndEscapeTalkToTheExtensionDom() {
        assertTrue(BackPolicy.PROBE.contains("xvt-help-modal"))
        assertTrue(BackPolicy.PROBE.contains("xvt-comments-drawer"))
        assertTrue(BackPolicy.PROBE.contains("xvt-open"))
        assertTrue(BackPolicy.PROBE.contains("xvt-theater"))
        assertTrue(BackPolicy.PROBE.contains("xvt-folder-sheet"))
        assertTrue(BackPolicy.ESCAPE.contains("Escape"))
        assertTrue(BackPolicy.ESCAPE.contains("activeElement"))
    }
}
