import com.android.build.gradle.internal.api.BaseVariantOutputImpl

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The extension at the repo root is the source of truth. These tasks copy
// content.js, content.css, app-cover.js, and icons/icon128.png into the
// build. Do not commit a second copy under android/.
val extensionRoot = rootProject.projectDir.parentFile
val extensionJs = extensionRoot.resolve("content.js")
val extensionCss = extensionRoot.resolve("content.css")
val extensionCover = extensionRoot.resolve("app-cover.js")
val extensionObserver = extensionRoot.resolve("page-graphql.js")
val iconPng = extensionRoot.resolve("icons/icon128.png")

val sideloadKeystore = rootProject.file("keystore/x-video-tube-sideload.jks")
val releaseKeystorePath = System.getenv("XVT_KEYSTORE_FILE")?.takeIf { it.isNotBlank() }

android {
    namespace = "com.steveknowsweb.xvideotube"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.steveknowsweb.xvideotube"
        minSdk = 26
        targetSdk = 35
        versionCode = 197
        versionName = "1.8.18"
    }

    signingConfigs {
        // Public sideload key, checked in so release APKs install over each
        // other when GitHub secrets are not set. See android/README.md.
        create("sideload") {
            storeFile = sideloadKeystore
            storePassword = "xvideotube"
            keyAlias = "xvideotube"
            keyPassword = "xvideotube"
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
        create("releaseUpload") {
            if (releaseKeystorePath != null) {
                storeFile = file(releaseKeystorePath)
                storePassword = System.getenv("XVT_KEYSTORE_PASSWORD").orEmpty()
                keyAlias = System.getenv("XVT_KEY_ALIAS").orEmpty().ifBlank { "xvideotube" }
                keyPassword = System.getenv("XVT_KEY_PASSWORD").orEmpty()
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("sideload")
        }
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val upload = signingConfigs.getByName("releaseUpload")
            signingConfig = if (upload.storeFile?.isFile == true) upload else signingConfigs.getByName("sideload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    lint {
        abortOnError = true
        // Theme items for newer platform versions are ignored on API 26.
        disable += "UnusedAttribute"
    }

    applicationVariants.configureEach {
        val apkVersion = versionName
        outputs.configureEach {
            (this as BaseVariantOutputImpl).outputFileName = "X-Video-Tube-$apkVersion.apk"
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

androidComponents {
    onVariants { variant ->
        val cap = variant.name.replaceFirstChar { it.uppercaseChar() }

        val syncAssets = tasks.register<SyncExtensionAssetsTask>("sync${cap}ExtensionAssets") {
            contentJs.set(extensionJs)
            contentCss.set(extensionCss)
            appCover.set(extensionCover)
            pageGraphql.set(extensionObserver)
        }
        variant.sources.assets?.addGeneratedSourceDirectory(syncAssets, SyncExtensionAssetsTask::getOutputDirectory)

        val icons = tasks.register<GenerateLauncherIconsTask>("generate${cap}LauncherIcons") {
            sourceIcon.set(iconPng)
        }
        variant.sources.res?.addGeneratedSourceDirectory(icons, GenerateLauncherIconsTask::getOutputDirectory)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
    // The unit-test android.jar stubs org.json. The real class is in the platform
    // on a phone. Tests use the upstream library, which matches the methods we call.
    testImplementation("org.json:json:20240303")
}

tasks.withType<org.gradle.api.tasks.testing.Test>().configureEach {
    val jsonFirst = classpath.files.filter { it.name.startsWith("json-") }
    if (jsonFirst.isNotEmpty()) {
        classpath = files(jsonFirst) + classpath
    }
}
