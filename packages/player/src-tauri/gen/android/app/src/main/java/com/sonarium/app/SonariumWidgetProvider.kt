package com.sonarium.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.widget.RemoteViews

class SonariumWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    val views = buildViews(context, lastTitle, lastArtist, lastIsPlaying, lastArt)
    for (id in appWidgetIds) {
      appWidgetManager.updateAppWidget(id, views)
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    handleControlAction(context, intent.action)
  }

  companion object {
    @Volatile private var lastTitle: String = "Sonarium"
    @Volatile private var lastArtist: String = "Tap to play music"
    @Volatile private var lastIsPlaying: Boolean = false
    @Volatile private var lastArt: Bitmap? = null

    fun clearArtworkCache() {
      lastArt = null
    }

    fun updateAll(
      context: Context,
      title: String,
      artist: String,
      isPlaying: Boolean,
      art: Bitmap?,
    ) {
      lastTitle = title.ifBlank { "Sonarium" }
      lastArtist = artist.ifBlank { "Sonarium" }
      lastIsPlaying = isPlaying

      val mgr = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, SonariumWidgetProvider::class.java)
      val ids = mgr.getAppWidgetIds(component)
      if (ids.isEmpty()) {
        // No widget is placed: never pin the decoded cover bitmap in a static
        // field for the rest of the process lifetime.
        lastArt = null
        return
      }
      lastArt = scaledArtwork(context, art)

      val views = buildViews(context, lastTitle, lastArtist, lastIsPlaying, lastArt)
      for (id in ids) {
        mgr.updateAppWidget(id, views)
      }
    }

    private fun isLowRam(context: Context): Boolean {
      return try {
        (context.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager)
          ?.isLowRamDevice == true
      } catch (_: Throwable) {
        false
      }
    }

    // The widget image is 48dp; pinning a 1000px decoded cover in a static
    // field wastes RAM and can exceed the RemoteViews binder budget.
    private fun scaledArtwork(context: Context, art: Bitmap?): Bitmap? {
      if (art == null) return null
      val maxPx = DeviceTierPolicy.widgetArtworkMaxPx(isLowRam(context))
      val longest = maxOf(art.width, art.height)
      if (longest <= maxPx || longest <= 0) return art
      val scale = maxPx.toFloat() / longest.toFloat()
      val targetWidth = maxOf(1, (art.width * scale).toInt())
      val targetHeight = maxOf(1, (art.height * scale).toInt())
      return try {
        Bitmap.createScaledBitmap(art, targetWidth, targetHeight, true)
      } catch (_: Throwable) {
        art
      }
    }

    private fun pendingFlags() =
      PendingIntent.FLAG_UPDATE_CURRENT or
        (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)

    private fun actionPending(context: Context, action: String, code: Int): PendingIntent {
      val intent = Intent(context, SonariumWidgetProvider::class.java).setAction(action)
      return PendingIntent.getBroadcast(context, code, intent, pendingFlags())
    }

    private fun handleControlAction(context: Context, action: String?) {
      when (action) {
        SonariumMediaService.ACTION_PREVIOUS,
        SonariumMediaService.ACTION_PLAY,
        SonariumMediaService.ACTION_PAUSE,
        SonariumMediaService.ACTION_NEXT -> {
          android.util.Log.d("SonariumWidget", "action=$action")
          try {
            when (action) {
              SonariumMediaService.ACTION_PLAY -> SonariumMediaService.play(context)
              SonariumMediaService.ACTION_PAUSE -> SonariumMediaService.pause(context)
              SonariumMediaService.ACTION_NEXT -> SonariumMediaService.next(context)
              SonariumMediaService.ACTION_PREVIOUS -> SonariumMediaService.previous(context)
            }
          } catch (e: Throwable) {
            android.util.Log.w("SonariumWidget", "widget action failed: $action", e)
          }
        }
      }
    }

    private fun buildViews(
      context: Context,
      title: String,
      artist: String,
      isPlaying: Boolean,
      art: Bitmap?,
    ): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.widget_sonarium)
      views.setTextViewText(R.id.widget_title, title)
      views.setTextViewText(R.id.widget_artist, artist)
      if (art != null) {
        views.setImageViewBitmap(R.id.widget_art, art)
      } else {
        views.setImageViewResource(R.id.widget_art, R.mipmap.ic_launcher)
      }
      views.setImageViewResource(
        R.id.widget_play_pause,
        if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
      )

      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?: Intent(context, MainActivity::class.java)
      launch.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      val openPending = PendingIntent.getActivity(context, 10, launch, pendingFlags())
      views.setOnClickPendingIntent(R.id.widget_root, openPending)
      views.setOnClickPendingIntent(R.id.widget_art, openPending)

      views.setOnClickPendingIntent(
        R.id.widget_prev,
        actionPending(context, SonariumMediaService.ACTION_PREVIOUS, 11),
      )
      views.setOnClickPendingIntent(
        R.id.widget_play_pause,
        actionPending(
          context,
          if (isPlaying) SonariumMediaService.ACTION_PAUSE else SonariumMediaService.ACTION_PLAY,
          12,
        ),
      )
      views.setOnClickPendingIntent(
        R.id.widget_next,
        actionPending(context, SonariumMediaService.ACTION_NEXT, 13),
      )
      return views
    }
  }
}
