package com.sonarium.app

import android.app.Activity
import android.content.Context
import androidx.media3.common.Player

/**
 * FOSS stub: no Google Cast / Play services dependency.
 */
object SonariumCast {
  var onConnectionChanged: ((Boolean) -> Unit)? = null

  fun init(context: Context) {}
  fun isConnected(): Boolean = false
  fun stateName(): String = "unavailable"
  fun getOrCreatePlayer(context: Context): Player? = null
  fun player(): Player? = null
  fun showRoutePicker(activity: Activity) {}
  fun release() {}
}
