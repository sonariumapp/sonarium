package com.sonarium.app

import android.content.Context
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider
import com.google.android.gms.cast.framework.media.CastMediaOptions
import com.google.android.gms.cast.framework.media.NotificationOptions

/**
 * Cast sender options. Uses the default Media Receiver so users can cast to
 * any stock Chromecast without a registered custom receiver app.
 *
 * The Cast framework notification is disabled to avoid a duplicate with the
 * app's own Media3 session notification.
 */
class SonariumCastOptionsProvider : OptionsProvider {
  override fun getCastOptions(context: Context): CastOptions {
    val notificationOptions = NotificationOptions.Builder()
      .setTargetActivityClassName(MainActivity::class.java.name)
      .build()
    val mediaOptions = CastMediaOptions.Builder()
      .setNotificationOptions(notificationOptions)
      .build()
    return CastOptions.Builder()
      .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
      .setStopReceiverApplicationWhenEndingSession(true)
      .setCastMediaOptions(mediaOptions)
      .build()
  }

  override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}
