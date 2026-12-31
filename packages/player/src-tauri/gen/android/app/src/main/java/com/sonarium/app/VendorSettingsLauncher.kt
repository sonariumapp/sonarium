package com.sonarium.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONObject

/**
 * Resolves and opens vendor settings pages with safe fallbacks. Every target
 * is checked with PackageManager before starting so a renamed MIUI activity
 * falls through to the next page instead of throwing.
 */
object VendorSettingsLauncher {
  fun vendorInfo(context: Context): VendorInfo {
    val props = HashMap<String, String>()
    for (name in MiuiSupport.VERSION_PROPERTIES) {
      props[name] = readSystemProperty(name)
    }
    return MiuiSupport.detect(Build.MANUFACTURER, Build.BRAND, props, Build.VERSION.SDK_INT)
  }

  fun vendorInfoJson(context: Context): String = try {
    val info = vendorInfo(context)
    JSONObject()
      .put("manufacturer", info.manufacturer)
      .put("brand", info.brand)
      .put("sdkInt", info.sdkInt)
      .put("isXiaomi", info.isXiaomi)
      .put("isMiui", info.isMiui)
      .put("isHyperOs", info.isHyperOs)
      .put("miuiVersion", info.miuiVersion)
      .put("hyperOsVersion", info.hyperOsVersion)
      .toString()
  } catch (_: Throwable) {
    "{}"
  }

  fun open(context: Context, kind: SettingsTargetKind): Boolean {
    val info = vendorInfo(context)
    val label = try {
      context.packageManager.getApplicationLabel(context.applicationInfo).toString()
    } catch (_: Throwable) {
      "Sonarium"
    }
    val targets = MiuiSupport.settingsTargets(kind, context.packageName, label, info.isXiaomi)
    for (target in targets) {
      val intent = buildIntent(target) ?: continue
      val resolved = try {
        intent.resolveActivity(context.packageManager)
      } catch (_: Throwable) {
        null
      }
      if (resolved == null) continue
      try {
        context.startActivity(intent)
        return true
      } catch (_: Throwable) {
        // Try the next fallback page.
      }
    }
    return false
  }

  private fun buildIntent(target: SettingsTarget): Intent? {
    return try {
      val intent = Intent()
      if (target.action.isNotBlank()) {
        intent.action = target.action
      }
      if (target.componentPackage != null && target.componentClass != null) {
        intent.component = ComponentName(target.componentPackage, target.componentClass)
      }
      if (target.dataPackage != null) {
        intent.data = Uri.parse("package:${target.dataPackage}")
      }
      for ((key, value) in target.extras) {
        intent.putExtra(key, value)
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      intent
    } catch (_: Throwable) {
      null
    }
  }

  private fun readSystemProperty(name: String): String = try {
    val clazz = Class.forName("android.os.SystemProperties")
    val value = clazz.getMethod("get", String::class.java).invoke(null, name) as? String
    value?.trim().orEmpty()
  } catch (_: Throwable) {
    ""
  }
}
