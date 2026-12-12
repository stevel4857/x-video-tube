# Release builds do not minify. Kept so a later minify pass does not strip the bridge.
-keepclassmembers class com.steveknowsweb.xvideotube.XvtJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
