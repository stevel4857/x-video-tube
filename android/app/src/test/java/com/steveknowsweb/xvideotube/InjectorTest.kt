package com.steveknowsweb.xvideotube

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InjectorTest {
    @Test
    fun injectionOrderIsShimThenBothStylesheetsThenContentScript() {
        assertEquals(
            listOf("xvt-shim.js", "content.css", "xvt-mobile.css", "content.js"),
            Injector.steps.map { it.name }
        )
        assertEquals(Injector.Kind.SCRIPT, Injector.steps.first().kind)
        assertEquals(Injector.Kind.STYLE, Injector.steps[1].kind)
        assertEquals(Injector.Kind.STYLE, Injector.steps[2].kind)
        assertEquals(Injector.Kind.SCRIPT, Injector.steps.last().kind)
    }

    @Test
    fun styleInstallerRoundTripsCssAndSkipsASecondInsert() {
        val css = "a{content:\"hi\";}\n.xvt-pinned-x{opacity:1;}"
        val js = Injector.styleInstaller("xvt-css-content", css)
        assertTrue(js.contains("document.getElementById(id)"))
        assertTrue(js.contains("createElement('style')"))
        assertTrue(js.contains(JSONObject.quote(css)))
        assertEquals("xvt-css-content", Injector.styleElementId("content.css"))
        assertEquals("xvt-css-xvt-mobile", Injector.styleElementId("xvt-mobile.css"))
    }

    @Test
    fun documentStartSkipsTheShimOnLoginAndDoesNotRewriteNavigator() {
        val shim = "window.__xvtAndroidShim = true;"
        val script = Injector.documentStart(shim)
        assertFalse(script.contains("Windows"))
        assertFalse(script.contains("Win32"))
        assertFalse(script.contains("userAgentData"))
        assertFalse(script.contains("mobile: false"))
        assertFalse(script.contains("navigator"))
        val guardAt = script.indexOf("/i/flow/")
        val shimAt = script.indexOf(shim)
        assertTrue(guardAt >= 0)
        assertTrue(shimAt > guardAt)
        assertTrue(script.contains("/account/access"))
        assertTrue(script.contains("if ("))
        assertTrue(Injector.scriptWrapper("throw new Error('nope')").contains("X Video Tube"))
        val covered = Injector.documentStart(shim, "window.__xvtAppCoverInstalled = true;")
        val coveredGuard = covered.indexOf("/i/flow/")
        val coverAt = covered.indexOf("window.__xvtAppCoverInstalled = true;")
        val shimAfter = covered.indexOf(shim, coverAt)
        assertTrue(coverAt > coveredGuard)
        assertTrue(shimAfter > coverAt)
        val observed = Injector.documentStart(shim, "window.__xvtAppCoverInstalled = true;", "window.__xvtGraphqlObserverInstalled = true;")
        val observerAt = observed.indexOf("window.__xvtGraphqlObserverInstalled = true;")
        val guardAtObserved = observed.indexOf("/i/flow/")
        assertTrue(observerAt >= 0)
        assertTrue(observerAt < guardAtObserved)
    }

    @Test
    fun removeGridDropsOverlayNodesAndTheaterClasses() {
        val js = Injector.removeGrid()
        assertTrue(js.contains("xvt-overlay-on"))
        assertTrue(js.contains("xvt-theater"))
        assertTrue(js.contains("xvt-app-cover"))
        assertTrue(js.contains("xvtCover"))
        assertTrue(js.contains("[id^='xvt-']"))
        assertTrue(js.contains(".remove()"))
    }
}
