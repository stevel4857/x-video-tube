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
     * scripts. The storage shim is included here too; it is safe to run again
     * later if this injection did not stick.
     */
    fun documentStart(userAgent: String, shimSource: String): String {
        return uaSpoof(userAgent) + "\n" + shimSource
    }

    fun uaSpoof(userAgent: String): String {
        val quoted = JSONObject.quote(userAgent)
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
                    { brand: "Chromium", version: "142" },
                    { brand: "Google Chrome", version: "142" },
                    { brand: "Not_A Brand", version: "24" }
                  ];
                  define(navigator, "userAgentData", {
                    brands: brands,
                    mobile: false,
                    platform: "Windows",
                    toJSON: function(){ return { brands: brands, mobile: false, platform: "Windows" }; },
                    getHighEntropyValues: function(){
                      return Promise.resolve({
                        brands: brands,
                        mobile: false,
                        platform: "Windows",
                        platformVersion: "15.0.0",
                        architecture: "x86",
                        bitness: "64",
                        model: "",
                        uaFullVersion: "142.0.0.0",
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
