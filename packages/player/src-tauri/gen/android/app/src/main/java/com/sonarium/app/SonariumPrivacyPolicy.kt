package com.sonarium.app

/**
 * Pure policy helpers for keeping other apps out of Sonarium's playback and
 * library surfaces. Kept free of Android APIs so it can be unit tested.
 */
object SonariumPrivacyPolicy {
  const val GENERIC_TITLE = "Sonarium"

  // Android Auto / head-unit projection clients. Still subject to the media
  // shield: when the shield is on, library browsing is closed and metadata is
  // reduced to generic playback state.
  private val ALLOWED_EXTERNAL_CONTROLLERS = setOf(
    "com.google.android.projection.gearhead",
    "com.google.android.apps.automotive.templates.host",
  )

  // System components that provide media keys, output switching and headset
  // transport. They receive framework media session state, not library data.
  private val TRUSTED_SYSTEM_CONTROLLERS = setOf(
    "com.android.systemui",
    "com.android.bluetooth",
    "com.android.car",
    "com.android.car.media",
    "com.android.phone",
  )

  fun isTrustedController(packageName: String, appPackage: String): Boolean =
    packageName == appPackage ||
      packageName in TRUSTED_SYSTEM_CONTROLLERS ||
      packageName in ALLOWED_EXTERNAL_CONTROLLERS

  fun canBrowseLibrary(
    packageName: String,
    appPackage: String,
    shieldEnabled: Boolean,
  ): Boolean = !shieldEnabled && isTrustedController(packageName, appPackage)

  fun shouldExposeMetadata(shieldEnabled: Boolean): Boolean = !shieldEnabled

  fun displayTitle(shieldEnabled: Boolean, realTitle: String): String =
    if (shieldEnabled) GENERIC_TITLE else realTitle

  fun displayArtist(shieldEnabled: Boolean, isPlaying: Boolean, realArtist: String): String =
    if (shieldEnabled) (if (isPlaying) "Playing" else "Paused") else realArtist
}
