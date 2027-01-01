package com.sonarium.app

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.mediarouter.app.MediaRouteChooserDialog
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManagerListener
import androidx.media3.cast.CastPlayer
import androidx.media3.cast.SessionAvailabilityListener
import androidx.media3.common.Player

/**
 * Google Cast sender integration (github flavor only).
 *
 * Wraps Cast framework types so the rest of the app can stay flavor-agnostic.
 * All methods are safe to call when Play services / Cast are unavailable.
 */
object SonariumCast {
  private const val TAG = "SonariumCast"

  @Volatile private var appContext: Context? = null
  @Volatile private var castPlayer: CastPlayer? = null
  @Volatile private var castContext: CastContext? = null
  @Volatile private var connected: Boolean = false
  @Volatile private var sessionListenerAttached: Boolean = false

  var onConnectionChanged: ((Boolean) -> Unit)? = null

  private val mainHandler = Handler(Looper.getMainLooper())

  private fun ensureContext(context: Context): CastContext? {
    val app = context.applicationContext
    appContext = app
    castContext?.let { return it }
    return try {
      val ctx = CastContext.getSharedInstance(app)
      castContext = ctx
      attachSessionListener(ctx)
      ctx
    } catch (e: Throwable) {
      Log.w(TAG, "Cast unavailable: ${e.message}")
      null
    }
  }

  private fun attachSessionListener(ctx: CastContext) {
    if (sessionListenerAttached) return
    val listener = object : SessionManagerListener<CastSession> {
      override fun onSessionStarted(session: CastSession, sessionId: String) {
        connected = true
        onConnectionChanged?.invoke(true)
      }
      override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) {
        connected = true
        onConnectionChanged?.invoke(true)
      }
      override fun onSessionEnded(session: CastSession, error: Int) {
        connected = false
        onConnectionChanged?.invoke(false)
      }
      override fun onSessionSuspended(session: CastSession, reason: Int) {
        connected = false
        onConnectionChanged?.invoke(false)
      }
      override fun onSessionStarting(session: CastSession) {}
      override fun onSessionStartFailed(session: CastSession, error: Int) {
        connected = false
        onConnectionChanged?.invoke(false)
      }
      override fun onSessionEnding(session: CastSession) {}
      override fun onSessionResuming(session: CastSession, sessionId: String) {}
      override fun onSessionResumeFailed(session: CastSession, error: Int) {
        connected = false
        onConnectionChanged?.invoke(false)
      }
    }
    try {
      ctx.sessionManager.addSessionManagerListener(listener, CastSession::class.java)
      sessionListenerAttached = true
      connected = ctx.sessionManager.currentCastSession?.isConnected == true
    } catch (e: Throwable) {
      Log.w(TAG, "Could not attach cast session listener: ${e.message}")
    }
  }

  fun init(context: Context) {
    mainHandler.post {
      ensureContext(context)
    }
  }

  fun isConnected(): Boolean = connected

  fun stateName(): String {
    val ctx = castContext ?: return "unavailable"
    return try {
      when {
        ctx.sessionManager.currentCastSession?.isConnected == true -> "connected"
        ctx.sessionManager.currentCastSession?.isConnecting == true -> "connecting"
        else -> "disconnected"
      }
    } catch (_: Throwable) {
      "unavailable"
    }
  }

  fun getOrCreatePlayer(context: Context): Player? {
    val ctx = ensureContext(context) ?: return null
    castPlayer?.let { return it }
    return try {
      val player = CastPlayer(ctx)
      castPlayer = player
      player
    } catch (e: Throwable) {
      Log.w(TAG, "Could not create CastPlayer: ${e.message}")
      null
    }
  }

  fun player(): Player? = castPlayer

  fun showRoutePicker(activity: Activity) {
    ensureContext(activity)
    val dialog = MediaRouteChooserDialog(activity)
    dialog.routeSelector = androidx.mediarouter.media.MediaRouteSelector.Builder()
      .addControlCategory(
        com.google.android.gms.cast.CastMediaControlIntent.categoryForCast(
          com.google.android.gms.cast.CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID,
        ),
      )
      .build()
    dialog.show()
  }

  fun release() {
    try {
      castPlayer?.release()
    } catch (_: Throwable) {
    }
    castPlayer = null
  }
}
