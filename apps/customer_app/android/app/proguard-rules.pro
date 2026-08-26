# ── Flutter / Dart ──────────────────────────────────────────────────────────
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }

# ── Firebase ────────────────────────────────────────────────────────────────
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**

# ── Google Maps ─────────────────────────────────────────────────────────────
-keep class com.google.android.gms.maps.** { *; }
-dontwarn com.google.android.gms.**

# ── Keep our own model classes ──────────────────────────────────────────────
# JSON is parsed by hand rather than by reflection, so this is belt-and-braces
# for any plugin that does reflect over them.
-keep class jo.washywashy.** { *; }

# Strip verbose logging from release builds — a stray log line containing a
# booking reference or a phone number should never reach a user's logcat.
-assumenosideeffects class android.util.Log {
    public static *** v(...);
    public static *** d(...);
    public static *** i(...);
}
