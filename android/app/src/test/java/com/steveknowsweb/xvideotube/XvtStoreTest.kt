package com.steveknowsweb.xvideotube

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class XvtStoreTest {
    private fun tempFile(): File {
        val dir = Files.createTempDirectory("xvt-store").toFile()
        return File(dir, "storage.json")
    }

    @Test
    fun getAppliesDefaultsAndSetRoundTripsThroughTheFile() {
        val file = tempFile()
        val store = XvtStore(file)
        val defaults = store.query(
            """{"kind":"defaults","defaults":{"xvtEnabled":true,"xvtAutoplay":true,"xvtPinnedChannels":[]}}"""
        )
        val first = JSONObject(defaults)
        assertTrue(first.getBoolean("xvtEnabled"))
        assertTrue(first.getBoolean("xvtAutoplay"))
        assertEquals(0, first.getJSONArray("xvtPinnedChannels").length())

        val changes = JSONObject(
            store.update(
                """{"xvtEnabled":false,"xvtPinnedChannels":[{"handle":"ada","name":"Ada","avatar":""}]}"""
            )
        )
        assertFalse(changes.getJSONObject("xvtEnabled").getBoolean("newValue"))
        assertFalse(changes.getJSONObject("xvtEnabled").has("oldValue"))
        assertEquals(
            "ada",
            changes.getJSONObject("xvtPinnedChannels").getJSONArray("newValue").getJSONObject(0).getString("handle")
        )

        val again = XvtStore(file)
        val loaded = JSONObject(
            again.query("""{"kind":"defaults","defaults":{"xvtEnabled":true,"xvtAutoplay":true}}""")
        )
        assertFalse(loaded.getBoolean("xvtEnabled"))
        assertTrue(loaded.getBoolean("xvtAutoplay"))
        val pins = JSONObject(again.query("""{"kind":"defaults","defaults":{"xvtPinnedChannels":[]}}"""))
        assertEquals("ada", pins.getJSONArray("xvtPinnedChannels").getJSONObject(0).getString("handle"))

        val flipped = JSONObject(again.update("""{"xvtEnabled":true}"""))
        assertTrue(flipped.getJSONObject("xvtEnabled").getBoolean("newValue"))
        assertFalse(flipped.getJSONObject("xvtEnabled").getBoolean("oldValue"))
    }

    @Test
    fun stringAndArrayQueriesOmitMissingKeys() {
        val store = XvtStore(tempFile())
        store.update("""{"xvtEnabled":true}""")
        val one = JSONObject(store.query("""{"kind":"key","key":"xvtEnabled"}"""))
        assertTrue(one.getBoolean("xvtEnabled"))
        val missing = JSONObject(store.query("""{"kind":"key","key":"xvtAutoplay"}"""))
        assertFalse(missing.has("xvtAutoplay"))
        val many = JSONObject(store.query("""{"kind":"keys","keys":["xvtEnabled","xvtAutoplay"]}"""))
        assertTrue(many.has("xvtEnabled"))
        assertFalse(many.has("xvtAutoplay"))
        val all = JSONObject(store.query("""{"kind":"all"}"""))
        assertTrue(all.getBoolean("xvtEnabled"))
    }

    @Test
    fun userPreferencesSurviveReload() {
        val file = tempFile()
        val store = XvtStore(file)
        store.update("""{"xvtAutoTranslate":false,"xvtAutoTranslateUserSet":true,"xvtChromeMenus":true,"xvtViewMode":"read","xvtAutoplay":false}""")
        val again = XvtStore(file)
        val loaded = JSONObject(
            again.query("""{"kind":"defaults","defaults":{"xvtAutoTranslate":null,"xvtAutoTranslateUserSet":null,"xvtChromeMenus":null,"xvtViewMode":null,"xvtAutoplay":true}}""")
        )
        assertFalse(loaded.getBoolean("xvtAutoTranslate"))
        assertTrue(loaded.getBoolean("xvtAutoTranslateUserSet"))
        assertTrue(loaded.getBoolean("xvtChromeMenus"))
        assertEquals("read", loaded.getString("xvtViewMode"))
        assertFalse(loaded.getBoolean("xvtAutoplay"))
    }

    @Test
    fun ignoresPrototypeKeys() {
        val store = XvtStore(tempFile())
        val changes = JSONObject(
            store.update("""{"__proto__":{"polluted":true},"constructor":"no","prototype":1,"xvtEnabled":true}""")
        )
        assertEquals(listOf("xvtEnabled"), changes.keys().asSequence().toList())
        val all = JSONObject(store.query("""{"kind":"all"}"""))
        assertFalse(all.has("__proto__"))
        assertFalse(all.has("constructor"))
        assertFalse(all.has("polluted"))
        assertTrue(all.getBoolean("xvtEnabled"))
    }

    @Test
    fun malformedPayloadsDoNotThrow() {
        val store = XvtStore(tempFile())
        assertEquals("{}", store.query("not json"))
        assertEquals("{}", store.update("[1,2,3]"))
        assertEquals("{}", store.update(null))
    }
}
