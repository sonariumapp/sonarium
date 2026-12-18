package com.sonarium.app

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.locks.ReentrantLock

/**
 * Local crash and ANR markers for the next launch. Nothing is uploaded; the
 * marker lives in private SharedPreferences until the user clears it or turns
 * recording off in Settings > Logs.
 */
object SonariumDiagnostics {
  private const val PREFS_NAME = "sonarium_diagnostics"
  private const val KEY_ENABLED = "crash_marker_enabled"
  private const val KEY_MARKER = "last_session_marker"
  private const val ANR_THRESHOLD_MS = 5_000L
  private const val ANR_HEARTBEAT_MS = 1_000L
  private const val MAX_DETAIL_CHARS = 400

  private val URL_PATTERN = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)
  private val BEARER_PATTERN =
    Regex("""(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}""")
  private val SENSITIVE_PATTERN =
    Regex("""(?i)\b(token|access_token|refresh_token|api_key|apikey|secret|password|passwd|signature|sig|auth|authorization|cookie|session|sessionid|key-pair-id|policy|pot)=([^\s&"']+)""")

  private val handlerInstalled = AtomicBoolean(false)
  private val watchdogStarted = AtomicBoolean(false)
  private val watching = AtomicBoolean(false)
  private val lastHeartbeatAt = AtomicLong(0L)
  private val anrRecorded = AtomicBoolean(false)
  private val watchdogLock = ReentrantLock()
  private val watchdogWake = watchdogLock.newCondition()

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun isEnabled(context: Context): Boolean =
    try {
      prefs(context).getBoolean(KEY_ENABLED, true)
    } catch (_: Throwable) {
      true
    }

  fun setEnabled(context: Context, enabled: Boolean): String =
    try {
      val editor = prefs(context).edit().putBoolean(KEY_ENABLED, enabled)
      if (!enabled) {
        editor.remove(KEY_MARKER)
        watchdogLock.lock()
        try {
          watchdogWake.signalAll()
        } finally {
          watchdogLock.unlock()
        }
      }
      editor.apply()
      "OK"
    } catch (e: Exception) {
      "ERROR: ${e.message ?: "cannot update diagnostics preference"}"
    }

  fun getMarkerJson(context: Context): String =
    try {
      prefs(context).getString(KEY_MARKER, "") ?: ""
    } catch (_: Throwable) {
      ""
    }

  fun clearMarker(context: Context): String =
    try {
      prefs(context).edit().remove(KEY_MARKER).apply()
      "OK"
    } catch (e: Exception) {
      "ERROR: ${e.message ?: "cannot clear diagnostics marker"}"
    }

  fun redactText(input: String): String {
    if (input.isEmpty()) {
      return input
    }
    val noUrls = URL_PATTERN.replace(input) { match ->
      runCatching {
        val uri = java.net.URI(match.value)
        if (uri.host.isNullOrBlank()) "<url>" else "${uri.scheme}://${uri.host}"
      }.getOrDefault("<url>")
    }
    val noBearer = BEARER_PATTERN.replace(noUrls) {
      "${it.groupValues[1]} [REDACTED]"
    }
    val noSensitive = SENSITIVE_PATTERN.replace(noBearer) {
      "${it.groupValues[1]}=[REDACTED]"
    }
    return if (noSensitive.length > MAX_DETAIL_CHARS) {
      noSensitive.take(MAX_DETAIL_CHARS) + "..."
    } else {
      noSensitive
    }
  }

  private fun recordMarker(
    context: Context,
    kind: String,
    detail: String,
    synchronous: Boolean,
  ) {
    if (!isEnabled(context)) {
      return
    }
    try {
      val marker = JSONObject()
        .put("kind", kind)
        .put("atIso", Instant.now().toString())
        .put("detail", redactText(detail))
      val editor = prefs(context).edit().putString(KEY_MARKER, marker.toString())
      if (synchronous) {
        editor.commit()
      } else {
        editor.apply()
      }
    } catch (_: Throwable) {
      // Diagnostics must never interfere with the app or crash handler.
    }
  }

  private fun installCrashHandler(context: Context) {
    if (!handlerInstalled.compareAndSet(false, true)) {
      return
    }
    val appContext = context.applicationContext
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      try {
        val message = throwable.message?.let { ": $it" } ?: ""
        recordMarker(
          appContext,
          "crash",
          "${throwable.javaClass.simpleName}$message",
          synchronous = true,
        )
      } catch (_: Throwable) {
        // Never replace the real crash path.
      }
      if (previous != null) {
        previous.uncaughtException(thread, throwable)
      } else {
        Process.killProcess(Process.myPid())
        kotlin.system.exitProcess(10)
      }
    }
  }

  private fun startWatchdog(application: Application) {
    if (!watchdogStarted.compareAndSet(false, true)) {
      return
    }
    val appContext = application.applicationContext
    val mainHandler = Handler(Looper.getMainLooper())
    val heartbeat = object : Runnable {
      override fun run() {
        if (!watching.get()) {
          return
        }
        lastHeartbeatAt.set(SystemClock.elapsedRealtime())
        anrRecorded.set(false)
        mainHandler.postDelayed(this, ANR_HEARTBEAT_MS)
      }
    }

    Thread({
      while (true) {
        try {
          if (!watching.get()) {
            watchdogLock.lock()
            try {
              if (!watching.get()) {
                watchdogWake.await()
              }
            } finally {
              watchdogLock.unlock()
            }
          }
          Thread.sleep(ANR_HEARTBEAT_MS)
          if (!watching.get()) {
            continue
          }
          val last = lastHeartbeatAt.get()
          if (last <= 0L) {
            continue
          }
          val elapsed = SystemClock.elapsedRealtime() - last
          if (elapsed > ANR_THRESHOLD_MS && anrRecorded.compareAndSet(false, true)) {
            if (isEnabled(appContext)) {
              recordMarker(
                appContext,
                "anr",
                "UI thread stopped responding for ${ANR_THRESHOLD_MS / 1000}s",
                synchronous = false,
              )
            }
          }
        } catch (_: InterruptedException) {
          return@Thread
        } catch (_: Throwable) {
          // Keep the watcher alive; diagnostics are best effort.
        }
      }
    }, "sonarium-anr-watchdog").apply {
      isDaemon = true
      start()
    }

    application.registerActivityLifecycleCallbacks(
      object : Application.ActivityLifecycleCallbacks {
        override fun onActivityResumed(activity: Activity) {
          watching.set(true)
          lastHeartbeatAt.set(SystemClock.elapsedRealtime())
          anrRecorded.set(false)
          mainHandler.removeCallbacks(heartbeat)
          mainHandler.postDelayed(heartbeat, ANR_HEARTBEAT_MS)
          watchdogLock.lock()
          try {
            watchdogWake.signalAll()
          } finally {
            watchdogLock.unlock()
          }
        }

        override fun onActivityPaused(activity: Activity) {
          watching.set(false)
          mainHandler.removeCallbacks(heartbeat)
        }

        override fun onActivityCreated(
          activity: Activity,
          savedInstanceState: Bundle?,
        ) {}

        override fun onActivityStarted(activity: Activity) {}

        override fun onActivityStopped(activity: Activity) {}

        override fun onActivitySaveInstanceState(
          activity: Activity,
          outState: Bundle,
        ) {}

        override fun onActivityDestroyed(activity: Activity) {}
      },
    )
  }

  fun onAppCreate(context: Context) {
    val app = context.applicationContext
    installCrashHandler(app)
    if (context is Application) {
      startWatchdog(context)
    }
  }
}
