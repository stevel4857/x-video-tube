package com.steveknowsweb.xvideotube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateCheckerTest {
    @Test
    fun comparesSemanticVersionsNumerically() {
        val older = UpdateChecker.SemVer.parse("1.5.9")!!
        val newerPatch = UpdateChecker.SemVer.parse("1.5.10")!!
        val newerMinor = UpdateChecker.SemVer.parse("1.10.0")!!
        val newerMajor = UpdateChecker.SemVer.parse("2.0.0")!!
        assertTrue(newerPatch > older)
        assertTrue(newerMinor > newerPatch)
        assertTrue(newerMajor > newerMinor)
        assertEquals(0, newerPatch.compareTo(UpdateChecker.SemVer.parse("1.5.10")!!))
        assertTrue(UpdateChecker.SemVer.parse("1.0.0")!! < UpdateChecker.SemVer.parse("1.0.1")!!)
        assertTrue(UpdateChecker.SemVer.parse("1.0.1")!! < UpdateChecker.SemVer.parse("1.1.0")!!)
        assertTrue(UpdateChecker.SemVer.parse("1.1.0")!! < UpdateChecker.SemVer.parse("2.0.0")!!)
    }

    @Test
    fun parsesOnlyMajorMinorPatch() {
        assertEquals(UpdateChecker.SemVer(1, 5, 5), UpdateChecker.SemVer.parse("1.5.5"))
        assertEquals(UpdateChecker.SemVer(1, 5, 5), UpdateChecker.SemVer.parse(" 1.5.5 "))
        assertNull(UpdateChecker.SemVer.parse("v1.5.5"))
        assertNull(UpdateChecker.SemVer.parse("1.5"))
        assertNull(UpdateChecker.SemVer.parse("1.5.5-android"))
        assertNull(UpdateChecker.SemVer.parse(""))
        assertNull(UpdateChecker.SemVer.parse(null))
        assertEquals(UpdateChecker.SemVer(1, 5, 4), UpdateChecker.versionFromTag("v1.5.4-android"))
        assertEquals(UpdateChecker.SemVer(1, 5, 0), UpdateChecker.versionFromTag("v1.5.0-desktop"))
        assertEquals(UpdateChecker.SemVer(1, 5, 1), UpdateChecker.versionFromTag("1.5.1"))
        assertNull(UpdateChecker.versionFromTag("v1.5-android"))
        assertEquals(UpdateChecker.SemVer(1, 5, 5), UpdateChecker.versionFromApkName("X-Video-Tube-1.5.5.apk"))
        assertNull(UpdateChecker.versionFromApkName("X-Video-Tube-Setup-1.5.5.exe"))
        assertNull(UpdateChecker.versionFromApkName("X-Video-Tube-1.5.5-portable.exe"))
    }

    @Test
    fun queriesTheReleasesListRatherThanLatest() {
        assertEquals(
            "https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15",
            UpdateChecker.RELEASES_URL
        )
        assertFalse(UpdateChecker.RELEASES_URL.contains("/releases/latest"))
    }

    @Test
    fun choosesTheNewestApkAndIgnoresDesktopDraftsAndPrereleases() {
        val json = """
            [
              {
                "tag_name": "v9.0.0-desktop",
                "draft": false,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v9.0.0-desktop",
                "assets": [
                  {
                    "name": "X-Video-Tube-Setup-9.0.0.exe",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v9.0.0-desktop/X-Video-Tube-Setup-9.0.0.exe"
                  },
                  {
                    "name": "X-Video-Tube-9.0.0-portable.exe",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v9.0.0-desktop/X-Video-Tube-9.0.0-portable.exe"
                  },
                  {
                    "name": "X-Video-Tube-9.0.0.dmg",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v9.0.0-desktop/X-Video-Tube-9.0.0.dmg"
                  },
                  {
                    "name": "X-Video-Tube-9.0.0.AppImage",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v9.0.0-desktop/X-Video-Tube-9.0.0.AppImage"
                  }
                ]
              },
              {
                "tag_name": "v1.5.6-android",
                "draft": true,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.6-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.5.6.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.5.6-android/X-Video-Tube-1.5.6.apk"
                  }
                ]
              },
              {
                "tag_name": "v1.5.5-android",
                "draft": false,
                "prerelease": true,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.5-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.5.5.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.5.5-android/X-Video-Tube-1.5.5.apk"
                  }
                ]
              },
              {
                "tag_name": "v1.5.4-android",
                "draft": false,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.4-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.5.4.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.5.4-android/X-Video-Tube-1.5.4.apk"
                  }
                ]
              },
              {
                "tag_name": "v1.5.3-android",
                "draft": false,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.3-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.6.2.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.5.3-android/X-Video-Tube-1.6.2.apk"
                  }
                ]
              }
            ]
        """.trimIndent()

        val offer = (UpdateChecker.interpretReleases(json, "1.5.0") as UpdateChecker.CheckResult.Update).offer
        assertEquals("1.6.2", offer.versionName)
        assertEquals("X-Video-Tube-1.6.2.apk", offer.assetName)
        assertTrue(offer.downloadUrl.endsWith("/X-Video-Tube-1.6.2.apk"))
        assertEquals(UpdateChecker.CheckResult.UpToDate, UpdateChecker.interpretReleases(json, "1.6.2"))
        assertEquals(UpdateChecker.CheckResult.UpToDate, UpdateChecker.interpretReleases(json, "9.0.0"))
    }

    @Test
    fun usesTheTagWhenTheApkNameHasNoVersion() {
        val json = """
            [
              {
                "tag_name": "v1.8.0-android",
                "draft": false,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.0-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-release.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.8.0-android/X-Video-Tube-release.apk"
                  }
                ]
              }
            ]
        """.trimIndent()
        val offer = (UpdateChecker.interpretReleases(json, "1.7.0") as UpdateChecker.CheckResult.Update).offer
        assertEquals("1.8.0", offer.versionName)
        assertEquals("X-Video-Tube-release.apk", offer.assetName)
    }

    @Test
    fun skipsAnUnsafeDownloadAndKeepsAnOlderSafeApk() {
        val json = """
            [
              {
                "tag_name": "v1.8.0-android",
                "draft": false,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.8.0-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.8.0.apk",
                    "browser_download_url": "http://github.com/stevel4857/x-video-tube/releases/download/v1.8.0-android/X-Video-Tube-1.8.0.apk"
                  }
                ]
              },
              {
                "tag_name": "v1.7.0-android",
                "draft": false,
                "prerelease": false,
                "html_url": "https://github.com/stevel4857/x-video-tube/releases/tag/v1.7.0-android",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.7.0.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.7.0-android/X-Video-Tube-1.7.0.apk"
                  }
                ]
              }
            ]
        """.trimIndent()
        val offer = (UpdateChecker.interpretReleases(json, "1.5.5") as UpdateChecker.CheckResult.Update).offer
        assertEquals("1.7.0", offer.versionName)
    }

    @Test
    fun treatsABadPayloadAsFailureAndAnEmptyListAsCurrent() {
        assertEquals(UpdateChecker.CheckResult.Failed, UpdateChecker.interpretReleases("{ \"message\": \"rate limit\" }", "1.5.5"))
        assertEquals(UpdateChecker.CheckResult.Failed, UpdateChecker.interpretReleases("not json", "1.5.5"))
        assertEquals(UpdateChecker.CheckResult.Failed, UpdateChecker.interpretReleases("[]", "nope"))
        assertEquals(UpdateChecker.CheckResult.UpToDate, UpdateChecker.interpretReleases("[]", "1.5.5"))
    }

    @Test
    fun replacesAReleasePageThatIsNotThisRepository() {
        val json = """
            [
              {
                "tag_name": "v1.6.0-android",
                "draft": false,
                "prerelease": false,
                "html_url": "https://example.com/releases",
                "assets": [
                  {
                    "name": "X-Video-Tube-1.6.0.apk",
                    "browser_download_url": "https://github.com/stevel4857/x-video-tube/releases/download/v1.6.0-android/X-Video-Tube-1.6.0.apk"
                  }
                ]
              }
            ]
        """.trimIndent()
        val offer = (UpdateChecker.interpretReleases(json, "1.5.5") as UpdateChecker.CheckResult.Update).offer
        assertEquals(UpdateChecker.RELEASES_PAGE, offer.releasePageUrl)
    }

    @Test
    fun acceptsOnlyHttpsReleaseHosts() {
        val apk = "https://github.com/stevel4857/x-video-tube/releases/download/v1.5.5-android/X-Video-Tube-1.5.5.apk"
        assertTrue(UpdateChecker.isSafeDownloadUrl(apk))
        assertTrue(UpdateChecker.isSafeDownloadUrl("https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/abc?X-Amz-Algorithm=AWS4-HMAC-SHA256"))
        assertTrue(UpdateChecker.isSafeDownloadUrl("https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/1/abc"))
        assertTrue(UpdateChecker.isSafeReleasePage("https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.5-android"))
        assertTrue(UpdateChecker.isSafeReleasePage(UpdateChecker.RELEASES_PAGE))

        val rejected = listOf(
            "http://github.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.5.apk",
            "https://github.com.evil.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.5.apk",
            "https://objects.githubusercontent.com.evil.com/a",
            "https://release-assets.githubusercontent.com.evil.com/a",
            "https://evil.com/X-Video-Tube-1.5.5.apk",
            "https://api.github.com/repos/stevel4857/x-video-tube/releases?per_page=15",
            "https://github.com/other/repo/releases/download/v1/X-Video-Tube-1.5.5.apk",
            "https://github.com/stevel4857/x-video-tube/releases/tag/v1.5.5-android",
            "https://user:pass@github.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.5.apk",
            "https://evil.com@github.com/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.5.apk",
            "https://github.com:8443/stevel4857/x-video-tube/releases/download/v1/X-Video-Tube-1.5.5.apk",
            "javascript:alert(1)",
            "file:///tmp/X-Video-Tube-1.5.5.apk",
            "",
            "not a url"
        )
        for (url in rejected) {
            assertFalse(url, UpdateChecker.isSafeDownloadUrl(url))
        }
        assertFalse(UpdateChecker.isSafeReleasePage("http://github.com/stevel4857/x-video-tube/releases"))
        assertFalse(UpdateChecker.isSafeReleasePage("https://github.com/other/x-video-tube/releases"))
        assertEquals("X-Video-Tube-1.5.5.apk", UpdateChecker.safeApkFileName("X-Video-Tube-1.5.5.apk"))
        assertNull(UpdateChecker.safeApkFileName("../X-Video-Tube-1.5.5.apk"))
        assertNull(UpdateChecker.safeApkFileName("X-Video-Tube-1.5.5.exe"))
        assertNull(UpdateChecker.safeApkFileName("X-Video-Tube-1.5.5.apk/evil"))
    }
}
