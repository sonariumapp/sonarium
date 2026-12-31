package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SonariumPrivacyPolicyTest {
  private val app = "com.sonarium.app"

  @Test
  fun acceptsOwnPackageAndSystemMediaClients() {
    assertTrue(SonariumPrivacyPolicy.isTrustedController(app, app))
    assertTrue(SonariumPrivacyPolicy.isTrustedController("com.android.systemui", app))
    assertTrue(SonariumPrivacyPolicy.isTrustedController("com.android.bluetooth", app))
    assertTrue(SonariumPrivacyPolicy.isTrustedController("com.google.android.projection.gearhead", app))
    assertTrue(
      SonariumPrivacyPolicy.isTrustedController(
        "com.google.android.apps.automotive.templates.host",
        app,
      ),
    )
  }

  @Test
  fun rejectsThirdPartyAndBigTechMediaClients() {
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.google.android.googlequicksearchbox", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.google.android.gms", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.android.vending", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.spotify.music", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.facebook.katana", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.shazam.android", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("com.example.media", app))
    assertFalse(SonariumPrivacyPolicy.isTrustedController("", app))
  }

  @Test
  fun shieldHidesMetadataAndBlocksLibraryBrowsing() {
    assertTrue(SonariumPrivacyPolicy.shouldExposeMetadata(false))
    assertFalse(SonariumPrivacyPolicy.shouldExposeMetadata(true))
    assertTrue(
      SonariumPrivacyPolicy.canBrowseLibrary(
        "com.google.android.projection.gearhead",
        app,
        shieldEnabled = false,
      ),
    )
    assertFalse(
      SonariumPrivacyPolicy.canBrowseLibrary(
        "com.google.android.projection.gearhead",
        app,
        shieldEnabled = true,
      ),
    )
    assertFalse(
      SonariumPrivacyPolicy.canBrowseLibrary(
        "com.google.android.googlequicksearchbox",
        app,
        shieldEnabled = false,
      ),
    )
  }

  @Test
  fun genericDisplayMetadataNeverCarriesTrackDetails() {
    assertEquals("Sonarium", SonariumPrivacyPolicy.displayTitle(true, "Secret Song"))
    assertEquals("Playing", SonariumPrivacyPolicy.displayArtist(true, true, "Secret Artist"))
    assertEquals("Paused", SonariumPrivacyPolicy.displayArtist(true, false, "Secret Artist"))
    assertEquals("Real Song", SonariumPrivacyPolicy.displayTitle(false, "Real Song"))
    assertEquals("Real Artist", SonariumPrivacyPolicy.displayArtist(false, true, "Real Artist"))
  }
}
