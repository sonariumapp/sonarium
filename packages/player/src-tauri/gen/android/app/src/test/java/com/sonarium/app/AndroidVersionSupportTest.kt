package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidVersionSupportTest {
  @Test
  fun notificationPermissionStartsAtAndroid13() {
    assertFalse(AndroidVersionSupport.needsNotificationPermission(32))
    assertTrue(AndroidVersionSupport.needsNotificationPermission(33))
    assertTrue(AndroidVersionSupport.needsNotificationPermission(34))
    assertTrue(AndroidVersionSupport.needsNotificationPermission(35))
    assertTrue(AndroidVersionSupport.needsNotificationPermission(36))
    assertTrue(AndroidVersionSupport.needsNotificationPermission(37))
  }

  @Test
  fun localAudioPermissionUsesMediaAudioFromAndroid13() {
    assertEquals(
      AndroidVersionSupport.PERMISSION_READ_EXTERNAL_STORAGE,
      AndroidVersionSupport.localAudioPermission(AndroidVersionSupport.ANDROID_8_1),
    )
    assertEquals(
      AndroidVersionSupport.PERMISSION_READ_EXTERNAL_STORAGE,
      AndroidVersionSupport.localAudioPermission(32),
    )
    assertEquals(
      AndroidVersionSupport.PERMISSION_READ_MEDIA_AUDIO,
      AndroidVersionSupport.localAudioPermission(AndroidVersionSupport.ANDROID_13),
    )
    assertEquals(
      AndroidVersionSupport.PERMISSION_READ_MEDIA_AUDIO,
      AndroidVersionSupport.localAudioPermission(AndroidVersionSupport.ANDROID_17),
    )
  }

  @Test
  fun legacyWritePermissionStopsAfterAndroid9() {
    assertTrue(AndroidVersionSupport.needsLegacyWritePermission(AndroidVersionSupport.ANDROID_8_1))
    assertTrue(AndroidVersionSupport.needsLegacyWritePermission(AndroidVersionSupport.ANDROID_9))
    assertFalse(AndroidVersionSupport.needsLegacyWritePermission(29))
    assertFalse(AndroidVersionSupport.needsLegacyWritePermission(AndroidVersionSupport.ANDROID_17))
  }
}
