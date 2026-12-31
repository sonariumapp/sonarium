package com.sonarium.app

/**
 * Pure Xiaomi / MIUI / HyperOS detection and settings target selection.
 * No Android framework calls so JVM tests can cover parsing without a device.
 */
data class VendorInfo(
  val manufacturer: String,
  val brand: String,
  val sdkInt: Int,
  val isXiaomi: Boolean,
  val isMiui: Boolean,
  val isHyperOs: Boolean,
  val miuiVersion: String,
  val hyperOsVersion: String,
)

enum class SettingsTargetKind {
  AUTOSTART,
  BATTERY,
  NOTIFICATION,
  APP_DETAILS,
}

data class SettingsTarget(
  val action: String,
  val componentPackage: String? = null,
  val componentClass: String? = null,
  val dataPackage: String? = null,
  val extras: Map<String, String> = emptyMap(),
)

object MiuiSupport {
  const val PROP_MIUI_VERSION_NAME = "ro.miui.ui.version.name"
  const val PROP_MIUI_VERSION_CODE = "ro.miui.ui.version.code"
  const val PROP_MIUI_REGION = "ro.miui.region"
  const val PROP_HYPEROS_VERSION_NAME = "ro.mi.os.version.name"
  const val PROP_HYPEROS_VERSION = "ro.mi.os.version"
  const val PROP_HYPEROS_VERSION_CODE = "ro.mi.os.version.code"

  val VERSION_PROPERTIES = listOf(
    PROP_MIUI_VERSION_NAME,
    PROP_MIUI_VERSION_CODE,
    PROP_MIUI_REGION,
    PROP_HYPEROS_VERSION_NAME,
    PROP_HYPEROS_VERSION,
    PROP_HYPEROS_VERSION_CODE,
  )

  const val MIUI_SECURITY_CENTER = "com.miui.securitycenter"
  const val MIUI_AUTOSTART_ACTIVITY =
    "com.miui.permcenter.autostart.AutoStartManagementActivity"
  const val MIUI_PERMISSIONS_EDITOR_ACTIVITY =
    "com.miui.permcenter.permissions.PermissionsEditorActivity"
  const val MIUI_POWERKEEPER_ACTIVITY =
    "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"

  const val ACTION_MIUI_OP_AUTO_START = "miui.intent.action.OP_AUTO_START"
  const val ACTION_MIUI_APP_PERM_EDITOR = "miui.intent.action.APP_PERM_EDITOR"
  const val ACTION_APP_DETAILS = "android.settings.APPLICATION_DETAILS_SETTINGS"
  const val ACTION_APP_NOTIFICATION_SETTINGS =
    "android.settings.APP_NOTIFICATION_SETTINGS"
  const val ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS =
    "android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS"

  const val EXTRA_APP_PACKAGE = "android.provider.extra.APP_PACKAGE"
  const val EXTRA_PACKAGE_NAME = "package_name"
  const val EXTRA_PACKAGE_LABEL = "package_label"
  const val EXTRA_PKGNAME = "extra_pkgname"

  private val XIAOMI_BRANDS = setOf("xiaomi", "redmi", "poco")

  fun isXiaomiVendor(manufacturer: String?, brand: String?): Boolean {
    val maker = manufacturer?.trim()?.lowercase().orEmpty()
    val marque = brand?.trim()?.lowercase().orEmpty()
    return maker in XIAOMI_BRANDS || marque in XIAOMI_BRANDS
  }

  fun detect(
    manufacturer: String?,
    brand: String?,
    props: Map<String, String>,
    sdkInt: Int,
  ): VendorInfo {
    val maker = manufacturer?.trim().orEmpty()
    val marque = brand?.trim().orEmpty()
    val miuiVersion = props[PROP_MIUI_VERSION_NAME]?.trim().orEmpty()
    val hyperOsVersion =
      (props[PROP_HYPEROS_VERSION_NAME] ?: props[PROP_HYPEROS_VERSION])
        ?.trim()
        .orEmpty()
    val hasMiui =
      miuiVersion.isNotEmpty() ||
        props[PROP_MIUI_VERSION_CODE]?.trim().orEmpty().isNotEmpty()
    return VendorInfo(
      manufacturer = maker,
      brand = marque,
      sdkInt = sdkInt,
      isXiaomi = isXiaomiVendor(maker, marque),
      isMiui = hasMiui,
      isHyperOs = hyperOsVersion.isNotEmpty(),
      miuiVersion = miuiVersion,
      hyperOsVersion = hyperOsVersion,
    )
  }

  /**
   * Ordered settings pages for a request. Vendor pages come first and app
   * details is always the final fallback for ROMs that renamed an activity.
   */
  fun settingsTargets(
    kind: SettingsTargetKind,
    packageName: String,
    packageLabel: String,
    isXiaomi: Boolean,
  ): List<SettingsTarget> {
    val targets = mutableListOf<SettingsTarget>()
    when (kind) {
      SettingsTargetKind.AUTOSTART -> {
        if (isXiaomi) {
          targets.add(
            SettingsTarget(
              action = ACTION_MIUI_OP_AUTO_START,
              componentPackage = MIUI_SECURITY_CENTER,
              componentClass = MIUI_AUTOSTART_ACTIVITY,
            ),
          )
          targets.add(SettingsTarget(action = ACTION_MIUI_OP_AUTO_START))
          targets.add(
            SettingsTarget(
              action = ACTION_MIUI_APP_PERM_EDITOR,
              componentPackage = MIUI_SECURITY_CENTER,
              componentClass = MIUI_PERMISSIONS_EDITOR_ACTIVITY,
              extras = mapOf(EXTRA_PKGNAME to packageName),
            ),
          )
        }
      }
      SettingsTargetKind.BATTERY -> {
        if (isXiaomi) {
          targets.add(
            SettingsTarget(
              action = "",
              componentPackage = MIUI_SECURITY_CENTER,
              componentClass = MIUI_POWERKEEPER_ACTIVITY,
              extras = mapOf(
                EXTRA_PACKAGE_NAME to packageName,
                EXTRA_PACKAGE_LABEL to packageLabel,
              ),
            ),
          )
        }
        targets.add(
          SettingsTarget(action = ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
        )
      }
      SettingsTargetKind.NOTIFICATION -> {
        targets.add(
          SettingsTarget(
            action = ACTION_APP_NOTIFICATION_SETTINGS,
            extras = mapOf(EXTRA_APP_PACKAGE to packageName),
          ),
        )
      }
      SettingsTargetKind.APP_DETAILS -> Unit
    }
    targets.add(
      SettingsTarget(action = ACTION_APP_DETAILS, dataPackage = packageName),
    )
    return targets
  }
}
