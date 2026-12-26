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
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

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
    private const val DEFAULT_APPLICATION_ID = 1038970224050962582L
    private const val PROTOCOL_VERSION = "1"
    private const val HANDSHAKE_TIMEOUT_MS = 20_000L
    private const val SEND_TIMEOUT_MS = 5_000L
    private const val MIN_RETRY_MS = 1_000L
    private const val MAX_RETRY_MS = 60_000L
    private const val MAX_RETRY_DOUBLINGS = 6
    private const val MAX_FRAME_CHARS = 1_048_576
    private const val ENDPOINT = "android-binder-rpc"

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
  private var requestedApplicationId = DEFAULT_APPLICATION_ID
  private var session: Session? = null
  private var ready = false
  private var installed = false
  private var wantConnection = false
  private var lastError: String? = null
  private var failedConnects = 0
  private var retry: ScheduledFuture<*>? = null
  private var desiredSet = false
  private var desiredClear = false
  private var desiredActivity: JSONObject? = null

  fun getStatus(applicationId: String?, callback: (Map<String, Any?>) -> Unit) {
    executor.execute {
      val nextApplicationId = parseApplicationId(applicationId)
      if (nextApplicationId != requestedApplicationId) {
        requestedApplicationId = nextApplicationId
        restartForApplicationId()
      }
      wantConnection = true
      // Probe/bind immediately on the initial status check, but never bypass
      // an active reconnect backoff: the plugin refreshes status before every
      // activity update and that must not reset failed-connection state.
      if (session == null && retry == null) {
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
      val nextApplicationId = parseApplicationId(applicationId)
      if (nextApplicationId != requestedApplicationId) {
        requestedApplicationId = nextApplicationId
        restartForApplicationId()
      }
      val activity =
        try {
          buildActivity(activityJson)
        } catch (error: Exception) {
          callback(IllegalArgumentException("Invalid Discord presence activity"))
          return@execute
        }
      desiredSet = true
      desiredClear = false
      desiredActivity = activity
      wantConnection = true
      if (session == null && retry == null) {
        ensureConnection()
      }
      if (!installed) {
        callback(
          IllegalStateException(
            lastError ?: "Official Discord app (com.discord) is not installed",
          ),
        )
        return@execute
      }
      if (ready && session?.connection != null) {
        sendDesired { ok ->
          if (!ok) {
            callback(
              IllegalStateException(
                lastError ?: "Could not update Discord Rich Presence",
              ),
            )
          } else {
            callback(null)
          }
        }
        return@execute
      }
      if (session == null && lastError != null) {
        // Keep the desired activity so the reconnect publishes it once the
        // official Discord app becomes available again.
        callback(IllegalStateException(lastError))
        return@execute
      }
      // Connection is in progress; READY will flush the desired activity.
      callback(null)
    }
  }

  fun clearActivity(callback: (Throwable?) -> Unit) {
    executor.execute {
      desiredSet = true
      desiredClear = true
      desiredActivity = null
      wantConnection = false
      cancelRetry()
      if (ready && session?.connection != null) {
        sendDesired { ok ->
          // Clear releases the Discord service binding; the next activity
          // update binds again. Do not keep a client service alive while
          // disabled/idle.
          stopSession()
          desiredSet = false
          desiredClear = false
          desiredActivity = null
          if (!ok) {
            callback(
              IllegalStateException(
                lastError ?: "Could not clear Discord Rich Presence",
              ),
            )
          } else {
            callback(null)
          }
        }
        return@execute
      }
      // Clear releases the Discord service binding; the next activity update
      // binds again. Do not keep a client service alive while disabled/idle.
      stopSession()
      desiredSet = false
      desiredClear = false
      desiredActivity = null
      callback(null)
    }
  }

  private fun buildStatus(): Map<String, Any?> {
    val status = LinkedHashMap<String, Any?>()
    status["available"] = true
    status["endpoint"] = ENDPOINT
    status["installed"] = installed
    status["connected"] = ready
    status["signedIn"] = ready
    status["applicationId"] = requestedApplicationId.toString()
    if (!ready) {
      status["reason"] = lastError ?: "Connecting to the official Discord app"
    }
    lastError?.let { status["lastError"] = it }
    return status
  }

  private fun parseApplicationId(raw: String?): Long {
    val parsed = raw?.trim()?.toLongOrNull()
    return if (parsed != null && parsed > 0) parsed else DEFAULT_APPLICATION_ID
  }

  private fun restartForApplicationId() {
    cancelRetry()
    val current = session
    val connection = current?.connection
    if (current != null && ready && connection != null) {
      val frame = buildFrame(null)
      val activeConnection = connection
      binderExecutor.execute {
        try {
          sendFrame(activeConnection, frame)
        } catch (_: Exception) {
          // Best-effort clear before switching application id.
        }
      }
    }
    stopSession()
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
    if (
      serviceInfo == null ||
        !serviceInfo.exported ||
        serviceInfo.packageName != DISCORD_PACKAGE ||
        serviceInfo.applicationInfo == null
    ) {
      installed = false
      ready = false
      lastError = "Official Discord app (com.discord) is not installed"
      log("official Discord RPC service was not found")
      scheduleRetry()
      return
    }
    installed = true
    lastError = null
    val next = Session(serviceInfo.applicationInfo!!.uid)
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
    stopSession()
    ready = false
    lastError = reason
    scheduleRetry()
  }

  private fun scheduleRetry() {
    if (!wantConnection || retry != null) {
      return
    }
    val doublings = minOf(failedConnects, MAX_RETRY_DOUBLINGS)
    failedConnects = minOf(failedConnects + 1, MAX_RETRY_DOUBLINGS + 1)
    val delay = minOf(MIN_RETRY_MS shl doublings, MAX_RETRY_MS)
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

  private fun stopSession() {
    val previous = session
    session = null
    ready = false
    previous?.watchdog?.cancel(false)
    previous?.watchdog = null
    val connection = previous?.connection
    if (connection != null) {
      try {
        connection.unlinkToDeath(previous.deathRecipient, 0)
      } catch (_: Exception) {
        // Already dead or never linked.
      }
      disconnectBinderAsync(connection)
    }
    if (previous != null && previous.bound) {
      try {
        appContext.unbindService(previous)
      } catch (_: Exception) {
        // Already unbound.
      }
      previous.bound = false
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

  private fun sendDesired(onResult: (Boolean) -> Unit) {
    val current = session
    val connection = current?.connection
    if (!ready || current == null || connection == null) {
      onResult(false)
      return
    }
    if (!desiredSet) {
      onResult(true)
      return
    }
    val activity = if (desiredClear) null else desiredActivity
    val frame = buildFrame(activity)
    val activeConnection = connection
    val activeSession = current
    var settled = false
    fun settle(ok: Boolean) {
      if (settled) return
      settled = true
      onResult(ok)
    }
    val timeout =
      executor.schedule(
        {
          if (!settled) {
            if (session === activeSession) {
              handleFailure(activeSession, "Timed out talking to the official Discord app")
            }
            settle(false)
          }
        },
        SEND_TIMEOUT_MS,
        TimeUnit.MILLISECONDS,
      )
    binderExecutor.execute {
      var failure: Exception? = null
      try {
        sendFrame(activeConnection, frame)
      } catch (error: Exception) {
        failure = error
      }
      val error = failure
      executor.execute done@{
        timeout.cancel(false)
        if (session !== activeSession) {
          settle(false)
          return@done
        }
        if (error != null) {
          log("sending Discord RPC failed: ${error.javaClass.simpleName}")
          handleFailure(activeSession, "Could not send Discord Rich Presence")
          settle(false)
          return@done
        }
        settle(true)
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
            sendDesired { }
          }
        }
        "ERROR" -> {
          val data = json.optJSONObject("data")
          val code = data?.optInt("code", 0) ?: 0
          val message = data?.optString("message", "").orEmpty().trim()
          val reason =
            when {
              message.isNotEmpty() ->
                "Official Discord app rejected RPC: ${message.take(120)}"
              code != 0 -> "Official Discord app rejected RPC (code $code)"
              else -> "Official Discord app rejected RPC"
            }
          handleFailure(owner, reason)
        }
      }
    } catch (_: Exception) {
      handleFailure(owner, "Official Discord app sent an invalid RPC frame")
    }
  }

  private fun onCallbackClosed(owner: Session, status: Int, diagnostic: String?) {
    if (session !== owner) {
      return
    }
    val reason =
      when {
        !diagnostic.isNullOrBlank() ->
          "Official Discord app closed RPC: ${diagnostic.take(120)}"
        status != 0 -> "Official Discord app closed RPC (status $status)"
        else -> "Official Discord app closed RPC"
      }
    handleFailure(owner, reason)
  }

  private fun buildActivity(raw: JSONObject): JSONObject {
    val activity = JSONObject()
    activity.put("name", "Sonarium")
    activity.put("type", ACTIVITY_TYPE_LISTENING)
    activity.put("status_display_type", STATUS_DISPLAY_TYPE_NAME)

    val title = raw.optString("title", "").trim()
    if (title.isNotEmpty()) {
      activity.put("details", title.take(128))
    }
    val state = raw.optString("state", "").trim()
    if (state.isNotEmpty()) {
      activity.put("state", state.take(128))
    }
    val detailsUrl = raw.optString("detailsUrl", "").trim()
    if (isHttpUrl(detailsUrl)) {
      activity.put("details_url", detailsUrl.take(512))
    }

    val start =
      if (raw.has("startTimestamp") && !raw.isNull("startTimestamp")) {
        raw.optLong("startTimestamp", 0L)
      } else {
        0L
      }
    val end =
      if (raw.has("endTimestamp") && !raw.isNull("endTimestamp")) {
        raw.optLong("endTimestamp", 0L)
      } else {
        0L
      }
    if (start > 0L || end > 0L) {
      val timestamps = JSONObject()
      if (start > 0L) {
        timestamps.put("start", start)
      }
      if (end > 0L) {
        timestamps.put("end", end)
      }
      activity.put("timestamps", timestamps)
    }

    val artworkUrl = raw.optString("artworkUrl", "").trim()
    val album = raw.optString("album", "").trim()
    if (isHttpUrl(artworkUrl)) {
      val assets = JSONObject().put("large_image", artworkUrl.take(512))
      if (album.isNotEmpty()) {
        assets.put("large_text", album.take(128))
      }
      activity.put("assets", assets)
    }

    val rawButtons = raw.optJSONArray("buttons")
    if (rawButtons != null) {
      val buttons = JSONArray()
      for (index in 0 until minOf(rawButtons.length(), 2)) {
        val button = rawButtons.optJSONObject(index) ?: continue
        val label = button.optString("label", "").trim()
        val url = button.optString("url", "").trim()
        if (label.isNotEmpty() && isHttpUrl(url)) {
          buttons.put(
            JSONObject()
              .put("label", label.take(32))
              .put("url", url.take(512)),
          )
        }
      }
      if (buttons.length() > 0) {
        activity.put("buttons", buttons)
      }
    }
    return activity
  }

  private fun isHttpUrl(value: String): Boolean {
    val lower = value.lowercase()
    return lower.startsWith("https://") || lower.startsWith("http://")
  }

  private fun buildFrame(activity: JSONObject?): String {
    val args = JSONObject().put("pid", Process.myPid())
    args.put("activity", activity ?: JSONObject.NULL)
    return JSONObject()
      .put("cmd", CMD_SET_ACTIVITY)
      .put("nonce", UUID.randomUUID().toString())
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
    var bound = false
    var connection: IBinder? = null
    var watchdog: ScheduledFuture<*>? = null

    override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
      executor.execute outer@{
        if (session !== this) {
          return@outer
        }
        val serviceBinder = service ?: return@outer
        val applicationId = requestedApplicationId
        binderExecutor.execute {
          var connected: IBinder? = null
          var failureReason: String? = null
          try {
            connected = connectBinder(serviceBinder, applicationId, callback)
            if (connected == null) {
              failureReason = "Official Discord app rejected the RPC handshake"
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
          val diagnostic = data.readString()
          executor.execute { onCallbackClosed(owner, status, diagnostic) }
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
