package com.sonarium.app

import android.graphics.drawable.Icon
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.Log

class SonariumPlaybackTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    updateTile(SonariumMediaService.isOwnPlaybackActive())
  }

  override fun onClick() {
    super.onClick()
    val playing = SonariumMediaService.isOwnPlaybackActive()
    try {
      if (playing) {
        SonariumMediaService.pause(this)
      } else {
        SonariumMediaService.play(this)
      }
      updateTile(!playing)
    } catch (error: Exception) {
      Log.w("SonariumTile", "Playback tile action failed: ${error.javaClass.simpleName}")
      updateTile(SonariumMediaService.isOwnPlaybackActive())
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
