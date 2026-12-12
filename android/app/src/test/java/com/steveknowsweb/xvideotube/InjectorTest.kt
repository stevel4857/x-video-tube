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
    fun documentStartSpoofsDesktopChromeAndSkipsTheShimOnLogin() {
        val shim = "window.__xvtAndroidShim = true;"
        val script = Injector.documentStart(UserAgent.DESKTOP, shim)
        assertTrue(script.contains(UserAgent.DESKTOP))
        assertTrue(script.contains("mobile: false"))
        assertTrue(script.contains("platform: \"Windows\""))
        assertTrue(script.contains("Google Chrome"))
        assertFalse(script.contains("Android WebView"))
        val guardAt = script.indexOf("/i/flow/")
        val shimAt = script.indexOf(shim)
        assertTrue(guardAt >= 0)
        assertTrue(shimAt > guardAt)
        assertTrue(script.contains("/account/access"))
        assertTrue(script.contains("if ("))
        assertTrue(Injector.scriptWrapper("throw new Error('nope')").contains("X Video Tube"))
    }
}
