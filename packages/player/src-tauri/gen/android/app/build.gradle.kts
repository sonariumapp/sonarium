import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val releaseKeystorePath = System.getenv("SONARIUM_KEYSTORE_PATH")
val releaseKeystoreFile = releaseKeystorePath
    ?.takeIf { it.isNotBlank() }
    ?.let { file(it) }
val releaseKeystorePassword = System.getenv("SONARIUM_KEYSTORE_PASSWORD")
val releaseKeyAlias = System.getenv("SONARIUM_KEY_ALIAS")
val releaseKeyPassword = System.getenv("SONARIUM_KEY_PASSWORD")

val hasReleaseSigning = releaseKeystoreFile?.exists() == true &&
    !releaseKeystorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank()

if (hasReleaseSigning) {
    logger.lifecycle("Release signing enabled (alias: $releaseKeyAlias)")
} else {
    logger.lifecycle("Release signing not configured; release APKs will be unsigned")
}

android {
    compileSdk = 36
    // NDK r28+ builds 64-bit libs with 16 KB ELF alignment by default.
    // Pin the same r28c used by CI and docs/reproducible-builds.md.
    ndkVersion = "28.2.13676358"
    namespace = "com.sonarium.app"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.sonarium.app"
        // Android 8.1 (Oreo) is the floor. The app relies on notification
        // channels, adaptive icons and java.time, so 8.0/7.x are not a
        // supported target even though Tauri itself can go lower.
        minSdk = 27
        targetSdk = 36
        // Tauri derives versionCode from the semver version but ignores
        // prerelease suffixes, so beta.1 and beta.2 both shipped 1000000.
        // Set bundle.android.versionCode in tauri.conf.json on every version
        // bump and keep it above the last shipped code.
        val versionCodeFromTauri = tauriProperties
            .getProperty("tauri.android.versionCode", "1000003")
            .toIntOrNull() ?: 1000003
        check(versionCodeFromTauri > 1_000_000) {
            "Android versionCode $versionCodeFromTauri is not greater than 1000000, " +
                "which beta.1 and beta.2 already used. Set bundle.android.versionCode " +
                "in packages/player/src-tauri/tauri.conf.json."
        }
        versionCode = versionCodeFromTauri
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = releaseKeystoreFile
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }
    buildTypes {
        getByName("debug") {
            applicationIdSuffix = ".debug"
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            packaging {
                resources {
                    // Debug-only Kotlin/coroutines artifacts that R8 leaves as
                    // raw resources; not used by the release app.
                    excludes.add("DebugProbesKt.bin")
                    excludes.add("kotlin-tooling-metadata.json")
                }
            }
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    packaging {
        jniLibs {
            // Android 15+ 16 KB page-size devices require uncompressed shared
            // libraries aligned on a 16 KB zip boundary. AGP 8.5.1+ handles
            // the alignment when native libs are stored uncompressed.
            useLegacyPackaging = false
        }
    }
}

android {
    applicationVariants.all {
        outputs.all {
            (this as com.android.build.gradle.internal.api.BaseVariantOutputImpl).outputFileName =
                "Sonarium-${versionName}-${flavorName}-${buildType.name}.apk"
        }
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // Installs the hand-authored Baseline Profile from src/main/baseline-prof.txt
    // at runtime; AGP packages the merged rules into assets/dexopt/baseline.prof.
    implementation("androidx.profileinstaller:profileinstaller:1.4.0")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-exoplayer-hls:1.8.0")
    implementation("androidx.media3:media3-session:1.8.0")
    implementation("androidx.media3:media3-common:1.8.0")
    add("githubImplementation", "androidx.media3:media3-cast:1.8.0")
    add("githubImplementation", "androidx.mediarouter:mediarouter:1.7.0")
    add("githubImplementation", "com.google.android.gms:play-services-cast-framework:22.0.0")
    implementation("com.github.TeamNewPipe:NewPipeExtractor:v0.27.1")
    implementation("com.github.woheller69:FreeDroidWarn:V1.14")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

val patchTauriConfig by tasks.registering {
    doLast {
        val tauriConf = file("src/main/assets/tauri.conf.json")
        if (tauriConf.exists()) {
            var text = tauriConf.readText()
            text = text.replace("\"pattern\":{\"use\":\"brownfield\"},", "")
            text = text.replace("\"pattern\":{\"use\":\"brownfield\"}", "")
            text = text.replace("\"capabilities\":[]", "\"capabilities\":[\"default\"]")
            tauriConf.writeText(text)
        }
    }
}

tasks.matching {
    (it.name.startsWith("merge") && it.name.endsWith("Assets")) ||
    it.name.startsWith("rustBuild")
}.configureEach {
    dependsOn(patchTauriConfig)
}

apply(from = "tauri.build.gradle.kts")