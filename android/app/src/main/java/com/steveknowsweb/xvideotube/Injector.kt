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
     * Runs at document start so X reads a desktop user agent before its own
     * scripts. The storage shim is skipped on the login and challenge paths:
     * it sets chrome.runtime.id, and that fingerprint makes the login screen
     * bounce. The user-agent spoof still runs there so the page and the HTTP
     * client hints agree.
     */
    fun documentStart(userAgent: String, shimSource: String): String {
        val guard = NavigationPolicy.loginGuardJs()
        return uaSpoof(userAgent) + "\n" + """
            (function(){
              try {
                var path = (location.pathname || "").toLowerCase();
                if (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
                if ($guard) return;
                $shimSource
              } catch (e) {}
            })();
        """.trimIndent()
    }

    fun uaSpoof(userAgent: String): String {
        val quoted = JSONObject.quote(userAgent)
        val brands = UserAgent.CHROME_BRANDS.joinToString(",\n") { brand ->
            "{ brand: ${JSONObject.quote(brand.name)}, version: ${JSONObject.quote(brand.major)} }"
        }
        val platform = JSONObject.quote(UserAgent.PLATFORM)
        val platformVersion = JSONObject.quote(UserAgent.PLATFORM_VERSION)
        val architecture = JSONObject.quote(UserAgent.ARCHITECTURE)
        val fullVersion = JSONObject.quote(UserAgent.CHROME_FULL)
        return """
            (function(){
              var ua = $quoted;
              function define(obj, prop, value) {
                try {
                  Object.defineProperty(obj, prop, { get: function(){ return value; }, configurable: true });
                } catch (e) {}
              }
              try {
                define(navigator, "userAgent", ua);
                define(navigator, "appVersion", ua.replace(/^Mozilla\//, ""));
                define(navigator, "platform", "Win32");
                define(navigator, "vendor", "Google Inc.");
                if (navigator.userAgentData) {
                  var brands = [
                    $brands
                  ];
                  define(navigator, "userAgentData", {
                    brands: brands,
                    mobile: false,
                    platform: $platform,
                    toJSON: function(){ return { brands: brands, mobile: false, platform: $platform }; },
                    getHighEntropyValues: function(){
                      return Promise.resolve({
                        brands: brands,
                        mobile: false,
                        platform: $platform,
                        platformVersion: $platformVersion,
                        architecture: $architecture,
                        bitness: "${UserAgent.BITNESS}",
                        model: "",
                        uaFullVersion: $fullVersion,
                        fullVersionList: brands
                      });
                    }
                  });
                }
              } catch (e) {}
            })();
        """.trimIndent()
    }

    fun scriptWrapper(source: String): String {
        return "(function(){try{\n$source\n}catch(e){console.error('X Video Tube', e && e.stack ? e.stack : e);}})();"
    }
}
