package com.steveknowsweb.xvideotube

import org.json.JSONObject

/**
 * What gets injected into an x.com / twitter.com document, and in what order.
 * The shim has to exist before content.js. content.css has to exist before
 * the mobile overrides, or the phone rules lose the cascade.
 */
object Injector {
    enum class Kind { SCRIPT, STYLE }

    data class Step(val name: String, val kind: Kind)

    val steps: List<Step> = listOf(
        Step("xvt-shim.js", Kind.SCRIPT),
        Step("content.css", Kind.STYLE),
        Step("xvt-mobile.css", Kind.STYLE),
        Step("content.js", Kind.SCRIPT)
    )

    fun styleElementId(assetName: String): String {
        val stem = assetName.substringBeforeLast('.')
        return "xvt-css-$stem"
    }

    /** Inserts a stylesheet element. x.com allows unsafe-inline styles. */
    fun styleInstaller(elementId: String, css: String): String {
        val id = JSONObject.quote(elementId)
        val body = JSONObject.quote(css)
        return "(function(){var id=$id;if(document.getElementById(id))return;var node=document.createElement('style');node.id=id;node.appendChild(document.createTextNode($body));(document.head||document.documentElement).appendChild(node);})();"
    }

    /**
     * Runs at document start. The storage shim is skipped on the login and
     * challenge paths: it sets chrome.runtime.id, and that fingerprint makes
     * the login screen bounce. Navigator identity is not rewritten here. The
     * WebView's Chrome Android user agent and Android client hints are set
     * on the WebSettings before the page loads.
     */
    fun documentStart(shimSource: String, coverSource: String = "", observerSource: String = ""): String {
        val guard = NavigationPolicy.loginGuardJs()
        val cover = if (coverSource.isBlank()) "" else "try { $coverSource } catch (e) {}"
        // The observer only watches fetch. It stays off the login fingerprint
        // path with the shim, and it still installs when login later becomes
        // Home in the same document.
        val observer = if (observerSource.isBlank()) "" else "try { $observerSource } catch (e) {}"
        return """
            (function(){
              try {
                var path = (location.pathname || "").toLowerCase();
                if (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
                $observer
                if ($guard) return;
                $cover
                $shimSource
              } catch (e) {}
            })();
        """.trimIndent()
    }

    fun scriptWrapper(source: String): String {
        return "(function(){try{\n$source\n}catch(e){console.error('X Video Tube', e && e.stack ? e.stack : e);}})();"
    }

    /**
     * Drops the grid nodes content.js already inserted. content.js keeps a
     * timer that would put them back, so the WebView still reloads after this
     * when the page has become a logged-out or login screen.
     */
    fun removeGrid(): String {
        return """
            (function(){
              var root = document.documentElement;
              if (!root) return;
              root.classList.remove("xvt-overlay-on", "xvt-theater", "xvt-theater-active", "xvt-app-cover");
              try { localStorage.removeItem("xvtCover"); } catch (e) {}
              try { sessionStorage.removeItem("xvt:coverNext"); } catch (e) {}
              var nodes = root.querySelectorAll("[id^='xvt-']");
              for (var i = nodes.length - 1; i >= 0; i--) nodes[i].remove();
            })();
        """.trimIndent()
    }
}
