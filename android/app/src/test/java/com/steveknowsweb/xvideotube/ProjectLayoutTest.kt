package com.steveknowsweb.xvideotube

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The Android project must not keep its own copy of the extension. Gradle
 * copies content.js, content.css, and icons/icon128.png at build time.
 */
class ProjectLayoutTest {
    private val moduleDir = File(".").canonicalFile
    private val repoRoot = checkNotNull(moduleDir.parentFile?.parentFile)

    @Test
    fun extensionFilesStayAtTheRepoRoot() {
        assertTrue(File(repoRoot, "content.js").isFile)
        assertTrue(File(repoRoot, "content.css").isFile)
        assertTrue(File(repoRoot, "app-cover.js").isFile)
        assertTrue(File(repoRoot, "icons/icon128.png").isFile)
        assertFalse(File(moduleDir, "src/main/assets/content.js").exists())
        assertFalse(File(moduleDir, "src/main/assets/content.css").exists())
        val gradle = File(moduleDir, "build.gradle.kts").readText()
        assertTrue(gradle.contains("content.js"))
        assertTrue(gradle.contains("content.css"))
        assertTrue(gradle.contains("app-cover.js"))
        assertTrue(gradle.contains("icons/icon128.png"))
        assertTrue(gradle.contains("versionName = \"1.8.12\""))
        assertTrue(gradle.contains("versionCode = 191"))
        assertTrue(gradle.contains("minSdk = 26"))
        assertTrue(gradle.contains("targetSdk = 35"))
        assertTrue(gradle.contains("com.steveknowsweb.xvideotube"))
        val manifest = File(repoRoot, "manifest.json").readText()
        assertTrue(manifest.contains("\"version\": \"1.8.12\""))
        assertTrue(manifest.contains("\"name\": \"MorphX: Watch, Read & Mosaic Views for X\""))
        assertTrue(manifest.contains("\"description\": \"Give x.com a whole new look with Watch (video grid), Read (clean threads), and Mosaic (photo wall). Free, open source.\""))
        val script = File(repoRoot, "content.js").readText()
        assertTrue(script.contains("unionBookmarkVideos"))
        assertTrue(script.contains("bookmarkPool(pending, 3"))
        assertTrue(script.contains("Loading folders "))
        assertTrue(script.contains("function removeKnownBookmark"))
        assertTrue(script.contains("DeleteBookmark"))
        assertTrue(script.contains("CreateBookmark"))
        assertTrue(script.contains("Removed from bookmarks"))
        assertTrue(script.contains("xvt-studio-tabs"))
        assertTrue(script.contains("xvt-studio-comments"))
        assertTrue(script.contains("statsCommentsForStudio"))
        assertTrue(script.contains("statsCommentShouldCapture"))
        assertTrue(script.contains("studioVideoMatchesHandle"))
        assertTrue(script.contains("Change @handle"))
        assertTrue(script.contains("loadCreatorStudio(overrideHandle)"))
        assertTrue(script.contains("/i/api/1.1/account/settings.json"))
        assertTrue(script.contains("UserByRestId"))
        assertTrue(script.contains("Auto-detect"))
        assertTrue(script.contains("Open on X"))
        assertTrue(script.contains("function openOnXUrl"))
        assertTrue(script.contains("xvt:nativePost"))
        assertTrue(script.contains("xvt=native") || script.contains("\"native\""))
        val activityNative = File(moduleDir, "src/main/java/com/steveknowsweb/xvideotube/MainActivity.kt").readText()
        assertTrue(activityNative.contains("NavigationPolicy.nativePostUrl"))
        assertTrue(script.contains("No comments captured yet"))
        assertTrue(script.contains("notifications/mentions.json"))
        assertTrue(script.contains("SearchByRawQuery"))
        assertTrue(script.contains("TweetDetail"))
        assertTrue(script.contains("statsCommentsFromMentions"))
        assertTrue(script.contains("All posts"))
        assertTrue(script.contains("DeleteTweet"))
        assertFalse(script.contains("Save debug file"))
        assertTrue(script.contains("xvt-search-row"))
        assertTrue(script.contains("[searchForm, postBtn, normalBtn, gridTipBtn, gridMenuBtn]"))
        assertTrue(script.contains("xvt-tip-heart"))
        assertTrue(script.contains("Leave a tip"))
        assertTrue(script.contains("text: \"Mosaic\""))
        assertTrue(script.contains("Pin to Mosaic"))
        assertTrue(script.contains("xvt-mosaic-wall"))
        val bridge = File(moduleDir, "src/main/java/com/steveknowsweb/xvideotube/XvtJsBridge.kt").readText()
        assertTrue(bridge.contains("fun saveVideo"))
        assertTrue(bridge.contains("fun openComposer"))
        assertTrue(bridge.contains("DIRECTORY_DOWNLOADS"))
        assertTrue(script.contains("https://x.com/compose/post"))
        val activity = File(moduleDir, "src/main/java/com/steveknowsweb/xvideotube/MainActivity.kt").readText()
        assertTrue(activity.contains("onShowFileChooser"))
        assertTrue(script.contains("xvt-bookmarks-folders"))
        assertFalse(script.contains("xvt-folder-sheet"))
        val mobile = File(moduleDir, "src/main/assets/xvt-mobile.css").readText()
        assertFalse(mobile.contains(".xvt-folder-sheet"))
        assertFalse(mobile.contains("#xvt-bookmarks .xvt-bookmarks-list"))
        assertTrue(mobile.contains(".xvt-mosaic-wall"))
    }

    @Test
    fun updateInstallUsesTheCacheFileProvider() {
        val manifest = File(moduleDir, "src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android.permission.REQUEST_INSTALL_PACKAGES"))
        assertTrue(manifest.contains("\${applicationId}.fileprovider"))
        assertTrue(manifest.contains("@xml/file_paths"))
        val paths = File(moduleDir, "src/main/res/xml/file_paths.xml").readText()
        assertTrue(paths.contains("<cache-path name=\"updates\" path=\"updates/\" />"))
    }

    @Test
    fun shimCoversTheCallsContentJsMakes() {
        val shim = File(moduleDir, "src/main/assets/xvt-shim.js").readText()
        assertTrue(shim.contains("chrome.storage.local"))
        assertTrue(shim.contains("storageGet"))
        assertTrue(shim.contains("storageSet"))
        assertTrue(shim.contains("chrome.runtime.onMessage"))
        assertTrue(shim.contains("xvt-command-toggle"))
        assertTrue(shim.contains("setTimeout"))
        assertTrue(shim.contains("__xvtAndroidShim"))
        val mobile = File(moduleDir, "src/main/assets/xvt-mobile.css").readText()
        assertTrue(mobile.contains("--xvt-stage-top"))
        assertTrue(mobile.contains("--xvt-stage-bottom"))
        assertTrue(mobile.contains("min-height: 44px"))
        assertTrue(mobile.contains(".xvt-pinned-x"))
        assertTrue(mobile.contains("touch-action: manipulation"))
        assertTrue(mobile.contains("orientation: landscape"))
        assertTrue(mobile.contains("#xvt-comments-drawer"))
        assertTrue(mobile.contains("#xvt-watch-remove .xvt-watch-action-label"))
        assertTrue(mobile.contains(".xvt-studio-tab"))
        assertTrue(mobile.contains(".xvt-studio-comment-link"))
        assertTrue(mobile.contains(".xvt-studio-change-handle"))
        assertTrue(mobile.contains(".xvt-studio-auto-handle"))
        assertTrue(mobile.contains("#xvt-theater-bar"))
        val mediaAt = mobile.indexOf("@media")
        assertTrue(mediaAt > 0)
        assertTrue(mobile.indexOf("#xvt-theater-bar") < mediaAt)
        assertTrue(mobile.indexOf("overflow-x: auto") < mediaAt)
        assertTrue(mobile.indexOf(".xvt-bar-spacer") < mediaAt)
        assertTrue(mobile.indexOf(".xvt-theater-title") < mediaAt)
        assertTrue(mobile.indexOf(".xvt-comments-btn") < mediaAt)
    }
}
