package com.sonarium.app

import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.Log

class SonariumPlaybackTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    updateTile(isMusicActive())
  }

  override fun onClick() {
    super.onClick()
    val playing = isMusicActive()
    val action = if (playing) {
      SonariumMediaService.ACTION_PAUSE
    } else {
      SonariumMediaService.ACTION_PLAY
    }
    try {
      val intent = Intent(this, SonariumMediaService::class.java).setAction(action)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        startForegroundService(intent)
      } else {
        startService(intent)
      }
      updateTile(!playing)
    } catch (error: Exception) {
      Log.w("SonariumTile", "Playback tile action failed: ${error.javaClass.simpleName}")
      updateTile(isMusicActive())
    }
  }

  private fun isMusicActive(): Boolean {
    return try {
      val audio = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      audio?.isMusicActive == true
    } catch (_: Exception) {
      false
    }
  }

  private fun updateTile(active: Boolean) {
    try {
      val tile = qsTile ?: return
      tile.state = if (active) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
      tile.label = if (active) "Pause Sonarium" else "Play Sonarium"
      tile.contentDescription = if (active) "Pause Sonarium playback" else "Play Sonarium playback"
      tile.icon = Icon.createWithResource(this, R.drawable.ic_stat_sonarium)
      tile.updateTile()
    } catch (_: Exception) {
      // Tile not available.
    }
  }
}
