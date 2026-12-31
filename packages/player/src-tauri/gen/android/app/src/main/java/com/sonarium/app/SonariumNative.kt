package com.sonarium.app

/**
 * Small JNI surface for native Kotlin services to query Rust-owned state.
 */
object SonariumNative {
  init {
    runCatching { System.loadLibrary("app_lib") }
  }

  @JvmStatic external fun isStrictOffline(): Boolean

  @JvmStatic external fun isMediaShield(): Boolean
}
