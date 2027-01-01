package com.sonarium.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Binder
import android.os.IBinder
import android.os.IInterface
import android.os.Parcel
import android.os.Process
import android.os.RemoteException
import android.os.SystemClock
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal object DiscordPresenceProtocol {
  const val DEFAULT_APPLICATION_ID = 1038970224050962582L
  private val APPLICATION_ID_PATTERN = Regex("[0-9]{17,20}")

  fun parseApplicationId(raw: String?): Long {
    val value = raw?.trim().orEmpty()
    if (!APPLICATION_ID_PATTERN.matches(value)) {
      return DEFAULT_APPLICATION_ID
    }
    return try {
      java.lang.Long.parseUnsignedLong(value)
    } catch (_: NumberFormatException) {
      DEFAULT_APPLICATION_ID
    }
  }

  fun formatApplicationId(value: Long): String =
    java.lang.Long.toUnsignedString(value)

  // The official Android Discord app's local RPC service expects activity
  // timestamps in milliseconds, while Sonarium snapshots use Unix seconds.
  fun secondsToMillis(seconds: Long): Long? {
    if (seconds <= 0L || seconds > Long.MAX_VALUE / 1_000L) {
      return null
    }
    return seconds * 1_000L
  }

  fun truncateCodePoints(value: String, maxLength: Int): String {
    if (maxLength <= 0) {
      return ""
    }
    if (value.codePointCount(0, value.length) <= maxLength) {
      return value
    }
    val end = value.offsetByCodePoints(0, maxLength)
    return value.substring(0, end)
  }

  /** Collapse whitespace/newlines and fit Discord fields without cutting a
   *  surrogate pair. Truncated text ends with an ellipsis so long words do not
   *  look silently mangled. */
  fun compactText(value: String, maxLength: Int): String {
    if (maxLength <= 0) return ""
    val cleaned = value.replace(Regex("\\s+"), " ").trim()
    if (cleaned.isEmpty()) return ""
    if (cleaned.codePointCount(0, cleaned.length) <= maxLength) return cleaned
    if (maxLength == 1) return "…"
    val end = cleaned.offsetByCodePoints(0, maxLength - 1)
    return cleaned.substring(0, end).trimEnd() + "…"
  }

  // Retry quickly so reopening the official Discord app updates presence
  // within a few seconds; backoff still caps repeated failed binds.
  fun retryDelayMs(failedConnects: Int): Long {
    val doublings = minOf(failedConnects.coerceAtLeast(0), 3)
    return minOf(1_000L shl doublings, 5_000L)
  }

  fun isHttpUrl(value: String): Boolean {
    val lower = value.lowercase()
    val prefix =
      when {
        lower.startsWith("https://") -> 8
        lower.startsWith("http://") -> 7
        else -> return false
      }
    if (value.length <= prefix) {
      return false
    }
    return value.none { it.isWhitespace() || it.isISOControl() }
  }

  fun isHttpUrl(value: String, maxLength: Int): Boolean =
    value.length <= maxLength && isHttpUrl(value)

  private const val MAX_FIELD_URL = 256
  private const val MAX_BUTTON_URL = 512

  /** Pure activity builder shared by the Binder host and JVM checks. */
  fun buildActivity(raw: JSONObject): JSONObject {
    val activity = JSONObject()
    activity.put("name", "Sonarium")
    activity.put("type", 2) // ActivityTypes.Listening
    activity.put("status_display_type", 0) // StatusDisplayTypes.Name

    val title = compactText(raw.optString("title", ""), 128)
    if (title.isNotEmpty()) activity.put("details", title)
    val state = compactText(raw.optString("state", ""), 128)
    if (state.isNotEmpty()) activity.put("state", state)

    val detailsUrl = raw.optString("detailsUrl", "").trim()
    if (isHttpUrl(detailsUrl, MAX_FIELD_URL)) {
      activity.put("details_url", detailsUrl)
    }
    val stateUrl = raw.optString("stateUrl", "").trim()
    if (isHttpUrl(stateUrl, MAX_FIELD_URL)) {
      activity.put("state_url", stateUrl)
    }

    val start = if (raw.has("startTimestamp") && !raw.isNull("startTimestamp")) {
      raw.optLong("startTimestamp", 0L)
    } else 0L
    val rawEnd = if (raw.has("endTimestamp") && !raw.isNull("endTimestamp")) {
      raw.optLong("endTimestamp", 0L)
    } else 0L
    val startMs = secondsToMillis(start)
    var endMs = secondsToMillis(rawEnd)
    if (startMs != null && endMs != null && endMs <= startMs) endMs = null
    if (startMs != null || endMs != null) {
      val timestamps = JSONObject()
      if (startMs != null) timestamps.put("start", startMs)
      if (endMs != null) timestamps.put("end", endMs)
      activity.put("timestamps", timestamps)
    }

    val artworkUrl = raw.optString("artworkUrl", "").trim()
    val album = compactText(raw.optString("album", ""), 128)
    val largeUrl = raw.optString("largeUrl", "").trim()
    if (isHttpUrl(artworkUrl, MAX_BUTTON_URL)) {
      val assets = JSONObject().put("large_image", artworkUrl)
      if (album.isNotEmpty()) assets.put("large_text", album)
      if (isHttpUrl(largeUrl, MAX_FIELD_URL)) assets.put("large_url", largeUrl)
      activity.put("assets", assets)
    }

    val rawButtons = raw.optJSONArray("buttons")
    if (rawButtons != null) {
      val buttons = JSONArray()
      val seen = mutableSetOf<String>()
      for (index in 0 until minOf(rawButtons.length(), 2)) {
        val button = rawButtons.optJSONObject(index) ?: continue
        val label = compactText(button.optString("label", ""), 32)
        val url = button.optString("url", "").trim()
        if (label.isEmpty() || !isHttpUrl(url, MAX_BUTTON_URL)) continue
        val key = "$label\u0000$url"
        if (!seen.add(key)) continue
        buttons.put(JSONObject().put("label", label).put("url", url))
      }
      if (buttons.length() > 0) activity.put("buttons", buttons)
    }
    return activity
  }
}

/**
 * Local Discord Rich Presence host for Android.
 *
 * Binds to the official Discord Android app's exported Binder RPC service
 * (`com.discord.socialsdk.rpc.IDiscordRpcService`) and sends `SET_ACTIVITY`
 * frames. No Discord SDK AAR, OAuth, or user token is involved. The wire
 * protocol follows the local Binder path documented by the Morphe patches
 * project (MorpheApp/morphe-patches#5670) and Dyskal/morphe-yt-music-discord-rpc.
 *
 * All connection state is confined to a single daemon executor thread.
 */
internal class DiscordPresenceHost(context: Context) {
  companion object {
    private const val TAG = "SonariumDiscordRpc"
    private const val DISCORD_PACKAGE = "com.discord"
    private const val SERVICE_ACTION = "com.discord.socialsdk.rpc.IDiscordRpcService"
    private const val SERVICE_DESCRIPTOR = SERVICE_ACTION
    private const val CONNECTION_DESCRIPTOR =
      "com.discord.socialsdk.rpc.IDiscordRpcConnection"
    private const val CALLBACK_DESCRIPTOR =
      "com.discord.socialsdk.rpc.IDiscordRpcCallback"
    private const val PROTOCOL_VERSION = "1"
    private const val HANDSHAKE_TIMEOUT_MS = 20_000L
    private const val SEND_TIMEOUT_MS = 5_000L
    // Discord allows 5 presence updates per 20 seconds.
    private const val SEND_INTERVAL_MS = 4_100L
    private const val MAX_RETRY_DOUBLINGS = 4
    private const val MAX_FRAME_CHARS = 1_048_576
    private const val ENDPOINT = "android-binder-rpc"
    private const val NOT_INSTALLED_REASON =
      "Official Discord app (com.discord) is not installed"

    private const val CMD_SET_ACTIVITY = "SET_ACTIVITY"
    private const val ACTIVITY_TYPE_LISTENING = 2 // Discord ActivityTypes.Listening
    private const val STATUS_DISPLAY_TYPE_NAME = 0
  }

  private val appContext = context.applicationContext
  private val executor =
    Executors.newSingleThreadScheduledExecutor { runnable ->
      Thread(runnable, "sonarium-discord-rpc").apply { isDaemon = true }
    }
  // Blocking Binder transactions stay off `executor` so a hung Discord
  // process cannot block status/update dispatch or the handshake watchdog.
  private val binderExecutor =
    Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "sonarium-discord-rpc-binder").apply { isDaemon = true }
    }

  // Everything below runs on `executor`.
  private var requestedApplicationId = DiscordPresenceProtocol.DEFAULT_APPLICATION_ID
  private var session: Session? = null
  private var ready = false
  private var installed = false
  private var wantConnection = false
  private var lastError: String? = null
  private var failedConnects = 0
  private var retry: ScheduledFuture<*>? = null
  private var desiredSet = false
  private var desiredActivity: JSONObject? = null
  private var desiredVersion = 0L
  private val waiters = mutableListOf<Waiter>()
  private var sendInFlight = false
  private var flush: ScheduledFuture<*>? = null
  private var lastSentAtMs = 0L

  fun getStatus(applicationId: String?, callback: (Map<String, Any?>) -> Unit) {
    executor.execute {
      applyApplicationId(applicationId)
      wantConnection = true
      // Probe/bind immediately on a status check so reopening Discord is
      // noticed on the next plugin refresh/update.
      if (session == null) {
        cancelRetry()
        ensureConnection()
      }
      callback(buildStatus())
    }
  }

  fun setActivity(
    applicationId: String?,
    activityJson: JSONObject,
    callback: (Throwable?) -> Unit,
  ) {
    executor.execute {
      applyApplicationId(applicationId)
      val activity =
        try {
          buildActivity(activityJson)
        } catch (error: Exception) {
          callback(IllegalArgumentException("Invalid Discord presence activity"))
          return@execute
        }
      desiredSet = true
      desiredActivity = activity
      desiredVersion += 1
      val version = desiredVersion
      wantConnection = true
      if (session == null) {
        cancelRetry()
        ensureConnection()
      }
      if (!installed) {
        callback(
          IllegalStateException(lastError ?: NOT_INSTALLED_REASON),
        )
        return@execute
      }
      if (session == null && lastError != null) {
        // Keep the desired activity so the reconnect publishes it once the
        // official Discord app becomes available again.
        callback(IllegalStateException(lastError))
        return@execute
      }
      waiters.add(Waiter(version, callback))
      if (ready && session?.connection != null) {
        requestSend()
      }
      // Otherwise the connection is in progress; READY will flush the desired
      // activity and its acknowledgement settles the waiter.
    }
  }

  fun clearActivity(callback: (Throwable?) -> Unit) {
    executor.execute {
      desiredSet = false
      desiredActivity = null
      desiredVersion += 1
      wantConnection = false
      cancelRetry()
      failWaiters(IllegalStateException("Discord Rich Presence was cleared"))
      clearAndStop { error ->
        if (error != null) {
          val reason = error.message ?: "Could not clear Discord Rich Presence"
          lastError = reason
          callback(IllegalStateException(reason))
        } else {
          callback(null)
        }
      }
    }
  }

  private fun applyApplicationId(applicationId: String?) {
    val next = DiscordPresenceProtocol.parseApplicationId(applicationId)
    if (next != requestedApplicationId) {
      requestedApplicationId = next
      restartForApplicationId()
    }
  }

  private fun buildStatus(): Map<String, Any?> {
    val status = LinkedHashMap<String, Any?>()
    status["available"] = true
    status["endpoint"] = ENDPOINT
    status["installed"] = installed
    status["connected"] = ready
    status["signedIn"] = ready
    status["applicationId"] =
      DiscordPresenceProtocol.formatApplicationId(requestedApplicationId)
    if (!ready) {
      status["reason"] = lastError ?: "Connecting to the official Discord app"
    }
    lastError?.let { status["lastError"] = it }
    return status
  }

  private fun restartForApplicationId() {
    cancelRetry()
    failWaiters(IllegalStateException("Discord application id changed"))
    clearAndStop { }
    failedConnects = 0
    lastError = null
  }

  private fun ensureConnection() {
    if (session != null || !wantConnection) {
      return
    }
    cancelRetry()
    val intent = Intent(SERVICE_ACTION).setPackage(DISCORD_PACKAGE)
    val resolved =
      try {
        appContext.packageManager.resolveService(intent, 0)
      } catch (_: Exception) {
        null
      }
    val serviceInfo = resolved?.serviceInfo
    val applicationInfo = serviceInfo?.applicationInfo
    if (
      serviceInfo == null ||
        !serviceInfo.exported ||
        serviceInfo.packageName != DISCORD_PACKAGE ||
        applicationInfo == null
    ) {
      installed = false
      ready = false
      lastError = NOT_INSTALLED_REASON
      log("official Discord RPC service was not found")
      scheduleRetry()
      return
    }
    installed = true
    ready = false
    lastError = null
    val next = Session(applicationInfo.uid)
    session = next
    val explicit =
      Intent(SERVICE_ACTION).setComponent(
        ComponentName(serviceInfo.packageName, serviceInfo.name),
      )
    val bound =
      try {
        appContext.bindService(explicit, next, Context.BIND_AUTO_CREATE)
      } catch (error: Exception) {
        log("binding official Discord RPC failed: ${error.javaClass.simpleName}")
        false
      }
    next.bound = bound
    if (!bound) {
      handleFailure(next, "Could not bind to the official Discord app")
      return
    }
    next.watchdog =
      executor.schedule(
        {
          if (session === next && !ready) {
            handleFailure(next, "Timed out talking to the official Discord app")
          }
        },
        HANDSHAKE_TIMEOUT_MS,
        TimeUnit.MILLISECONDS,
      )
    log("binding official Discord RPC service")
  }

  private fun handleFailure(target: Session, reason: String) {
    if (session !== target) {
      return
    }
    log("official Discord RPC unavailable: $reason")
    failWaiters(IllegalStateException(reason))
    stopSession()
    lastError = reason
    scheduleRetry()
  }

  private fun scheduleRetry() {
    if (!wantConnection || retry != null) {
      return
    }
    failedConnects = minOf(failedConnects + 1, MAX_RETRY_DOUBLINGS + 1)
    val delay = DiscordPresenceProtocol.retryDelayMs(failedConnects - 1)
    retry =
      executor.schedule(
        {
          retry = null
          if (wantConnection && session == null) {
            ensureConnection()
          }
        },
        delay,
        TimeUnit.MILLISECONDS,
      )
  }

  private fun cancelRetry() {
    retry?.cancel(false)
    retry = null
  }

  private fun cancelSendState() {
    flush?.cancel(false)
    flush = null
    sendInFlight = false
    lastSentAtMs = 0L
  }

  private fun stopSession() {
    cancelSendState()
    val previous = session
    session = null
    ready = false
    previous?.watchdog?.cancel(false)
    previous?.watchdog = null
    val connection = previous?.connection
    previous?.connection = null
    if (connection != null) {
      try {
        connection.unlinkToDeath(previous.deathRecipient, 0)
      } catch (_: Exception) {
        // Already dead or never linked.
      }
      disconnectBinderAsync(connection)
    }
    previous?.unbindOnce()
  }

  // Detach the current session immediately, send a best-effort clear, then
  // disconnect and unbind only after the clear transaction finishes so the
  // binding is not torn down before Discord receives the clear.
  private fun clearAndStop(onDone: (Throwable?) -> Unit) {
    val previous = session
    val wasReady = ready
    val connection = previous?.connection
    cancelSendState()
    session = null
    ready = false
    previous?.watchdog?.cancel(false)
    previous?.watchdog = null
    if (previous == null) {
      onDone(null)
      return
    }
    previous.connection = null
    if (connection != null) {
      try {
        connection.unlinkToDeath(previous.deathRecipient, 0)
      } catch (_: Exception) {
        // Already dead or never linked.
      }
    }
    val finished = AtomicBoolean(false)
    fun complete(error: Throwable?) {
      if (!finished.compareAndSet(false, true)) {
        return
      }
      previous.unbindOnce()
      onDone(error)
    }
    val timeout =
      executor.schedule(
        {
          complete(IllegalStateException("Timed out clearing Discord Rich Presence"))
        },
        SEND_TIMEOUT_MS,
        TimeUnit.MILLISECONDS,
      )
    binderExecutor.execute {
      if (finished.get()) {
        return@execute
      }
      var failure: Exception? = null
      if (connection != null) {
        if (wasReady) {
          try {
            sendFrame(connection, buildFrame(null, UUID.randomUUID().toString()))
          } catch (error: Exception) {
            failure = error
          }
        }
        try {
          disconnectBinder(connection)
        } catch (_: Exception) {
          // The Discord connection may already be gone.
        }
      }
      val sendError = failure
      executor.execute {
        timeout.cancel(false)
        complete(
          if (sendError != null) {
            IllegalStateException("Could not clear Discord Rich Presence")
          } else {
            null
          },
        )
      }
    }
  }

  private fun disconnectBinderAsync(connection: IBinder) {
    binderExecutor.execute {
      try {
        disconnectBinder(connection)
      } catch (_: Exception) {
        // The Discord connection may already be gone.
      }
    }
  }

  private fun requestSend() {
    val current = session ?: return
    val connection = current.connection ?: return
    val activity = desiredActivity ?: return
    if (!desiredSet || !ready || sendInFlight) {
      return
    }
    val now = SystemClock.elapsedRealtime()
    if (lastSentAtMs != 0L) {
      val remaining = SEND_INTERVAL_MS - (now - lastSentAtMs)
      if (remaining > 0L) {
        if (flush == null || flush?.isDone == true) {
          flush =
            executor.schedule(
              {
                flush = null
                if (session === current && desiredSet) {
                  requestSend()
                }
              },
              remaining,
              TimeUnit.MILLISECONDS,
            )
        }
        return
      }
    }
    val version = desiredVersion
    val nonce = UUID.randomUUID().toString()
    val frame = buildFrame(activity, nonce)
    sendInFlight = true
    lastSentAtMs = now
    binderExecutor.execute {
      var failure: Exception? = null
      try {
        sendFrame(connection, frame)
      } catch (error: Exception) {
        failure = error
      }
      val sendError = failure
      executor.execute done@{
        if (session !== current) {
          sendInFlight = false
          return@done
        }
        sendInFlight = false
        if (sendError != null) {
          log("sending Discord RPC failed: ${sendError.javaClass.simpleName}")
          handleFailure(current, "Could not send Discord Rich Presence")
          return@done
        }
        // The local Discord RPC service does not acknowledge SET_ACTIVITY
        // frames; only READY/ERROR events arrive on the callback. Treat a
        // successful Binder transaction as delivered, like the official
        // adapter does.
        failedConnects = 0
        lastError = null
        settleWaiters(version)
        if (desiredSet && desiredVersion > version) {
          requestSend()
        }
      }
    }
  }

  private fun settleWaiters(version: Long) {
    if (waiters.isEmpty()) {
      return
    }
    val settled = mutableListOf<Waiter>()
    val remaining = mutableListOf<Waiter>()
    for (waiter in waiters) {
      if (waiter.version <= version) {
        settled.add(waiter)
      } else {
        remaining.add(waiter)
      }
    }
    waiters.clear()
    waiters.addAll(remaining)
    for (waiter in settled) {
      try {
        waiter.callback(null)
      } catch (_: Exception) {
        // One plugin callback must not block the remaining waiters.
      }
    }
  }

  private fun failWaiters(error: Throwable) {
    if (waiters.isEmpty()) {
      return
    }
    val pending = waiters.toList()
    waiters.clear()
    for (waiter in pending) {
      try {
        waiter.callback(error)
      } catch (_: Exception) {
        // One plugin callback must not block the remaining waiters.
      }
    }
  }

  private fun onCallbackFrame(owner: Session, frame: String?) {
    if (session !== owner) {
      return
    }
    if (frame == null || frame.length > MAX_FRAME_CHARS) {
      handleFailure(owner, "Official Discord app sent an invalid RPC frame")
      return
    }
    try {
      val json = JSONObject(frame)
      when (json.optString("evt")) {
        "READY" -> {
          if (ready) {
            return
          }
          ready = true
          installed = true
          lastError = null
          failedConnects = 0
          owner.watchdog?.cancel(false)
          owner.watchdog = null
          log("official Discord RPC ready")
          if (desiredSet) {
            requestSend()
          }
        }
        "ERROR" -> {
          val data = json.optJSONObject("data")
          val code = data?.optInt("code", 0) ?: 0
          val reason =
            if (code != 0) {
              "Official Discord app rejected RPC (code $code)"
            } else {
              "Official Discord app rejected RPC"
            }
          handleFailure(owner, reason)
        }
        else -> Unit
      }
    } catch (_: Exception) {
      handleFailure(owner, "Official Discord app sent an invalid RPC frame")
    }
  }

  private fun onCallbackClosed(owner: Session, status: Int) {
    if (session !== owner) {
      return
    }
    val reason =
      if (status != 0) {
        "Official Discord app closed RPC (status $status)"
      } else {
        "Official Discord app closed RPC"
      }
    handleFailure(owner, reason)
  }

  private fun buildActivity(raw: JSONObject): JSONObject =
    DiscordPresenceProtocol.buildActivity(raw)

  private fun buildFrame(activity: JSONObject?, nonce: String): String {
    val args = JSONObject().put("pid", Process.myPid())
    args.put("activity", activity ?: JSONObject.NULL)
    return JSONObject()
      .put("cmd", CMD_SET_ACTIVITY)
      .put("nonce", nonce)
      .put("args", args)
      .toString()
  }

  private fun log(message: String) {
    try {
      Log.d(TAG, message)
    } catch (_: Exception) {
      // Logging must never break presence.
    }
  }

  private inner class Waiter(
    val version: Long,
    val callback: (Throwable?) -> Unit,
  )

  private inner class Session(val serviceUid: Int) : ServiceConnection {
    val callback = Callback(this, serviceUid)
    val deathRecipient =
      IBinder.DeathRecipient {
        executor.execute {
          if (session === this) {
            handleFailure(this, "Official Discord app connection died")
          }
        }
      }
    @Volatile var bound = false
    var connection: IBinder? = null
    var watchdog: ScheduledFuture<*>? = null

    fun unbindOnce() {
      val shouldUnbind =
        synchronized(this) {
          if (!bound) {
            false
          } else {
            bound = false
            true
          }
        }
      if (!shouldUnbind) {
        return
      }
      try {
        appContext.unbindService(this)
      } catch (_: Exception) {
        // Already unbound.
      }
    }

    override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
      executor.execute outer@{
        if (session !== this) {
          return@outer
        }
        val serviceBinder = service
        if (serviceBinder == null) {
          handleFailure(this, "Official Discord app returned no RPC service")
          return@outer
        }
        val applicationId = requestedApplicationId
        binderExecutor.execute {
          var connected: IBinder? = null
          var failureReason: String? = null
          try {
            connected = connectBinder(serviceBinder, applicationId, callback)
            if (connected == null) {
              failureReason =
                "Official Discord app rejected the RPC handshake; open Discord and sign in"
            }
          } catch (error: Exception) {
            log("Discord RPC handshake failed: ${error.javaClass.simpleName}")
            failureReason = "Could not connect to the official Discord app"
          }
          val result = connected
          val reason = failureReason
          executor.execute done@{
            if (session !== this) {
              if (result != null) disconnectBinderAsync(result)
              return@done
            }
            if (result == null) {
              handleFailure(
                this,
                reason ?: "Official Discord app rejected the RPC handshake",
              )
              return@done
            }
            connection = result
            try {
              result.linkToDeath(deathRecipient, 0)
            } catch (_: Exception) {
              handleFailure(this, "Official Discord app connection is unavailable")
            }
          }
        }
      }
    }

    override fun onServiceDisconnected(name: ComponentName?) {
      executor.execute {
        if (session === this) {
          handleFailure(this, "Official Discord app disconnected")
        }
      }
    }

    override fun onBindingDied(name: ComponentName?) {
      executor.execute {
        if (session === this) {
          handleFailure(this, "Official Discord app binding died")
        }
      }
    }

    override fun onNullBinding(name: ComponentName?) {
      executor.execute {
        if (session === this) {
          handleFailure(this, "Official Discord app returned no RPC binding")
        }
      }
    }
  }

  private inner class Callback(
    private val owner: Session,
    private val expectedUid: Int,
  ) : Binder(), IInterface {
    init {
      attachInterface(this, CALLBACK_DESCRIPTOR)
    }

    override fun asBinder(): IBinder = this

    override fun onTransact(
      code: Int,
      data: Parcel,
      reply: Parcel?,
      flags: Int,
    ): Boolean {
      if (code == INTERFACE_TRANSACTION) {
        reply?.writeString(CALLBACK_DESCRIPTOR)
        return true
      }
      if (code != 1 && code != 2) {
        return super.onTransact(code, data, reply, flags)
      }
      if (Binder.getCallingUid() != expectedUid) {
        throw SecurityException("Unexpected Discord RPC callback UID")
      }
      data.enforceInterface(CALLBACK_DESCRIPTOR)
      when (code) {
        1 -> {
          val frame = data.readString()
          executor.execute { onCallbackFrame(owner, frame) }
        }
        2 -> {
          val status = data.readInt()
          data.readString() // Remote diagnostic text is not exposed to logs or settings.
          executor.execute { onCallbackClosed(owner, status) }
        }
      }
      reply?.writeNoException()
      return true
    }
  }

  private fun connectBinder(
    service: IBinder,
    applicationId: Long,
    callback: IBinder,
  ): IBinder? {
    val data = Parcel.obtain()
    val reply = Parcel.obtain()
    try {
      data.writeInterfaceToken(SERVICE_DESCRIPTOR)
      data.writeLong(applicationId)
      data.writeString(PROTOCOL_VERSION)
      data.writeStrongBinder(callback)
      transact(service, 1, data, reply)
      return reply.readStrongBinder()
    } finally {
      data.recycle()
      reply.recycle()
    }
  }

  private fun sendFrame(connection: IBinder, frame: String) {
    val data = Parcel.obtain()
    val reply = Parcel.obtain()
    try {
      data.writeInterfaceToken(CONNECTION_DESCRIPTOR)
      data.writeString(frame)
      transact(connection, 1, data, reply)
    } finally {
      data.recycle()
      reply.recycle()
    }
  }

  private fun disconnectBinder(connection: IBinder) {
    val data = Parcel.obtain()
    val reply = Parcel.obtain()
    try {
      data.writeInterfaceToken(CONNECTION_DESCRIPTOR)
      transact(connection, 2, data, reply)
    } finally {
      data.recycle()
      reply.recycle()
    }
  }

  private fun transact(
    binder: IBinder,
    code: Int,
    data: Parcel,
    reply: Parcel,
  ) {
    if (!binder.transact(code, data, reply, 0)) {
      throw RemoteException("Discord RPC transaction unsupported")
    }
    reply.readException()
  }
}
