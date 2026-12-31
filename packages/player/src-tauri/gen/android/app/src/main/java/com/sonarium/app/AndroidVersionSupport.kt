package com.sonarium.app

/**
 * Pure Android version policy shared by MainActivity and JVM tests. Keeping
 * the permission and storage branches here makes the API 27 through 37
 * boundaries explicit without calling the Android framework.
 */
object AndroidVersionSupport {
  const val ANDROID_8_1 = 27
  const val ANDROID_9 = 28
  const val ANDROID_13 = 33
  const val ANDROID_14 = 34
  const val ANDROID_15 = 35
  const val ANDROID_16 = 36
  const val ANDROID_17 = 37

  const val PERMISSION_POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS"
  const val PERMISSION_READ_MEDIA_AUDIO = "android.permission.READ_MEDIA_AUDIO"
  const val PERMISSION_READ_EXTERNAL_STORAGE = "android.permission.READ_EXTERNAL_STORAGE"
  const val PERMISSION_WRITE_EXTERNAL_STORAGE = "android.permission.WRITE_EXTERNAL_STORAGE"

  fun needsNotificationPermission(sdkInt: Int): Boolean = sdkInt >= ANDROID_13

  fun localAudioPermission(sdkInt: Int): String =
    if (sdkInt >= ANDROID_13) {
      PERMISSION_READ_MEDIA_AUDIO
    } else {
      PERMISSION_READ_EXTERNAL_STORAGE
    }

  // Android 8.1/9 need write access for the legacy Downloads export.
  fun needsLegacyWritePermission(sdkInt: Int): Boolean = sdkInt <= ANDROID_9
}
