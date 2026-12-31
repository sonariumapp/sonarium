package com.sonarium.app

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import org.json.JSONObject

/**
 * Native Discord Rich Presence host for the plugin `api.DiscordPresence`.
 *
 * Talks to the official Discord Android app through its local Binder RPC
 * service (`com.discord.socialsdk.rpc.IDiscordRpcService`). No Discord SDK AAR,
 * OAuth, or user token is needed; Discord just has to be installed and signed
 * in. The host binds as soon as the plugin asks for status.
 */
@TauriPlugin
class SonariumDiscordPresencePlugin(private val activity: Activity) : Plugin(activity) {
  private val host: DiscordPresenceHost by lazy {
    DiscordPresenceHost(activity.applicationContext)
  }

  @Command
  fun getStatus(invoke: Invoke) {
    val args = invoke.getArgs()
    val applicationId = optString(args, "applicationId")
    host.getStatus(applicationId) { status -> invoke.resolveObject(status) }
  }

  @Command
  fun setActivity(invoke: Invoke) {
    if (SonariumMediaService.isMediaShieldEnabled()) {
      invoke.reject("Media privacy shield is on")
      return
    }
    val args = invoke.getArgs()
    val applicationId = optString(args, "applicationId")
    val activityJson = args.optJSONObject("activity")
    if (activityJson == null) {
      invoke.reject("Missing Discord presence activity")
      return
    }
    host.setActivity(applicationId, activityJson) { error ->
      if (error != null) {
        invoke.reject(error.message ?: "Discord Rich Presence failed")
      } else {
        invoke.resolveObject(mapOf("ok" to true))
      }
    }
  }

  @Command
  fun clearActivity(invoke: Invoke) {
    host.clearActivity { error ->
      if (error != null) {
        invoke.reject(error.message ?: "Could not clear Discord Rich Presence")
      } else {
        invoke.resolveObject(mapOf("cleared" to true))
      }
    }
  }

  private fun optString(args: JSONObject, key: String): String? {
    if (!args.has(key) || args.isNull(key)) {
      return null
    }
    return args.optString(key).takeIf { it.isNotEmpty() }
  }
}
