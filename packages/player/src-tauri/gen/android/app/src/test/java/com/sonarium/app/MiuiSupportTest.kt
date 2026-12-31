package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MiuiSupportTest {
  @Test
  fun detectsMiui14OnRedmiAndroid13() {
    val info = MiuiSupport.detect(
      manufacturer = "Xiaomi",
      brand = "Redmi",
      props = mapOf(
        MiuiSupport.PROP_MIUI_VERSION_NAME to "V140",
        MiuiSupport.PROP_MIUI_VERSION_CODE to "13",
        MiuiSupport.PROP_MIUI_REGION to "EU",
      ),
      sdkInt = 33,
    )
    assertTrue(info.isXiaomi)
    assertTrue(info.isMiui)
    assertFalse(info.isHyperOs)
    assertEquals("V140", info.miuiVersion)
    assertEquals("", info.hyperOsVersion)
    assertEquals(33, info.sdkInt)
  }

  @Test
  fun detectsHyperOsFromXiaomiProperties() {
    val info = MiuiSupport.detect(
      manufacturer = "Xiaomi",
      brand = "Xiaomi",
      props = mapOf(
        MiuiSupport.PROP_HYPEROS_VERSION_NAME to "OS1.0.5.0.TKLEUXM",
      ),
      sdkInt = 34,
    )
    assertTrue(info.isXiaomi)
    assertTrue(info.isHyperOs)
    assertFalse(info.isMiui)
    assertEquals("OS1.0.5.0.TKLEUXM", info.hyperOsVersion)
  }

  @Test
  fun recognizesRedmiAndPocoBrandsWithoutXiaomiManufacturer() {
    assertTrue(MiuiSupport.isXiaomiVendor("Redmi", null))
    assertTrue(MiuiSupport.isXiaomiVendor(null, "POCO"))
    assertTrue(MiuiSupport.isXiaomiVendor(" xiaomi ", ""))
    assertFalse(MiuiSupport.isXiaomiVendor("Samsung", "Galaxy"))
  }

  @Test
  fun doesNotFlagOtherVendorsAsMiui() {
    val info = MiuiSupport.detect(
      manufacturer = "Google",
      brand = "google",
      props = emptyMap(),
      sdkInt = 33,
    )
    assertFalse(info.isXiaomi)
    assertFalse(info.isMiui)
    assertFalse(info.isHyperOs)
  }

  @Test
  fun miuiAutostartPrefersSecurityCenterThenAppDetailsFallback() {
    val targets = MiuiSupport.settingsTargets(
      kind = SettingsTargetKind.AUTOSTART,
      packageName = "com.sonarium.app",
      packageLabel = "Sonarium",
      isXiaomi = true,
    )
    assertTrue(targets.size >= 3)
    assertEquals(MiuiSupport.MIUI_SECURITY_CENTER, targets.first().componentPackage)
    assertEquals(MiuiSupport.MIUI_AUTOSTART_ACTIVITY, targets.first().componentClass)
    assertTrue(
      targets.any {
        it.componentClass == MiuiSupport.MIUI_PERMISSIONS_EDITOR_ACTIVITY &&
          it.extras[MiuiSupport.EXTRA_PKGNAME] == "com.sonarium.app"
      },
    )
    val fallback = targets.last()
    assertEquals(MiuiSupport.ACTION_APP_DETAILS, fallback.action)
    assertEquals("com.sonarium.app", fallback.dataPackage)
  }

  @Test
  fun nonXiaomiAutostartFallsBackToAppDetailsOnly() {
    val targets = MiuiSupport.settingsTargets(
      kind = SettingsTargetKind.AUTOSTART,
      packageName = "com.sonarium.app",
      packageLabel = "Sonarium",
      isXiaomi = false,
    )
    assertEquals(1, targets.size)
    assertEquals(MiuiSupport.ACTION_APP_DETAILS, targets.single().action)
  }

  @Test
  fun miuiBatteryTargetCarriesPackageExtrasAndFallback() {
    val targets = MiuiSupport.settingsTargets(
      kind = SettingsTargetKind.BATTERY,
      packageName = "com.sonarium.app",
      packageLabel = "Sonarium",
      isXiaomi = true,
    )
    val miui = targets.first()
    assertEquals(MiuiSupport.MIUI_SECURITY_CENTER, miui.componentPackage)
    assertEquals(MiuiSupport.MIUI_POWERKEEPER_ACTIVITY, miui.componentClass)
    assertEquals("com.sonarium.app", miui.extras[MiuiSupport.EXTRA_PACKAGE_NAME])
    assertEquals("Sonarium", miui.extras[MiuiSupport.EXTRA_PACKAGE_LABEL])
    assertTrue(
      targets.any { it.action == MiuiSupport.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS },
    )
    assertEquals(MiuiSupport.ACTION_APP_DETAILS, targets.last().action)
  }

  @Test
  fun notificationSettingsTargetUsesAppPackageExtra() {
    val targets = MiuiSupport.settingsTargets(
      kind = SettingsTargetKind.NOTIFICATION,
      packageName = "com.sonarium.app",
      packageLabel = "Sonarium",
      isXiaomi = false,
    )
    assertEquals(MiuiSupport.ACTION_APP_NOTIFICATION_SETTINGS, targets.first().action)
    assertEquals(
      "com.sonarium.app",
      targets.first().extras[MiuiSupport.EXTRA_APP_PACKAGE],
    )
    assertEquals(MiuiSupport.ACTION_APP_DETAILS, targets.last().action)
  }
}
