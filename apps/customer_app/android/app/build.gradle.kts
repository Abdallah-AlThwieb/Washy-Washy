import java.util.Properties
import java.io.FileInputStream

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
    // Uncomment once google-services.json is in place (see docs/08-api-keys.md).
    // id("com.google.gms.google-services")
    // id("com.google.firebase.crashlytics")
}

/**
 * Release signing.
 *
 * Credentials come from android/key.properties, which is gitignored. CI writes
 * that file from secrets at build time. If it is absent — a fresh clone, or a
 * developer running `flutter run --release` locally — we fall back to the debug
 * keystore so the build still works; it simply cannot be uploaded to Play.
 */
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
val hasReleaseKeystore = keystorePropertiesFile.exists()
if (hasReleaseKeystore) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}

android {
    namespace = "jo.bariq.bariq_customer"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // Lets the newer date/time APIs run on older Android versions.
        isCoreLibraryDesugaringEnabled = true
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        applicationId = "jo.bariq.bariq_customer"
        // 23 covers effectively the whole Jordanian handset base while giving
        // us modern crypto and the Keystore-backed secure storage we rely on.
        minSdk = maxOf(flutter.minSdkVersion, 23)
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName

        // Injected into AndroidManifest as ${MAPS_API_KEY}. Supplied by CI as
        // -Pmaps.key=... so the key is never committed.
        manifestPlaceholders["MAPS_API_KEY"] =
            (project.findProperty("maps.key") as String?)
                ?: System.getenv("MAPS_API_KEY")
                ?: ""

        // Arabic and English only — keeps the bundle small.
        resourceConfigurations += setOf("en", "ar")
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }

            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }

        debug {
            // Lets a debug build sit on the same device as a release build.
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    bundle {
        // Play delivers only the density and ABI each device needs. Language
        // splits are disabled: users switch between Arabic and English inside
        // the app, and a split would leave one of them missing.
        language { enableSplit = false }
        density { enableSplit = true }
        abi { enableSplit = true }
    }

    packaging {
        resources {
            excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
        }
    }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.2")
}

flutter {
    source = "../.."
}
