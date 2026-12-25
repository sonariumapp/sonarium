package com.sonarium.app

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

/**
 * Native Discord Rich Presence host for the plugin `api.DiscordPresence`.
 *
 * The Discord Social SDK is distribution-gated and is not bundled in every
 * build yet. This bridge reports an explicit unavailable status instead of
 * crashing; builds that include the native SDK replace the method bodies with
 * the Social SDK unauthenticated Rich Presence flow (SetApplicationId,
 * UpdateRichPresence, ClearRichPresence).
 */
@TauriPlugin
class SonariumDiscordPresencePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun getStatus(invoke: Invoke) {
    invoke.resolveObject(
      mapOf(
        "available" to false,
        "reason" to "Discord Rich Presence native support is not included in this build",
        "endpoint" to "android"
      )
    )
  }

  @Command
  fun setActivity(invoke: Invoke) {
    invoke.reject("Discord Rich Presence native support is not included in this build")
  }

  @Command
  fun clearActivity(invoke: Invoke) {
    invoke.resolveObject(mapOf("cleared" to false))
  }
}
