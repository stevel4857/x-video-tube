package com.steveknowsweb.xvideotube

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File

/**
 * File-backed chrome.storage.local. The get/set shape matches
 * desktop/lib/storage.js: an object argument is a defaults map, missing keys
 * are omitted for string and array queries, and onChanged omits oldValue
 * when the key is new. Prototype keys are ignored.
 */
class XvtStore(private val file: File) {
    private val lock = Any()
    private var data = JSONObject()

    init {
        load()
    }

    fun query(payload: String?): String = synchronized(lock) {
        val spec = parseObject(payload) ?: return "{}"
        val result = JSONObject()
        when (spec.optString("kind")) {
            "all" -> copyAll(result)
            "key" -> {
                val key = spec.optString("key")
                if (allowed(key) && data.has(key)) result.put(key, clone(data.get(key)))
            }
            "keys" -> {
                val keys = spec.optJSONArray("keys") ?: JSONArray()
                for (i in 0 until keys.length()) {
                    val key = keys.optString(i)
                    if (allowed(key) && data.has(key)) result.put(key, clone(data.get(key)))
                }
            }
            "defaults" -> {
                val defaults = spec.optJSONObject("defaults") ?: JSONObject()
                val names = defaults.keys()
                while (names.hasNext()) {
                    val key = names.next()
                    if (!allowed(key)) continue
                    val value = if (data.has(key)) data.get(key) else defaults.get(key)
                    result.put(key, clone(value))
                }
            }
            else -> return "{}"
        }
        result.toString()
    }

    /** Returns the chrome.storage.onChanged map for area "local". */
    fun update(itemsJson: String?): String = synchronized(lock) {
        val items = parseObject(itemsJson) ?: return "{}"
        val changes = JSONObject()
        var dirty = false
        val names = items.keys()
        while (names.hasNext()) {
            val key = names.next()
            if (!allowed(key)) continue
            val had = data.has(key)
            val oldValue = if (had) clone(data.get(key)) else null
            val newValue = clone(items.get(key))
            data.put(key, clone(newValue))
            val change = JSONObject()
            change.put("newValue", clone(newValue))
            if (had) change.put("oldValue", oldValue)
            changes.put(key, change)
            dirty = true
        }
        if (dirty) save()
        changes.toString()
    }

    private fun copyAll(into: JSONObject) {
        val names = data.keys()
        while (names.hasNext()) {
            val key = names.next()
            if (!allowed(key)) continue
            into.put(key, clone(data.get(key)))
        }
    }

    private fun load() {
        if (!file.isFile) return
        try {
            val parsed = JSONObject(file.readText())
            val next = JSONObject()
            val names = parsed.keys()
            while (names.hasNext()) {
                val key = names.next()
                if (!allowed(key)) continue
                next.put(key, clone(parsed.get(key)))
            }
            data = next
        } catch (_: Exception) {
            data = JSONObject()
        }
    }

    private fun save() {
        val dir = file.parentFile
        if (dir != null && !dir.isDirectory) dir.mkdirs()
        val tmp = File(dir ?: file.absoluteFile.parentFile, file.name + ".tmp")
        tmp.writeText(data.toString())
        if (!tmp.renameTo(file)) {
            tmp.copyTo(file, overwrite = true)
            tmp.delete()
        }
    }

    private fun parseObject(text: String?): JSONObject? {
        if (text.isNullOrBlank()) return null
        return try {
            val value = JSONTokener(text).nextValue()
            if (value is JSONObject) value else null
        } catch (_: Exception) {
            null
        }
    }

    private fun allowed(key: String): Boolean {
        return key.isNotEmpty() && key !in BLOCKED
    }

    private fun clone(value: Any?): Any? {
        if (value == null || value === JSONObject.NULL) return JSONObject.NULL
        return when (value) {
            is JSONObject -> JSONObject(value.toString())
            is JSONArray -> JSONArray(value.toString())
            else -> value
        }
    }

    private companion object {
        val BLOCKED = setOf("__proto__", "constructor", "prototype")
    }
}
