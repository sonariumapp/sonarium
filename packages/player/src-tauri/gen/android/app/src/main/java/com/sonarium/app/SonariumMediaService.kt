package com.sonarium.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioAttributes as PlatformAudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.audiofx.AudioEffect
import android.media.audiofx.BassBoost
import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaNotification
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.MediaStyleNotificationHelper
import androidx.core.app.NotificationCompat
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import kotlin.concurrent.thread

/**
 * Media3 media session service.
 *
 * Audio plays in the WebView by default (hifi <audio> + Web Audio DSP); this
 * service owns the system-facing surfaces and forwards transport commands to
 * the WebView through [actionListener]. When `core.playback.nativeAudio` is
 * on, an ExoPlayer inside this service plays the resolved url instead and the
 * mirror tracks that player. In both modes the session stays the single owner
 * of the notification, lock screen, Bluetooth/headset transport and widgets.
 */
class SonariumMediaService : MediaLibraryService() {

  data class NowPlaying(
    val title: String,
    val artist: String,
    val album: String,
    val artworkUrl: String,
    val isPlaying: Boolean,
    val positionMs: Long,
    val durationMs: Long,
    val hasPrevious: Boolean,
    val hasNext: Boolean,
    // Lyrics travel with the mirrored state so controllers (MediaController
    // session extras) can read the full track text and sync it themselves.
    val lyricsLrc: String = "",
    val lyricsPlain: String = "",
    val lyricsOffsetMs: Long = 0L,
    val albumArtist: String = "",
  )

  /** One entry of the native ExoPlayer queue. [mediaId] is the JS queue item id. */
  private data class NativeQueueEntry(
    val mediaId: String,
    val url: String,
    val title: String,
    val artist: String,
    val album: String,
    val artworkUrl: String,
    val albumArtist: String = "",
  )

  private data class NativeDspSettings(
    val eqJson: String,
    val bassDb: Float,
    val loudnessDb: Float,
  )

  private data class ParsedNativeQueue(
    val entries: List<NativeQueueEntry>,
    val startIndex: Int,
    val rejected: Boolean,
  )

  private data class InitialPendingState(
    val source: Pair<String, Long>?,
    val sourceRejected: Boolean,
    val queue: ParsedNativeQueue?,
    val seekMs: Long?,
    val volume: Float?,
    val replayGain: Float?,
    val limiter: Boolean?,
    val dsp: NativeDspSettings?,
    val speed: Float,
    val preservePitch: Boolean,
    val preampDb: Float,
    val autoLibrary: AutoLibrary?,
  )

  private data class LiveSnapshot(
    val mediaId: String,
    val url: String,
    val title: String,
    val artist: String,
    val album: String,
    val albumArtist: String,
    val playing: Boolean,
    val positionMs: Long,
    val durationMs: Long,
    val positionSetAt: Long,
    val hasNext: Boolean,
    val hasPrevious: Boolean,
  )

  companion object {
    private const val CHANNEL_ID = "sonarium_playback"
    private const val NOTIFICATION_ID = 4242
    private const val MEDIA_ID = "sonarium-current"

    // Refuse anything above this: real covers compress far smaller, so hitting
    // the cap means the body is not a cover we should spend memory on.
    private const val ARTWORK_MAX_BYTES = 8 * 1024 * 1024
    // ReplayGain is normally within a few dB; cap the linear gain so a broken
    // tag cannot ask for an absurd level (the final volume is still 0..1).
    private const val MAX_NATIVE_GAIN = 4f
    private const val MAX_AUTO_ITEMS = 500
    private const val MAX_AUTO_PLAYLISTS = 100
    private const val AUTO_CONTEXT_KEY = "sonarium.auto.context"
    const val ACTION_PLAY = "com.sonarium.app.media.PLAY"
    const val ACTION_PAUSE = "com.sonarium.app.media.PAUSE"
    const val ACTION_NEXT = "com.sonarium.app.media.NEXT"
    const val ACTION_PREVIOUS = "com.sonarium.app.media.PREVIOUS"
    const val ACTION_STOP = "com.sonarium.app.media.STOP"

    /** (action, positionMs) -> forwarded to the WebView by MainActivity. */
    @Volatile var actionListener: ((String, Long) -> Unit)? = null

    /** JSON playback events (ready/ended/error/position) -> WebView. */
    @Volatile var eventListener: ((String) -> Unit)? = null

    private val stateLock = Any()
    @Volatile private var instance: SonariumMediaService? = null
    @Volatile private var pending: NowPlaying? = null
    @Volatile private var pendingSource: Pair<String, Long>? = null
    @Volatile private var pendingSourceRejected = false
    @Volatile private var pendingQueue: ParsedNativeQueue? = null
    @Volatile private var pendingSeekMs: Long? = null
    @Volatile private var pendingPlay = false
    @Volatile private var pendingReplayGainLinear: Float? = null
    @Volatile private var pendingLimiterEnabled: Boolean? = null
    @Volatile private var pendingUserVolume: Float? = null
    @Volatile private var pendingDsp: NativeDspSettings? = null
    @Volatile private var pendingSpeed = 1f
    @Volatile private var pendingPreservePitch = true
    @Volatile private var pendingPreampDb = 0f
    @Volatile private var pendingAutoLibrary: AutoLibrary? = null
    // Last pushed library survives a service stop/restart inside the same
    // process so Android Auto can still browse when the WebView is gone.
    @Volatile private var cachedAutoLibrary: AutoLibrary? = null
    @Volatile private var lastUsbExclusive = false
    @Volatile private var lastUsbPreferredDeviceId = 0
    @Volatile var usbExclusiveStatus: UsbExclusiveStatus? = null

    private fun stateFailureJson(reason: String, message: String): String =
      JSONObject()
        .put("type", "state")
        .put("playing", false)
        .put("reason", reason)
        .put("message", SonariumDiagnostics.redactText(message))
        .toString()

    private fun start(context: Context, forPlayback: Boolean): Boolean {
      if (instance != null) return true
      if (!forPlayback) return false
      val intent = Intent(context, SonariumMediaService::class.java)
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
        true
      } catch (error: Exception) {
        // Background-start restrictions (for example a locked/backgrounded
        // activity): tell the WebView that playback did not start instead of
        // letting its optimistic play icon claim that audio is running.
        Log.w(
          "SonariumMediaService",
          "Playback service could not start: ${error.javaClass.simpleName}",
        )
        synchronized(stateLock) {
          pendingPlay = false
          pending = pending?.copy(isPlaying = false)
        }
        val detail = buildString {
          append(error.javaClass.simpleName)
          error.message?.let { append(": ").append(it) }
        }
        eventListener?.invoke(stateFailureJson("background-start", detail))
        false
      }
    }

    fun isMediaShieldEnabled(): Boolean =
      runCatching { SonariumNative.isMediaShield() }.getOrDefault(false)

    /** Live toggle from the settings screen: clear cached library data and
     *  re-publish sanitized or full metadata without restarting playback. */
    fun refreshPrivacyShield() {
      val svc = synchronized(stateLock) {
        if (isMediaShieldEnabled()) {
          cachedAutoLibrary = AutoLibrary()
          pendingAutoLibrary = null
        }
        instance
      }
      if (svc != null) {
        svc.mainHandler.post { svc.onPrivacyShieldChanged() }
      }
    }

    /** True only when Media3/ExoPlayer itself is actually playing. The mirror
     *  is deliberately not consulted: the WebView updates it from its own
     *  optimistic store, so trusting it would turn play confirmation into a
     *  circular check and leave the UI "playing" after a failed start.
     *  Reads a volatile field updated on the main thread: ExoPlayer must never
     *  be queried from the JavaScript bridge thread. */
    fun isPlayingNow(): Boolean = instance?.confirmedNativePlaying == true

    /** Live native queue state for a recreated/reloaded WebView. Runs on the
     *  JavaScript bridge thread, so it only reads volatile fields updated on
     *  the main thread and never touches ExoPlayer directly. */
    fun snapshotJson(): String = instance?.buildSnapshotJson() ?: "null"

    fun update(context: Context, state: NowPlaying) {
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) pending = state
        currentSvc
      }
      if (svc != null) {
        svc.mainHandler.post { svc.apply(state) }
        return
      }
      start(context, state.isPlaying)
    }

    /** Lyrics may resolve after the metadata push; update extras in place. */
    fun updateLyrics(lrc: String, plain: String, offsetMs: Long) {
      val svc = instance ?: return
      svc.mainHandler.post { svc.applyLyrics(lrc, plain, offsetMs) }
    }

    /** Album artist arrives with the track metadata for lock screens/car displays. */
    fun updateAlbumArtist(albumArtist: String) {
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) {
          pending = pending?.copy(albumArtist = albumArtist)
        }
        currentSvc
      }
      if (svc != null) {
        svc.mainHandler.post { svc.applyAlbumArtist(albumArtist) }
      }
    }

    /**
     * Android Auto / car browse tree snapshot. Parsed on the JavaScript bridge
     * thread, then stored on the main thread for MediaLibrarySession callbacks.
     */
    fun setLibrary(itemsJson: String) {
      val parsed = if (isMediaShieldEnabled()) AutoLibrary() else parseAutoLibrary(itemsJson)
      val svc = synchronized(stateLock) {
        cachedAutoLibrary = parsed
        val currentSvc = instance
        if (currentSvc == null) {
          pendingAutoLibrary = parsed
        }
        currentSvc
      }
      if (svc != null) {
        svc.mainHandler.post { svc.applyAutoLibrary(parsed) }
      }
    }

    private fun parseAutoLibrary(itemsJson: String): AutoLibrary =
      try {
        val trimmed = itemsJson.trim()
        if (trimmed.startsWith("[")) {
          AutoLibrary(library = parseAutoItems(JSONArray(trimmed), intArrayOf(MAX_AUTO_ITEMS)))
        } else if (trimmed.startsWith("{")) {
          val root = JSONObject(trimmed)
          val budget = intArrayOf(MAX_AUTO_ITEMS)
          val queue = parseAutoItems(root.optJSONArray("queue"), budget)
          val favorites = parseAutoItems(root.optJSONArray("favorites"), budget)
          val library = parseAutoItems(root.optJSONArray("library"), budget)
          val playlistsJson = root.optJSONArray("playlists")
          val playlists = mutableListOf<AutoPlaylist>()
          if (playlistsJson != null) {
            val limit = minOf(playlistsJson.length(), MAX_AUTO_PLAYLISTS)
            for (index in 0 until limit) {
              val obj = playlistsJson.optJSONObject(index) ?: continue
              val id = obj.optString("id").trim()
              if (id.isEmpty() || id.length > 512) continue
              val title = obj.optString("title").trim().take(512).ifEmpty { "Playlist" }
              val items = parseAutoItems(obj.optJSONArray("items"), budget)
              if (items.isNotEmpty()) {
                playlists.add(AutoPlaylist(id = id, title = title, items = items))
              }
            }
          }
          AutoLibrary(
            queue = queue,
            favorites = favorites,
            playlists = playlists,
            library = library,
          )
        } else {
          AutoLibrary()
        }
      } catch (error: Exception) {
        Log.w("SonariumMediaService", "Ignoring malformed auto library: ${error.message}")
        AutoLibrary()
      }

    private fun parseAutoItems(
      array: JSONArray?,
      budget: IntArray = intArrayOf(MAX_AUTO_ITEMS),
    ): List<AutoBrowseItem> {
      if (array == null) return emptyList()
      val result = mutableListOf<AutoBrowseItem>()
      val length = minOf(array.length(), budget[0])
      for (index in 0 until length) {
        if (budget[0] <= 0) break
        val obj = array.optJSONObject(index) ?: continue
        val id = obj.optString("id").trim()
        if (id.isEmpty() || id.length > 512) continue
        val url = obj.optString("url").trim().takeIf { it.isNotEmpty() }
        if (url != null && !isAllowedNativePlaybackUrl(url)) continue
        result.add(
          AutoBrowseItem(
            id = id,
            title = obj.optString("title").take(512),
            artist = obj.optString("artist").take(512),
            album = obj.optString("album").take(512),
            albumArtist = obj.optString("albumArtist").take(512),
            artworkUrl = obj.optString("artworkUrl").take(2048),
            url = url?.take(8192),
          ),
        )
        budget[0] -= 1
      }
      return result
    }

    fun setSource(context: Context, url: String, startPositionMs: Long) {
      val allowed = isAllowedNativePlaybackUrl(url)
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) {
          pendingSource = if (allowed) url to startPositionMs else null
          pendingSourceRejected = !allowed
          if (allowed) pendingSeekMs = null
        }
        currentSvc
      }
      if (svc != null) {
        svc.mainHandler.post {
          if (allowed) {
            svc.setNativeSource(url, startPositionMs)
          } else {
            svc.rejectNativeSource()
          }
        }
        return
      }
      start(context, true)
    }

    /**
     * Hands ExoPlayer the current track plus a resolved lookahead window.
     * [itemsJson] is a JSON array of {id,url,title,artist,album,artworkUrl};
     * [startIndex] points at the item that should play now.
     *
     * Parsing and URL validation run on the JavaScript bridge thread so DNS
     * checks for direct HTTPS streams never touch the main looper.
     */
    fun setQueue(context: Context, itemsJson: String, startIndex: Int) {
      val parsed = parseNativeQueue(itemsJson, startIndex)
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) {
          pendingQueue = parsed
          pendingSeekMs = null
        }
        currentSvc
      }
      if (svc != null) {
        svc.mainHandler.post { svc.applyNativeQueue(parsed) }
        return
      }
      start(context, true)
    }

    fun clearQueue(context: Context) {
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) {
          pendingQueue = null
          pendingSource = null
          pendingSourceRejected = false
          pendingSeekMs = null
          pendingPlay = false
        }
        currentSvc
      }
      svc?.mainHandler?.post { svc.clearNativeQueue() }
    }

    fun play(context: Context) {
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) pendingPlay = true
        currentSvc
      }
      if (svc != null) {
        svc.mainHandler.post { svc.playNow() }
        return
      }
      start(context, true)
    }

    fun pause(context: Context) {
      val svc = synchronized(stateLock) {
        pendingPlay = false
        pending = pending?.copy(isPlaying = false)
        instance
      }
      if (svc != null) {
        svc.mainHandler.post { svc.pauseNow() }
      }
    }

    fun next(context: Context) {
      val svc = synchronized(stateLock) { instance }
      if (svc != null) {
        svc.mainHandler.post { svc.requestNextCommand() }
        return
      }
      val intent = Intent(context, SonariumMediaService::class.java).setAction(ACTION_NEXT)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun previous(context: Context) {
      val svc = synchronized(stateLock) { instance }
      if (svc != null) {
        svc.mainHandler.post { svc.requestPreviousCommand() }
        return
      }
      val intent = Intent(context, SonariumMediaService::class.java).setAction(ACTION_PREVIOUS)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun seekTo(context: Context, positionMs: Long) {
      val position = positionMs.coerceAtLeast(0)
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) pendingSeekMs = position
        currentSvc
      }
      svc?.mainHandler?.post { svc.seekNow(position) }
    }

    fun stopNativePlayback(context: Context) {
      val svc = synchronized(stateLock) {
        val currentSvc = instance
        if (currentSvc == null) {
          pendingSource = null
          pendingSourceRejected = false
          pendingQueue = null
          pendingSeekMs = null
          pendingPlay = false
          pending = pending?.copy(isPlaying = false)
        }
        currentSvc
      }
      svc?.mainHandler?.post { svc.stopNative() }
    }

    fun setDsp(eqJson: String, bassDb: Float, loudnessDb: Float) {
      val settings = NativeDspSettings(eqJson, bassDb, loudnessDb)
      val svc = synchronized(stateLock) {
        pendingDsp = settings
        instance
      }
      svc?.mainHandler?.post {
        svc.applyNativeDsp(eqJson, bassDb, loudnessDb)
      }
    }

    fun setReplayGain(gainLinear: Float) {
      val svc = synchronized(stateLock) {
        pendingReplayGainLinear = gainLinear
        instance
      }
      svc?.mainHandler?.post { svc.applyNativeReplayGain(gainLinear) }
    }

    fun setLimiter(enabled: Boolean) {
      val svc = synchronized(stateLock) {
        pendingLimiterEnabled = enabled
        instance
      }
      svc?.mainHandler?.post { svc.applyNativeLimiter(enabled) }
    }

    fun setVolume(context: Context, volume: Float) {
      val svc = synchronized(stateLock) {
        pendingUserVolume = volume
        instance
      }
      svc?.mainHandler?.post { svc.applyNativeUserVolume(volume) }
    }

    fun setSpeed(context: Context, speed: Float, preservePitch: Boolean) {
      val svc = synchronized(stateLock) {
        pendingSpeed = speed
        pendingPreservePitch = preservePitch
        instance
      }
      svc?.mainHandler?.post {
        svc.applyNativeSpeed(speed, preservePitch)
      }
    }

    fun setPreamp(context: Context, preampDb: Float) {
      val svc = synchronized(stateLock) {
        pendingPreampDb = preampDb
        instance
      }
      svc?.mainHandler?.post { svc.applyNativePreamp(preampDb) }
    }

    /**
     * Opt-in exclusive USB output. The service applies it on the next
     * AudioTrack configuration (and forces the current track to rebuild its
     * AudioTrack so a mid-track toggle takes effect) and falls back to the
     * normal Android mixer path whenever the DAC/API/format cannot honour it.
     */
    fun configureUsbExclusive(context: Context, enabled: Boolean, preferredDeviceId: Int) {
      lastUsbExclusive = enabled
      lastUsbPreferredDeviceId = preferredDeviceId
      val svc = instance
      if (svc != null) {
        svc.mainHandler.post {
          svc.applyUsbExclusiveConfig(enabled, preferredDeviceId)
        }
      }
    }

    fun stopPlayback(context: Context) {
      val svc = instance ?: return
      svc.mainHandler.post { svc.stopPlaybackInternal() }
    }

    fun positionMs(): Long = instance?.mirrorPositionNow() ?: 0L

    fun durationMs(): Long = instance?.currentDurationMs() ?: 0L

    fun routedOutputDevice(): AudioDeviceInfo? = instance?.routedDeviceSnapshot()

    fun stop(context: Context) {
      val svc = synchronized(stateLock) {
        pendingPlay = false
        pending = null
        pendingSource = null
        pendingSourceRejected = false
        pendingQueue = null
        pendingSeekMs = null
        instance
      }
      svc?.let { service -> service.mainHandler.post { service.shutdown() } }
        ?: context.stopService(Intent(context, SonariumMediaService::class.java))
    }

    fun trimMemory(context: Context, level: Int) {
      val svc = instance
      if (svc != null) {
        svc.mainHandler.post { svc.dropDecodedArtwork() }
      }
      SonariumWidgetProvider.clearArtworkCache()
      Log.i("SonariumMediaService", "trimMemory level=$level")
    }

    private fun ensureStarted(context: Context): SonariumMediaService? {
      instance?.let { return it }
      start(context, true)
      return instance
    }

    private fun clearPendingPlaybackRequests() {
      synchronized(stateLock) {
        pending = null
        pendingSource = null
        pendingSourceRejected = false
        pendingQueue = null
        pendingSeekMs = null
        pendingPlay = false
      }
    }

    private fun parseNativeQueue(
      itemsJson: String,
      requestedStartIndex: Int,
    ): ParsedNativeQueue {
      val entries = try {
        val array = JSONArray(itemsJson)
        (0 until array.length()).map { i ->
          val obj = array.optJSONObject(i) ?: return@map null
          val url = obj.optString("url").trim()
          if (url.isEmpty() || !isAllowedNativePlaybackUrl(url)) {
            return@map null
          }
          val id = obj.optString("id").trim().ifEmpty { "$MEDIA_ID-queue-$i" }
          NativeQueueEntry(
            mediaId = id,
            url = url,
            title = obj.optString("title"),
            artist = obj.optString("artist"),
            album = obj.optString("album"),
            artworkUrl = obj.optString("artworkUrl"),
            albumArtist = obj.optString("albumArtist"),
          )
        }
      } catch (error: Exception) {
        Log.w("SonariumMediaService", "Ignoring malformed queue: ${error.message}")
        return ParsedNativeQueue(emptyList(), 0, rejected = false)
      }
      if (requestedStartIndex !in entries.indices) {
        return ParsedNativeQueue(emptyList(), 0, rejected = entries.isNotEmpty())
      }
      val startEntry = entries[requestedStartIndex]
        ?: return ParsedNativeQueue(emptyList(), 0, rejected = true)
      val seen = mutableSetOf<String>()
      val prefix = mutableListOf<NativeQueueEntry>()
      for (i in 0 until requestedStartIndex) {
        val entry = entries[i] ?: continue
        if (!seen.add(entry.mediaId)) continue
        prefix.add(entry)
      }
      prefix.removeAll { it.mediaId == startEntry.mediaId }
      seen.add(startEntry.mediaId)
      val queue = (prefix + startEntry).toMutableList()
      for (i in requestedStartIndex + 1 until entries.size) {
        val entry = entries[i] ?: break
        if (!seen.add(entry.mediaId)) break
        queue.add(entry)
      }
      return ParsedNativeQueue(queue, prefix.size, rejected = false)
    }

    private fun isAllowedNativePlaybackUrl(raw: String): Boolean {
      val uri = android.net.Uri.parse(raw)
      if (uri.userInfo != null) return false
      when (uri.scheme?.lowercase()) {
        "http" -> {
          val host = uri.host?.lowercase()
          if (host != "127.0.0.1" && host != "localhost") return false
          val port = uri.port
          if (port !in 9100..9109) return false
          val path = uri.path ?: return false
          return path.startsWith("/stream/") ||
            path.startsWith("/local/") ||
            path.startsWith("/media/")
        }
        "https" -> {
          val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
          if (host == "localhost" || host == "127.0.0.1" || host == "::1") {
            return false
          }
          return try {
            java.net.InetAddress.getAllByName(host).all { !isPrivateAddress(it) }
          } catch (_: Exception) {
            false
          }
        }
        else -> return false
      }
    }

    private fun isLoopbackHostname(host: String): Boolean {
      val cleaned = host.trim().lowercase().removePrefix("[").removeSuffix("]").trimEnd('.')
      if (cleaned == "localhost") return true
      val ipv4Literal = Regex("""^\d{1,3}(\.\d{1,3}){3}$""").matches(cleaned)
      if (!ipv4Literal && !cleaned.contains(':')) return false
      return runCatching { java.net.InetAddress.getByName(cleaned).isLoopbackAddress }.getOrDefault(false)
    }

    private fun isPrivateAddress(address: java.net.InetAddress): Boolean {
      if (
        address.isAnyLocalAddress ||
        address.isLoopbackAddress ||
        address.isLinkLocalAddress ||
        address.isSiteLocalAddress ||
        address.isMulticastAddress
      ) {
        return true
      }
      val bytes = address.address
      if (bytes.size == 4) {
        val a = bytes[0].toInt() and 0xff
        val b = bytes[1].toInt() and 0xff
        val c = bytes[2].toInt() and 0xff
        if (a == 100 && (b and 0xc0) == 64) return true
        if (a == 198 && (b == 18 || b == 19)) return true
        if (a == 192 && b == 0 && c == 0) return true
        if (a >= 224) return true
      } else if (bytes.size == 16) {
        val first = bytes[0].toInt() and 0xff
        val second = bytes[1].toInt() and 0xff
        if ((first and 0xfe) == 0xfc) return true // unique local fc00::/7
        if (first == 0xfe && (second and 0xc0) == 0x80) return true // link local fe80::/10
        if (first == 0xff) return true // multicast ff00::/8
        val mappedPrefix = (0 until 10).all { bytes[it].toInt() == 0 } &&
          (bytes[10].toInt() and 0xff) == 0xff &&
          (bytes[11].toInt() and 0xff) == 0xff
        if (mappedPrefix) {
          return isPrivateAddress(
            java.net.InetAddress.getByAddress(bytes.copyOfRange(12, 16)),
          )
        }
      }
      return false
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val artworkExecutor = Executors.newSingleThreadExecutor()
  @Volatile private var artworkRequestId = 0
  private var wakeLock: PowerManager.WakeLock? = null
  private lateinit var session: MediaLibraryService.MediaLibrarySession
  private lateinit var player: MirrorPlayer
  private lateinit var usbAudioController: UsbExclusiveAudioController
  private var appliedUsbExclusive = false
  private var appliedUsbPreferredDeviceId = 0
  private var usbBypassApplied = false
  private var nativePlayer: ExoPlayer? = null
  private var castPlayer: androidx.media3.common.Player? = null
  @Volatile private var castMode = false
  @Volatile private var nativeMode = false
  @Volatile private var nativeSourceUrl: String? = null
  @Volatile private var nativeMediaId: String? = null
  private var lastNativeQueue: ParsedNativeQueue? = null
  private var suppressPlayerErrorUntil = 0L
  private var suppressStateUntil = 0L
  private var lastPlayerErrorAt = 0L
  private var lastSeekAt = 0L
  private var stallCheck: Runnable? = null

  // Audio focus is managed here instead of inside ExoPlayer. ExoPlayer stops
  // on a permanent focus loss and never asks again, so a video or ad in
  // another app paused Sonarium for good. A delayed-gain request queues us
  // behind the other app and hands focus back when it finishes.
  private var focusHeld = false
  private var focusRequested = false
  private var resumeOnFocusGain = false
  @Volatile private var userPaused = true
  private var wantsPlayback = false
  private var pausedForFocus = false
  private var focusResumeDeadline = 0L
  private var focusIdleChecks = 0
  @Volatile private var destroyed = false
  private val audioManager by lazy {
    getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  }
  private val platformAudioAttributes: PlatformAudioAttributes by lazy {
    PlatformAudioAttributes.Builder()
      .setUsage(PlatformAudioAttributes.USAGE_MEDIA)
      .setContentType(PlatformAudioAttributes.CONTENT_TYPE_MUSIC)
      .apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          setAllowedCapturePolicy(PlatformAudioAttributes.ALLOW_CAPTURE_BY_NONE)
        }
      }
      .build()
  }
  private val audioFocusListener =
    AudioManager.OnAudioFocusChangeListener { change ->
      mainHandler.post { handleAudioFocusChange(change) }
    }
  private val audioFocusRequest: AudioFocusRequest by lazy {
    AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
      .setAudioAttributes(platformAudioAttributes)
      .setAcceptsDelayedFocusGain(true)
      // Pause for other apps instead of ducking under video/navigation audio.
      .setWillPauseWhenDucked(true)
      .setOnAudioFocusChangeListener(audioFocusListener, mainHandler)
      .build()
  }
  // There is no callback when another media app abandons focus. Wait for
  // music to stop on the device, then ask for focus and resume.
  private val focusResumePoll =
    object : Runnable {
      override fun run() {
        if (destroyed) return
        val am = audioManager
        val musicActive = am?.isMusicActive == true
        val callActive = isCallAudioActive()
        val decision =
          AudioFocusPolicy.resumePollDecision(
            nowMs = SystemClock.elapsedRealtime(),
            deadlineMs = focusResumeDeadline,
            userPaused = userPaused,
            pausedForFocus = pausedForFocus,
            musicActive = musicActive,
            idleChecks = focusIdleChecks,
            callActive = callActive,
          )
        when (decision) {
          FocusResumePollDecision.STOP -> return
          FocusResumePollDecision.GIVE_UP -> {
            // Give up waiting and let the UI settle on paused instead of
            // showing playing while another app has the audio.
            giveUpFocusResume()
            return
          }
          FocusResumePollDecision.WAIT -> {
            // Give the other app time to start its player. A video or ad keeps
            // music active once it begins; resuming on the first quiet moment
            // would steal focus back while it is still buffering. During a
            // call or voice route, wait without ever requesting focus.
            if (callActive) {
              focusIdleChecks = 0
              focusResumeDeadline = SystemClock.elapsedRealtime() + 5 * 60_000
            } else {
              focusIdleChecks = AudioFocusPolicy.nextIdleChecks(musicActive, focusIdleChecks)
            }
            mainHandler.postDelayed(this, AudioFocusPolicy.resumePollDelayMs(decision, callActive))
            return
          }
          FocusResumePollDecision.REQUEST_FOCUS -> {
            if (am == null) {
              giveUpFocusResume()
              return
            }
            when (am.requestAudioFocus(audioFocusRequest)) {
              AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> {
                focusHeld = true
                focusRequested = true
                focusIdleChecks = 0
                focusResumeDeadline = 0L
                resumeOnFocusGain = false
                startPlaybackInternal()
                return
              }
              AudioManager.AUDIOFOCUS_REQUEST_DELAYED -> {
                focusRequested = true
                focusIdleChecks = 0
                mainHandler.postDelayed(this, AudioFocusPolicy.RETRY_DELAY_MS)
                return
              }
              else -> {
                // Refused for now: back off instead of hammering focus while
                // another app or a call still owns it.
                focusIdleChecks = 0
                mainHandler.postDelayed(this, AudioFocusPolicy.RETRY_DELAY_MS)
                return
              }
            }
          }
        }
      }
    }

  // Low-RAM devices decode smaller covers; 512px is wasteful on a 1 GB phone.
  private val artworkMaxDimension: Int
    get() =
      if ((getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager)
          ?.isLowRamDevice == true
      ) {
        384
      } else {
        512
      }
  private var nativeEq: Equalizer? = null
  private var nativeBass: BassBoost? = null
  private var nativeLoudness: LoudnessEnhancer? = null
  private var nativeLimiter: AudioEffect? = null
  // Last parameters written to each effect. AudioEffect calls cross into
  // AudioFlinger; rebinding or re-setting unchanged values during playback
  // causes clicks and disturbs Bluetooth earbud DSP/codec state.
  private var nativeEffectsSessionId = 0
  private var nativeEqApplied: String? = null
  private var nativeBassApplied = Int.MIN_VALUE
  private var nativeLoudnessApplied = Int.MIN_VALUE
  private var nativeLimiterSessionId = 0
  private var nativeLimiterApplied = false
  private var lastAppliedSpeed = Float.NaN
  private var lastAppliedPitch = Float.NaN
  private var lastAppliedPlayerVolume = Float.NaN
  private var autoLibrary: AutoLibrary = AutoLibrary()
  private var sessionExtrasKey: String? = null
  private var lastPublishedUsbStatus: UsbExclusiveStatus? = null
  private var dspBandsJson = "[0,0,0,0,0]"
  private var dspBassDb = 0f
  private var dspLoudnessDb = 0f
  private var dspPreampDb = 0f
  // User volume and ReplayGain are kept apart: a gain change must never
  // overwrite the volume slider, and the product is clamped to full scale.
  private var userVolume = 1f
  private var replayGainLinear = 1f
  private var preampLinear = 1f
  private var nativeSpeed = 1f
  private var nativePreservePitch = true
  private var limiterRequested = false
  @Volatile private var current: NowPlaying? = null
  private var artworkUrl: String? = null
  private var artwork: Bitmap? = null
  private var widgetHasNext = true
  private var widgetHasPrevious = true
  private var isForeground = false
  private var metadataState: MediaMetadata? = null

  @Volatile private var mirrorPlaying = false
  @Volatile private var confirmedNativePlaying = false
  @Volatile private var mirrorPositionMs = 0L
  @Volatile private var mirrorDurationMs = 0L
  @Volatile private var mirrorPositionSetAt = SystemClock.elapsedRealtime()
  @Volatile private var liveSnapshot: LiveSnapshot? = null

  private val detachForegroundRunnable = Runnable {
    // Keep the foreground notification alive while paused for focus: a long
    // call must not let the system kill the service and lose focus resume.
    if (
      current?.isPlaying != true &&
      isForeground &&
      !pausedForFocus &&
      !wantsPlayback
    ) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_DETACH)
      } else {
        @Suppress("DEPRECATION") stopForeground(false)
      }
      isForeground = false
    }
  }

  private val noisyReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action != AudioManager.ACTION_AUDIO_BECOMING_NOISY) return
      if (destroyed) return
      // Some OEMs emit the noisy broadcast while switching *to* a Bluetooth
      // route. Keep playing when the selected route is still remote; only a
      // move back to a local speaker pauses.
      if (!shouldPauseOnNoisy()) return
      pauseFromSystem()
    }
  }
  private var noisyRegistered = false
  private var lastRemoteDeviceAddedAt = 0L
  private val audioDeviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
      if (addedDevices == null) return
      if (addedDevices.any { AudioRoutePolicy.isRemoteType(it.type) }) {
        lastRemoteDeviceAddedAt = SystemClock.elapsedRealtime()
      }
      reapplyNativeEffectsForRoute()
    }

    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
      reapplyNativeEffectsForRoute()
    }
  }

  private fun reapplyNativeEffectsForRoute() {
    if (destroyed || !nativeMode) return
    applyNativeDsp(dspBandsJson, dspBassDb, dspLoudnessDb)
    applyNativeLimiter(limiterRequested)
  }
  private var audioDevicesRegistered = false

  /**
   * State-only player. It never renders audio; it exists so Media3 exposes an
   * accurate lock screen/notification transport state, and so every command
   * from the system can be forwarded to the WebView player that actually owns
   * the stream.
   */
  private inner class MirrorPlayer(looper: Looper) : SimpleBasePlayer(looper) {
    fun update(state: NowPlaying) {
      mirrorPlaying = state.isPlaying
      mirrorPositionMs = state.positionMs.coerceAtLeast(0)
      mirrorDurationMs = state.durationMs.coerceAtLeast(0)
      mirrorPositionSetAt = SystemClock.elapsedRealtime()
      refreshSnapshot()
      invalidateState()
    }

    fun updateFromNative(isPlaying: Boolean, positionMs: Long, durationMs: Long) {
      mirrorPlaying = isPlaying
      mirrorPositionMs = positionMs.coerceAtLeast(0)
      mirrorDurationMs = durationMs.coerceAtLeast(0)
      mirrorPositionSetAt = SystemClock.elapsedRealtime()
      refreshSnapshot()
      invalidateState()
    }

    fun positionNow(): Long =
      if (mirrorPlaying) {
        mirrorPositionMs + (SystemClock.elapsedRealtime() - mirrorPositionSetAt)
      } else {
        mirrorPositionMs
      }

    override fun getState(): State {
      val hasItem = current != null
      val md = metadataState ?: MediaMetadata.EMPTY
      val playlist = if (!hasItem) {
        emptyList()
      } else {
        listOf(
          MediaItemData.Builder(MEDIA_ID)
            .setMediaItem(
              MediaItem.Builder()
                .setMediaId(MEDIA_ID)
                .setMediaMetadata(md)
                .build(),
            )
            .setMediaMetadata(md)
            .setDurationUs(
              if (mirrorDurationMs > 0) mirrorDurationMs * 1000 else C.TIME_UNSET,
            )
            .setIsSeekable(true)
            .build(),
        )
      }

      // Advertise only commands this mirror actually handles. addAllCommands()
      // made controllers call unsupported setters (volume, speed, repeat) which
      // SimpleBasePlayer rejects with "Missing implementation".
      val commands = Player.Commands.Builder()
        .add(Player.COMMAND_PLAY_PAUSE)
        .add(Player.COMMAND_PREPARE)
        .add(Player.COMMAND_STOP)
        .add(Player.COMMAND_SET_MEDIA_ITEM)
        .add(Player.COMMAND_SEEK_BACK)
        .add(Player.COMMAND_SEEK_FORWARD)
        .add(Player.COMMAND_SEEK_TO_DEFAULT_POSITION)
        .add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        .add(Player.COMMAND_SEEK_IN_CURRENT_WINDOW)
        .add(Player.COMMAND_GET_CURRENT_MEDIA_ITEM)
        .add(Player.COMMAND_GET_TIMELINE)
        .add(Player.COMMAND_GET_MEDIA_ITEMS_METADATA)
        .add(Player.COMMAND_GET_METADATA)
        .add(Player.COMMAND_GET_AUDIO_ATTRIBUTES)
        .add(Player.COMMAND_GET_VOLUME)
        .add(Player.COMMAND_GET_DEVICE_VOLUME)
        .add(Player.COMMAND_GET_TRACKS)
        .add(Player.COMMAND_RELEASE)
      if (widgetHasNext) {
        commands
          .add(Player.COMMAND_SEEK_TO_NEXT)
          .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
          .add(Player.COMMAND_SEEK_TO_NEXT_WINDOW)
      }
      if (widgetHasPrevious) {
        commands
          .add(Player.COMMAND_SEEK_TO_PREVIOUS)
          .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
          .add(Player.COMMAND_SEEK_TO_PREVIOUS_WINDOW)
      }

      val speed =
        if (nativeMode && nativeSpeed.isFinite() && nativeSpeed > 0f) nativeSpeed else 1f
      return State.Builder()
        .setAvailableCommands(commands.build())
        .setPlayWhenReady(
          mirrorPlaying,
          Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST,
        )
        .setPlaybackState(if (hasItem) Player.STATE_READY else Player.STATE_IDLE)
        .setPlaybackParameters(
          androidx.media3.common.PlaybackParameters(speed, 1f),
        )
        .setPlaylist(playlist)
        .setCurrentMediaItemIndex(0)
        .setContentPositionMs(
          SimpleBasePlayer.PositionSupplier.getExtrapolating(
            mirrorPositionMs,
            if (mirrorPlaying) speed else 0f,
          ),
        )
        .build()
    }

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
      if (nativeMode) {
        // Do not publish PLAYING until ExoPlayer actually accepts the request;
        // focus may be delayed or refused.
        if (playWhenReady) startPlaybackWithFocus() else pausePlaybackByUser()
        syncMirrorFromNative()
      } else {
        mirrorPositionMs = positionNow()
        mirrorPositionSetAt = SystemClock.elapsedRealtime()
        // A play request from the media session only asks JS to resolve and
        // start a source. Do not publish PLAYING (or advance the stale
        // position) until the native/JS bridge confirms real playback;
        // otherwise a failed stream leaves the session claiming to play in
        // silence.
        if (!playWhenReady) {
          mirrorPlaying = false
          invalidateState()
        }
        dispatch(if (playWhenReady) "play" else "pause")
      }
      return Futures.immediateFuture(null)
    }

    override fun handleSeek(
      mediaItemIndex: Int,
      positionMs: Long,
      seekCommand: Int,
    ): ListenableFuture<*> {
      when (seekCommand) {
        // next/previous are dispatched by sessionCallback below; seeking the
        // single-item mirror would only fight the queue that lives in JS.
        Player.COMMAND_SEEK_TO_NEXT,
        Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
        Player.COMMAND_SEEK_TO_PREVIOUS,
        Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> Unit
        else -> {
          mirrorPositionMs = positionMs.coerceAtLeast(0)
          mirrorPositionSetAt = SystemClock.elapsedRealtime()
          invalidateState()
          if (nativeMode) {
            nativePlayer?.seekTo(positionMs.coerceAtLeast(0))
            refreshSnapshot()
          } else {
            dispatch("seek", positionMs)
          }
        }
      }
      return Futures.immediateFuture(null)
    }

    override fun handlePrepare(): ListenableFuture<*> = Futures.immediateFuture(null)

    override fun handleSetMediaItems(
      mediaItems: MutableList<MediaItem>,
      startIndex: Int,
      startPositionMs: Long,
    ): ListenableFuture<*> {
      handleAutoOrNativeMediaItems(mediaItems, startIndex, startPositionMs)
      return Futures.immediateFuture(null)
    }

    override fun handleStop(): ListenableFuture<*> {
      pauseNow()
      return Futures.immediateFuture(null)
    }

    override fun handleRelease(): ListenableFuture<*> = Futures.immediateFuture(null)

    fun pauseNow() {
      mirrorPositionMs = positionNow()
      mirrorPositionSetAt = SystemClock.elapsedRealtime()
      mirrorPlaying = false
      invalidateState()
      if (nativeMode) {
        pausePlaybackByUser()
      } else {
        dispatch("pause")
      }
    }

    fun refresh() {
      invalidateState()
    }
  }

  private fun mirrorPositionNow(): Long =
    if (::player.isInitialized) player.positionNow() else mirrorPositionMs

  private fun currentDurationMs(): Long = mirrorDurationMs

  private fun isTransportPlaying(exo: ExoPlayer): Boolean =
    exo.playWhenReady &&
      (exo.playbackState == Player.STATE_READY || exo.playbackState == Player.STATE_BUFFERING)

  private fun pauseFromSystem() {
    if (destroyed || pausedForFocus) return
    if (nativeMode) {
      // Treat a system pause (headphones unplugged) as a real user pause so
      // audio focus is released and a delayed focus request cannot resume it.
      pausePlaybackByUser()
      return
    }
    nativePlayer?.pause()
    cancelStallWatchdog()
    stopTicking()
    player.pauseNow()
  }

  private fun armStallWatchdog() {
    cancelStallWatchdog()
    val exo = nativePlayer ?: return
    // Only treat buffering as a stall when no new data arrives. A slow but
    // healthy stream keeps moving bufferedPosition; a dead URL does not.
    var lastBuffered = exo.bufferedPosition
    var idleChecks = 0
    val runnable =
      object : Runnable {
        override fun run() {
          val player = nativePlayer ?: return
          if (player.playbackState != Player.STATE_BUFFERING || !player.playWhenReady) {
            return
          }
          val buffered = player.bufferedPosition
          // Any change counts as progress. A seek can move bufferedPosition
          // backwards while the stream is fine, and a strictly-greater test
          // would then look like a stall.
          if (buffered != lastBuffered) {
            lastBuffered = buffered
            idleChecks = 0
          } else {
            idleChecks += 1
          }
          if (idleChecks >= 2) {
            emit("error", "code" to "stalled", "message" to "Playback stalled while buffering")
          } else {
            mainHandler.postDelayed(this, 5_000)
          }
        }
      }
    stallCheck = runnable
    mainHandler.postDelayed(runnable, 5_000)
  }

  private fun cancelStallWatchdog() {
    stallCheck?.let { mainHandler.removeCallbacks(it) }
    stallCheck = null
  }

  private fun shouldPauseOnNoisy(): Boolean =
    try {
      val routedType = routedDeviceSnapshot()?.type
      val attributeRouteType = activeAttributeRouteType()
      val am = audioManager
      val recentRemote =
        SystemClock.elapsedRealtime() - lastRemoteDeviceAddedAt <= 2_000L
      AudioRoutePolicy.shouldPauseForNoisy(
        routedType = routedType,
        attributeRouteType = attributeRouteType,
        bluetoothA2dpActive = am?.isBluetoothA2dpOn == true,
        bluetoothScoActive = am?.isBluetoothScoOn == true,
        remoteConnectedRecently = recentRemote,
      )
    } catch (error: Throwable) {
      Log.w("SonariumMediaService", "Noisy route check failed: ${error.javaClass.simpleName}")
      // Prefer pausing when the route cannot be determined.
      true
    }

  private fun activeAttributeRouteType(): Int? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
    val am = audioManager ?: return null
    return runCatching {
      am.getAudioDevicesForAttributes(platformAudioAttributes).firstOrNull()?.type
    }.getOrNull()
  }

  private fun routedDeviceSnapshot(): AudioDeviceInfo? =
    if (::usbAudioController.isInitialized) usbAudioController.currentRoutedDevice() else null

  private val sessionCallback = object : MediaLibraryService.MediaLibrarySession.Callback {
    override fun onConnect(
      session: MediaSession,
      controller: MediaSession.ControllerInfo,
    ): MediaSession.ConnectionResult =
      if (SonariumPrivacyPolicy.isTrustedController(controller.packageName, packageName)) {
        super.onConnect(session, controller)
      } else {
        MediaSession.ConnectionResult.reject()
      }

    private fun browserDenied(browser: MediaSession.ControllerInfo): Boolean =
      !SonariumPrivacyPolicy.canBrowseLibrary(
        browser.packageName,
        packageName,
        mediaShieldEnabled(),
      )

    // Play/pause/seek go straight to the player. The queue lives in the web
    // UI, so next/previous are intercepted and handed over to it instead.
    override fun onPlayerCommandRequest(
      session: MediaSession,
      controller: MediaSession.ControllerInfo,
      command: Int,
    ): Int = when (command) {
      Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM ->
        requestNextCommand()
      Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM ->
        requestPreviousCommand()
      else -> SessionResult.RESULT_SUCCESS
    }

    override fun onAddMediaItems(
      session: MediaSession,
      controller: MediaSession.ControllerInfo,
      mediaItems: MutableList<MediaItem>,
    ): ListenableFuture<MutableList<MediaItem>> {
      val resolved = mediaItems.map { item ->
        val autoId = SonariumAutoBrowse.itemIdFromMediaId(item.mediaId)
        if (autoId == null) {
          item
        } else {
          findAutoItem(autoId)?.let { autoItemToMediaItem(it, autoContextFrom(item)) } ?: item
        }
      }.toMutableList()
      return Futures.immediateFuture(resolved)
    }

    override fun onSetMediaItems(
      session: MediaSession,
      controller: MediaSession.ControllerInfo,
      mediaItems: MutableList<MediaItem>,
      startIndex: Int,
      startPositionMs: Long,
    ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
      val safeIndex = startIndex.coerceIn(0, (mediaItems.size - 1).coerceAtLeast(0))
      return Futures.immediateFuture(
        MediaSession.MediaItemsWithStartPosition(
          mediaItems,
          safeIndex,
          startPositionMs.coerceAtLeast(0),
        ),
      )
    }

    override fun onGetLibraryRoot(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      params: MediaLibraryService.LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> =
      if (browserDenied(browser)) {
        Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED))
      } else {
        Futures.immediateFuture(
          LibraryResult.ofItem(autoRootItem(), params),
        )
      }

    override fun onGetChildren(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      parentId: String,
      page: Int,
      pageSize: Int,
      params: MediaLibraryService.LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
      if (browserDenied(browser)) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED))
      }
      val children: List<MediaItem>? = when (parentId) {
        SonariumAutoBrowse.ROOT_ID -> autoRootChildren()
        SonariumAutoBrowse.QUEUE_ID ->
          SonariumAutoBrowse.page(queueItemsForBrowse(), page, pageSize).map {
            autoItemToMediaItem(it, SonariumAutoBrowse.CONTEXT_QUEUE)
          }
        SonariumAutoBrowse.FAVORITES_ID ->
          SonariumAutoBrowse.page(autoLibrary.favorites, page, pageSize).map {
            autoItemToMediaItem(it, SonariumAutoBrowse.CONTEXT_FAVORITES)
          }
        SonariumAutoBrowse.LIBRARY_ID ->
          SonariumAutoBrowse.page(autoLibrary.library, page, pageSize).map {
            autoItemToMediaItem(it, SonariumAutoBrowse.CONTEXT_LIBRARY)
          }
        SonariumAutoBrowse.PLAYLISTS_ID ->
          SonariumAutoBrowse.pageOf(
            SonariumAutoBrowse.activePlaylists(autoLibrary),
            page,
            pageSize,
          ).map { autoPlaylistFolderItem(it) }
        else -> {
          val playlistId = SonariumAutoBrowse.playlistIdFromFolderId(parentId)
          if (playlistId == null) {
            null
          } else {
            val playlist = autoLibrary.playlists.firstOrNull { it.id == playlistId }
            if (playlist == null) {
              null
            } else {
              SonariumAutoBrowse.page(playlist.items, page, pageSize).map {
                autoItemToMediaItem(
                  it,
                  SonariumAutoBrowse.playlistContext(playlistId),
                )
              }
            }
          }
        }
      }
      if (children == null) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE))
      }
      return Futures.immediateFuture(
        LibraryResult.ofItemList(ImmutableList.copyOf(children), params),
      )
    }

    override fun onGetItem(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      mediaId: String,
    ): ListenableFuture<LibraryResult<MediaItem>> {
      if (browserDenied(browser)) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED))
      }
      val item = when (mediaId) {
        SonariumAutoBrowse.ROOT_ID -> autoRootItem()
        SonariumAutoBrowse.QUEUE_ID ->
          autoFolderItem(SonariumAutoBrowse.QUEUE_ID, SonariumAutoBrowse.QUEUE_TITLE)
        SonariumAutoBrowse.FAVORITES_ID ->
          autoFolderItem(SonariumAutoBrowse.FAVORITES_ID, SonariumAutoBrowse.FAVORITES_TITLE)
        SonariumAutoBrowse.PLAYLISTS_ID ->
          autoFolderItem(SonariumAutoBrowse.PLAYLISTS_ID, SonariumAutoBrowse.PLAYLISTS_TITLE)
        SonariumAutoBrowse.LIBRARY_ID ->
          autoFolderItem(SonariumAutoBrowse.LIBRARY_ID, SonariumAutoBrowse.LIBRARY_TITLE)
        else -> {
          val playlistId = SonariumAutoBrowse.playlistIdFromFolderId(mediaId)
          if (playlistId != null) {
            autoLibrary.playlists.firstOrNull { it.id == playlistId }
              ?.let { autoPlaylistFolderItem(it) }
          } else {
            val id = SonariumAutoBrowse.itemIdFromMediaId(mediaId)
            id?.let { findAutoItem(it) }?.let { autoItemToMediaItem(it) }
          }
        }
      }
      return if (item != null) {
        Futures.immediateFuture(LibraryResult.ofItem(item, null))
      } else {
        Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE))
      }
    }

    override fun onSearch(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      query: String,
      params: MediaLibraryService.LibraryParams?,
    ): ListenableFuture<LibraryResult<Void>> {
      if (browserDenied(browser)) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED))
      }
      val count = SonariumAutoBrowse.searchAll(
        autoLibrary,
        queueItemsForBrowse(),
        query,
      ).size
      runCatching { session.notifySearchResultChanged(browser, query, count, params) }
      return Futures.immediateFuture(LibraryResult.ofVoid(params))
    }

    override fun onGetSearchResult(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      query: String,
      page: Int,
      pageSize: Int,
      params: MediaLibraryService.LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
      if (browserDenied(browser)) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED))
      }
      val results = SonariumAutoBrowse.searchAll(
        autoLibrary,
        queueItemsForBrowse(),
        query,
        page,
        pageSize,
      ).map { autoItemToMediaItem(it, SonariumAutoBrowse.CONTEXT_ALL) }
      return Futures.immediateFuture(
        LibraryResult.ofItemList(ImmutableList.copyOf(results), params),
      )
    }

    override fun onSubscribe(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      parentId: String,
      params: MediaLibraryService.LibraryParams?,
    ): ListenableFuture<LibraryResult<Void>> {
      if (browserDenied(browser)) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED))
      }
      if (!isKnownAutoParent(parentId)) {
        return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE))
      }
      return Futures.immediateFuture(LibraryResult.ofVoid(params))
    }

    override fun onUnsubscribe(
      session: MediaLibraryService.MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      parentId: String,
    ): ListenableFuture<LibraryResult<Void>> =
      Futures.immediateFuture(LibraryResult.ofVoid())

    override fun onPlaybackResumption(
      session: MediaSession,
      controller: MediaSession.ControllerInfo,
    ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
      if (
        mediaShieldEnabled() ||
        !SonariumPrivacyPolicy.isTrustedController(controller.packageName, packageName)
      ) {
        return Futures.immediateFailedFuture(
          IllegalStateException("Playback resumption is blocked by the media privacy shield"),
        )
      }
      val exo = nativePlayer
      if (exo != null && exo.mediaItemCount > 0) {
        val items = (0 until exo.mediaItemCount).map { exo.getMediaItemAt(it) }
        val index = exo.currentMediaItemIndex.coerceIn(0, items.lastIndex)
        return Futures.immediateFuture(
          MediaSession.MediaItemsWithStartPosition(
            items,
            index,
            exo.currentPosition.coerceAtLeast(0),
          ),
        )
      }
      val queuePlayable = queueItemsForBrowse().filter { !it.url.isNullOrBlank() }
      val playable = if (queuePlayable.isNotEmpty()) {
        queuePlayable
      } else {
        SonariumAutoBrowse.searchSources(autoLibrary, queueItemsForBrowse())
          .filter { !it.url.isNullOrBlank() }
      }
      if (playable.isEmpty()) {
        return Futures.immediateFailedFuture<MediaSession.MediaItemsWithStartPosition>(
          IllegalStateException("No playback to resume"),
        )
      }
      val items = playable.mapNotNull { item ->
        val url = item.url?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        MediaItem.Builder()
          .setMediaId(item.id)
          .setUri(url)
          .setMediaMetadata(autoMetadata(item))
          .build()
      }
      return Futures.immediateFuture(
        MediaSession.MediaItemsWithStartPosition(items, 0, 0L),
      )
    }
  }

  private fun isKnownAutoParent(parentId: String): Boolean =
    when (parentId) {
      SonariumAutoBrowse.ROOT_ID,
      SonariumAutoBrowse.QUEUE_ID,
      SonariumAutoBrowse.FAVORITES_ID,
      SonariumAutoBrowse.PLAYLISTS_ID,
      SonariumAutoBrowse.LIBRARY_ID -> true
      else -> {
        val playlistId = SonariumAutoBrowse.playlistIdFromFolderId(parentId)
        playlistId != null && autoLibrary.playlists.any { it.id == playlistId }
      }
    }

  /**
   * Native queue fallback for headless car controllers. When the WebView is
   * attached it owns next/previous (shuffle, repeat, resolution); without it
   * ExoPlayer's resolved queue advances directly.
   */
  private fun requestNextCommand(): Int {
    if (castMode) {
      try {
        val c = castPlayer
        if (c != null && c.hasNextMediaItem()) {
          c.seekToNextMediaItem()
          syncMirrorFromCast()
        } else {
          dispatch("next")
        }
      } catch (_: Throwable) { dispatch("next") }
      return SessionResult.RESULT_SUCCESS
    }
    if (actionListener == null && nativeMode) {
      val exo = nativePlayer
      if (exo != null && exo.hasNextMediaItem()) {
        exo.seekToNextMediaItem()
        syncMirrorFromNative()
      }
      return SessionResult.RESULT_SUCCESS
    }
    dispatch("next")
    return SessionResult.RESULT_SUCCESS
  }

  private fun requestPreviousCommand(): Int {
    if (castMode) {
      try {
        val c = castPlayer
        if (c != null) {
          if (c.hasPreviousMediaItem()) c.seekToPreviousMediaItem() else c.seekTo(0)
          syncMirrorFromCast()
        } else {
          dispatch("previous")
        }
      } catch (_: Throwable) { dispatch("previous") }
      return SessionResult.RESULT_SUCCESS
    }
    if (actionListener == null && nativeMode) {
      val exo = nativePlayer
      if (exo != null) {
        if (exo.hasPreviousMediaItem()) {
          exo.seekToPreviousMediaItem()
        } else {
          exo.seekTo(0)
        }
        syncMirrorFromNative()
      }
      return SessionResult.RESULT_SUCCESS
    }
    dispatch("previous")
    return SessionResult.RESULT_SUCCESS
  }

  private val notificationProvider = object : MediaNotification.Provider {
    override fun createNotification(
      mediaSession: MediaSession,
      customLayout: ImmutableList<androidx.media3.session.CommandButton>,
      actionFactory: MediaNotification.ActionFactory,
      onNotificationChangedCallback: MediaNotification.Provider.Callback,
    ): MediaNotification {
      return MediaNotification(
        NOTIFICATION_ID,
        buildNotification(nowPlayingFromPlayer(), mediaSession, actionFactory),
      )
    }

    override fun handleCustomCommand(
      session: MediaSession,
      action: String,
      extras: android.os.Bundle,
    ): Boolean = false
  }

  override fun onGetSession(
    controllerInfo: MediaSession.ControllerInfo,
  ): MediaLibraryService.MediaLibrarySession = session

  override fun onCreate() {
    super.onCreate()
    val initialPending = synchronized(stateLock) {
      instance = this
      InitialPendingState(
        source = pendingSource,
        sourceRejected = pendingSourceRejected,
        queue = pendingQueue,
        seekMs = pendingSeekMs,
        volume = pendingUserVolume,
        replayGain = pendingReplayGainLinear,
        limiter = pendingLimiterEnabled,
        dsp = pendingDsp,
        speed = pendingSpeed,
        preservePitch = pendingPreservePitch,
        preampDb = pendingPreampDb,
        autoLibrary = pendingAutoLibrary ?: cachedAutoLibrary,
      ).also {
        pendingSource = null
        pendingSourceRejected = false
        pendingQueue = null
        pendingSeekMs = null
        pendingUserVolume = null
        pendingReplayGainLinear = null
        pendingLimiterEnabled = null
        pendingDsp = null
        pendingAutoLibrary = null
      }
    }
    createChannel()

    player = MirrorPlayer(Looper.getMainLooper())
    usbAudioController = UsbExclusiveAudioController(this) { refreshUsbAudioPath() }
    appliedUsbExclusive = lastUsbExclusive
    appliedUsbPreferredDeviceId = lastUsbPreferredDeviceId
    usbAudioController.updateRequest(lastUsbExclusive, lastUsbPreferredDeviceId)
    usbAudioController.start()
    usbExclusiveStatus = usbAudioController.statusSnapshot()
    nativePlayer = ExoPlayer.Builder(
      this,
      SonariumAudioRenderersFactory(this, usbAudioController.audioTrackProvider()),
    )
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(C.USAGE_MEDIA)
          .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
          .setAllowedCapturePolicy(C.ALLOW_CAPTURE_BY_NONE)
          .build(),
        // Focus is handled by startPlaybackWithFocus / handleAudioFocusChange.
        false,
      )
      // The service owns noisy-route handling so OEM route-switch broadcasts
      // cannot pause native playback while audio is still routed remotely.
      .setHandleAudioBecomingNoisy(false)
      // Keep Wi-Fi/CPU alive for network playback when the screen is off.
      .setWakeMode(C.WAKE_MODE_NETWORK)
      .setLoadControl(
        androidx.media3.exoplayer.DefaultLoadControl.Builder()
          .setBufferDurationsMs(
            10_000, // minimum buffer
            30_000, // maximum buffer
            1_500, // start playback
            3_000, // resume after a rebuffer
          )
          .setTargetBufferBytes(4 * 1024 * 1024)
          .build(),
      )
      .build()
      .apply {
        addListener(object : Player.Listener {
          override fun onPlaybackStateChanged(state: Int) {
            if (destroyed) return
            when (state) {
              Player.STATE_READY -> {
                cancelStallWatchdog()
                applyNativeDsp(dspBandsJson, dspBassDb, dspLoudnessDb)
                applyNativeLimiter(limiterRequested)
                applyNativeVolume()
                emit("ready")
              }
              Player.STATE_BUFFERING -> {
                // A stream that never leaves buffering (expired URL, network
                // handoff) should recover through the JS source resolver.
                if (nativeMode) armStallWatchdog()
              }
              Player.STATE_IDLE -> cancelStallWatchdog()
              Player.STATE_ENDED -> {
                cancelStallWatchdog()
                // A failed source can report ENDED right after its error. Do
                // not let that look like a natural track end, or the queue
                // advances past every track that failed to resolve. A bad seek
                // on an unseekable stream can also land here; the JS side owns
                // real track completion.
                val now = SystemClock.elapsedRealtime()
                if (now - lastPlayerErrorAt > 2_000 && now - lastSeekAt > 2_000) {
                  emit("ended")
                }
                syncMirrorFromNative()
              }
            }
          }

          override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (destroyed) return
            val exo = nativePlayer
            // Do not cancel the stall watchdog here: ExoPlayer reports
            // isPlaying=false right after entering BUFFERING, which would
            // disarm the runnable for exactly the mid-track stalls it exists
            // for. The runnable re-checks playbackState and playWhenReady.
            syncMirrorFromNative()
            // Recover if the player was paused outside the service's focus /
            // noisy / user pause paths while playback was still wanted (for
            // example an OEM or media-key side effect while leaving the app).
            if (
              !isPlaying &&
              exo != null &&
              nativeMode &&
              wantsPlayback &&
              !userPaused &&
              !pausedForFocus &&
              !exo.playWhenReady &&
              exo.playbackState == Player.STATE_READY
            ) {
              Log.w(
                "SonariumMediaService",
                "ExoPlayer paused unexpectedly while playback was wanted; resuming",
              )
              startPlaybackWithFocus()
              return
            }
            // Keep the webview transport icon in sync when the service
            // resumes, pauses or hands playback back without a JS command.
            // A buffer underrun also reports isPlaying=false while
            // playWhenReady stays true; emitting that as a user pause made
            // the webview call playbackPause and paused the track for good.
            if (SystemClock.elapsedRealtime() >= suppressStateUntil) {
              when {
                isPlaying -> emit("state", "playing" to true, "reason" to "user")
                pausedForFocus && !userPaused ->
                  emit("state", "playing" to false, "reason" to "focus")
                exo != null && !exo.playWhenReady ->
                  emit("state", "playing" to false, "reason" to "user")
                // Buffering with playWhenReady=true: stay playing in the UI.
              }
            }
            if (isPlaying) startTicking() else stopTicking()
          }

          override fun onAudioSessionIdChanged(audioSessionId: Int) {
            if (destroyed) return
            // Bluetooth/USB route changes open a new audio session. Effects
            // stay bound to the old one, so rebuild EQ, bass, loudness and the
            // limiter instead of only the limiter. Pass the new session id
            // explicitly: exo.audioSessionId may still report the old value
            // while this callback runs.
            if (audioSessionId <= 0) return
            if (!nativeMode) {
              releaseNativeDsp()
              return
            }
            applyNativeDsp(dspBandsJson, dspBassDb, dspLoudnessDb, audioSessionId)
            applyNativeLimiter(limiterRequested, audioSessionId)
            applyNativeVolume()
          }

          override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
            if (destroyed) return
            val now = SystemClock.elapsedRealtime()
            if (now < suppressPlayerErrorUntil) {
              // Replacing the queue/source can surface an error from the media
              // item that was just detached. Keep the new track alive.
              Log.w(
                "SonariumMediaService",
                "Ignoring stale player error during source switch: ${error.errorCodeName}",
              )
              return
            }
            // A seek in a progressive stream that does not support in-stream
            // seeks (for example some FLAC sources) can throw instead of landing
            // at the target. Reopen the item at the requested position so HTTP
            // range support can satisfy the seek.
            val seekTarget = mirrorPositionMs
            val recentSeek = now - lastSeekAt <= 3_000
            lastSeekAt = 0L
            if (recentSeek && nativeMode && seekTarget > 0) {
              val exo = nativePlayer
              val item = exo?.currentMediaItem
              if (exo != null && item != null) {
                Log.w(
                  "SonariumMediaService",
                  "Recovering playback after seek error at ${seekTarget}ms: ${error.errorCodeName}",
                )
                lastPlayerErrorAt = now
                suppressPlayerErrorUntil = now + 1_500
                exo.setMediaItem(item, seekTarget)
                exo.prepare()
                if (wantsPlayback && !userPaused) {
                  exo.playWhenReady = true
                }
                syncMirrorFromNative()
                return
              }
            }
            lastPlayerErrorAt = now
            val causes = generateSequence(error as Throwable?) { it.cause }.toList()
            val detail = causes
              .mapNotNull { it.message?.trim() }
              .firstOrNull {
                it.contains("Response code", ignoreCase = true) ||
                  it.contains("HTTP", ignoreCase = true)
              }
            val message =
              listOfNotNull(error.message?.takeIf { it.isNotBlank() }, detail)
                .distinct()
                .joinToString(": ")
                .ifBlank { error.errorCodeName }
            emit(
              "error",
              "code" to error.errorCodeName,
              "message" to message,
            )
            syncMirrorFromNative()
          }

          override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            // Only report playback moving on its own. Playlist rewrites (queue
            // sends, tail appends) also fire this callback but the current
            // track did not change, and reporting them would advance JS.
            if (destroyed || !nativeMode) return
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) return
            val exo = nativePlayer ?: return
            nativeSourceUrl = mediaItem?.localConfiguration?.uri?.toString()
            nativeMediaId = mediaItem?.mediaId
            if (::usbAudioController.isInitialized) {
              usbAudioController.updateSourceUrl(nativeSourceUrl)
            }
            applyNativeItemMetadata(exo, mediaItem)
            refreshSnapshot()
            emit(
              "track-changed",
              "index" to exo.currentMediaItemIndex,
              "mediaId" to (mediaItem?.mediaId ?: ""),
              "positionMs" to exo.currentPosition.coerceAtLeast(0),
            )
            syncMirrorFromNative()
          }
        })
      }
    applyNativeSpeed(initialPending.speed, initialPending.preservePitch)
    applyNativePreamp(initialPending.preampDb)
    val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager
    wakeLock = powerManager?.newWakeLock(
      PowerManager.PARTIAL_WAKE_LOCK,
      "Sonarium::Playback",
    )?.apply { setReferenceCounted(false) }
    registerNoisy()
    registerAudioDevices()

    session = MediaLibraryService.MediaLibrarySession.Builder(this, player, sessionCallback)
      // media3 1.8 requires unique session ids; a per-instance uuid keeps
      // restarts from colliding with a session that was not yet released.
      .setId(UUID.randomUUID().toString())
      .setSessionActivity(contentIntent())
      .build()
    setMediaNotificationProvider(notificationProvider)
    initCast()
    initialPending.autoLibrary?.let { applyAutoLibrary(it) }

    var initialRejected = initialPending.queue?.rejected == true
    initialPending.source?.let { (url, position) ->
      setNativeSource(url, position)
    }
    initialPending.queue?.let { applyNativeQueue(it) }
    if (initialPending.sourceRejected && initialPending.source == null && initialPending.queue == null) {
      initialRejected = true
      clearPendingPlaybackRequests()
      emit(
        "error",
        "code" to "unsupported_source",
        "message" to "Unsupported native playback URL",
      )
    }
    if (!initialRejected) {
      initialPending.seekMs?.let { seekNow(it) }
    }
    initialPending.volume?.let { applyNativeUserVolume(it) }
    initialPending.replayGain?.let { applyNativeReplayGain(it) }
    initialPending.limiter?.let { enabled -> limiterRequested = enabled }
    initialPending.dsp?.let { dsp ->
      applyNativeDsp(dsp.eqJson, dsp.bassDb, dsp.loudnessDb)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Let MediaSessionService handle media-button intents and session start
    // bookkeeping before our own action dispatch. Explicit branches below
    // return START_NOT_STICKY so a killed session is not resurrected empty.
    super.onStartCommand(intent, flags, startId)
    var appliedPending = false
    val queuedState = synchronized(stateLock) {
      val state = pending
      pending = null
      state
    }
    queuedState?.let { state ->
      apply(state)
      appliedPending = true
    }
    when (intent?.action) {
      ACTION_PLAY -> {
        if (!goForeground(buildNotification(nowPlayingFromPlayer(), session))) {
          return START_NOT_STICKY
        }
        playNow()
        if (current == null && nativePlayer?.mediaItemCount == 0 && actionListener == null) {
          shutdown()
        }
        return START_NOT_STICKY
      }
      ACTION_PAUSE -> {
        // If the service was started with startForegroundService(ACTION_*)
        // the platform still expects a startForeground() call before returning.
        if (!goForeground(buildNotification(nowPlayingFromPlayer(), session))) {
          return START_NOT_STICKY
        }
        pauseNow()
        if (current == null && nativePlayer?.mediaItemCount == 0 && actionListener == null) {
          shutdown()
        }
        return START_NOT_STICKY
      }
      ACTION_NEXT -> {
        if (!goForeground(buildNotification(nowPlayingFromPlayer(), session))) {
          return START_NOT_STICKY
        }
        dispatch("next")
        return START_NOT_STICKY
      }
      ACTION_PREVIOUS -> {
        if (!goForeground(buildNotification(nowPlayingFromPlayer(), session))) {
          return START_NOT_STICKY
        }
        dispatch("previous")
        return START_NOT_STICKY
      }
      ACTION_STOP -> {
        // Fulfil the foreground-service contract before stopping.
        if (!goForeground(buildNotification(nowPlayingFromPlayer(), session))) {
          return START_NOT_STICKY
        }
        pauseNow()
        shutdown()
        return START_NOT_STICKY
      }
      else -> {
        // Started via startForegroundService (metadata update) or a media
        // button press. Apply the first snapshot so the session is not left
        // empty, but never invent a playing state for a null-intent restart.
        val state = current
        // Fulfil the startForegroundService contract before any early return.
        // A queue-only start has no NowPlaying snapshot yet; without this the
        // platform kills the process after five seconds.
        if (!goForeground(buildNotification(state ?: defaultNowPlaying(), session))) {
          return START_NOT_STICKY
        }
        if (state == null) {
          if (nativeMode && (nativePlayer?.mediaItemCount ?: 0) > 0) {
            // A queue/source start can reach the service before its metadata
            // snapshot. Honour a pending play request instead of dropping it
            // and leaving ExoPlayer prepared but paused forever.
            val shouldPlay = synchronized(stateLock) {
              val play = pendingPlay
              pendingPlay = false
              play
            }
            mainHandler.removeCallbacks(detachForegroundRunnable)
            if (shouldPlay) {
              startPlaybackWithFocus()
            } else {
              mainHandler.postDelayed(detachForegroundRunnable, 60_000L)
            }
          } else {
            stopSelf()
          }
          return START_NOT_STICKY
        }
        if (!appliedPending) apply(state)
        val shouldPlay = synchronized(stateLock) {
          val play = pendingPlay || state.isPlaying
          pendingPlay = false
          play
        }
        if (shouldPlay) {
          if (nativeMode) startPlaybackWithFocus() else dispatch("play")
        }
        return START_NOT_STICKY
      }
    }
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level < android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) return
    // Drop non-essential in-memory artwork; it can be re-fetched. No other
    // cache maps exist in the service.
    mainHandler.post { dropDecodedArtwork() }
    SonariumWidgetProvider.clearArtworkCache()
    Log.i("SonariumMediaService", "onTrimMemory level=$level cleared non-essential caches")
  }

  override fun onDestroy() {
    destroyed = true
    artworkRequestId += 1
    confirmedNativePlaying = false
    liveSnapshot = null
    synchronized(stateLock) {
      if (instance === this) instance = null
    }
    wantsPlayback = false
    abandonAudioFocus()
    stopTicking()
    // Also removes the stall watchdog and any pending foreground detach, so
    // no runnable holds the destroyed service.
    mainHandler.removeCallbacksAndMessages(null)
    artworkExecutor.shutdownNow()
    releaseWakeLock()
    unregisterNoisy()
    unregisterAudioDevices()
    if (::usbAudioController.isInitialized) {
      usbAudioController.release()
      if (usbExclusiveStatus != null) usbExclusiveStatus = null
    }
    releaseNativeDsp()
    // release the session so media3's unique-id registry frees it; without
    // this the next onCreate throws "Session ID must be unique" and kills
    // the whole app. Release the session before the player it wraps.
    runCatching {
      SonariumCast.onConnectionChanged = null
      castPlayer?.removeListener(castListener)
      SonariumCast.release()
      castPlayer = null
    }
    if (::session.isInitialized) session.release()
    nativePlayer?.release()
    nativePlayer = null
    if (::player.isInitialized) player.release()
    super.onDestroy()
  }

  // ---- Android Auto / MediaLibraryService --------------------------------

  private fun applyAutoLibrary(library: AutoLibrary) {
    if (destroyed) return
    autoLibrary = if (mediaShieldEnabled()) AutoLibrary() else library
    notifyAutoLibraryChanged()
  }

  private fun notifyAutoLibraryChanged() {
    if (destroyed || !::session.isInitialized || mediaShieldEnabled()) return
    val playlists = SonariumAutoBrowse.activePlaylists(autoLibrary)
    notifyAutoChildrenChanged(SonariumAutoBrowse.ROOT_ID, autoRootCount())
    notifyAutoChildrenChanged(SonariumAutoBrowse.QUEUE_ID, queueItemsForBrowse().size)
    if (autoLibrary.favorites.isNotEmpty()) {
      notifyAutoChildrenChanged(SonariumAutoBrowse.FAVORITES_ID, autoLibrary.favorites.size)
    }
    if (playlists.isNotEmpty()) {
      notifyAutoChildrenChanged(SonariumAutoBrowse.PLAYLISTS_ID, playlists.size)
      for (playlist in playlists) {
        notifyAutoChildrenChanged(
          SonariumAutoBrowse.playlistFolderId(playlist.id),
          playlist.items.size,
        )
      }
    }
    if (autoLibrary.library.isNotEmpty()) {
      notifyAutoChildrenChanged(SonariumAutoBrowse.LIBRARY_ID, autoLibrary.library.size)
    }
  }

  private fun notifyAutoQueueChanged() {
    if (destroyed || !::session.isInitialized || mediaShieldEnabled()) return
    if (autoLibrary.queue.isNotEmpty()) return
    notifyAutoChildrenChanged(SonariumAutoBrowse.QUEUE_ID, queueItemsForBrowse().size)
  }

  private fun notifyAutoChildrenChanged(parentId: String, itemCount: Int) {
    runCatching { session.notifyChildrenChanged(parentId, itemCount, null) }
  }

  private fun autoRootCount(): Int {
    var count = 1 // queue
    if (autoLibrary.favorites.isNotEmpty()) count += 1
    if (SonariumAutoBrowse.activePlaylists(autoLibrary).isNotEmpty()) count += 1
    if (autoLibrary.library.isNotEmpty()) count += 1
    return count
  }

  private fun queueItemsForBrowse(): List<AutoBrowseItem> {
    if (autoLibrary.queue.isNotEmpty()) return autoLibrary.queue
    val exo = nativePlayer
    if (exo != null && exo.mediaItemCount > 0) {
      return (0 until exo.mediaItemCount).map { index ->
        val item = exo.getMediaItemAt(index)
        val md = item.mediaMetadata
        AutoBrowseItem(
          id = item.mediaId,
          title = md.title?.toString() ?: "",
          artist = md.artist?.toString() ?: "",
          album = md.albumTitle?.toString() ?: "",
          albumArtist = md.albumArtist?.toString() ?: "",
          artworkUrl = md.artworkUri?.toString() ?: "",
          url = item.localConfiguration?.uri?.toString(),
        )
      }
    }
    val state = current ?: return emptyList()
    return listOf(
      AutoBrowseItem(
        id = SonariumAutoBrowse.CURRENT_ID,
        title = state.title,
        artist = state.artist,
        album = state.album,
        albumArtist = state.albumArtist,
        artworkUrl = state.artworkUrl,
        url = nativeSourceUrl,
      ),
    )
  }

  private fun findAutoItem(id: String): AutoBrowseItem? =
    SonariumAutoBrowse.findItem(autoLibrary, queueItemsForBrowse(), id)

  private fun autoRootItem(): MediaItem = autoFolderItem(
    SonariumAutoBrowse.ROOT_ID,
    SonariumAutoBrowse.ROOT_TITLE,
  )

  private fun autoFolderItem(id: String, title: String): MediaItem =
    MediaItem.Builder()
      .setMediaId(id)
      .setMediaMetadata(
        MediaMetadata.Builder()
          .setTitle(title)
          .setIsBrowsable(true)
          .setIsPlayable(false)
          .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
          .build(),
      )
      .build()

  private fun autoRootChildren(): List<MediaItem> {
    val children = mutableListOf(
      autoFolderItem(SonariumAutoBrowse.QUEUE_ID, SonariumAutoBrowse.QUEUE_TITLE),
    )
    if (autoLibrary.favorites.isNotEmpty()) {
      children.add(
        autoFolderItem(SonariumAutoBrowse.FAVORITES_ID, SonariumAutoBrowse.FAVORITES_TITLE),
      )
    }
    if (SonariumAutoBrowse.activePlaylists(autoLibrary).isNotEmpty()) {
      children.add(
        autoFolderItem(SonariumAutoBrowse.PLAYLISTS_ID, SonariumAutoBrowse.PLAYLISTS_TITLE),
      )
    }
    if (autoLibrary.library.isNotEmpty()) {
      children.add(
        autoFolderItem(SonariumAutoBrowse.LIBRARY_ID, SonariumAutoBrowse.LIBRARY_TITLE),
      )
    }
    return children
  }

  private fun autoPlaylistFolderItem(playlist: AutoPlaylist): MediaItem = autoFolderItem(
    SonariumAutoBrowse.playlistFolderId(playlist.id),
    playlist.title.ifBlank { "Playlist" },
  )

  private fun autoMetadata(item: AutoBrowseItem, context: String? = null): MediaMetadata =
    MediaMetadata.Builder()
      .setTitle(item.title.ifBlank { "Unknown track" })
      .setArtist(item.artist)
      .setAlbumTitle(item.album)
      .setAlbumArtist(item.albumArtist)
      .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
      .setIsBrowsable(false)
      .setIsPlayable(true)
      .apply {
        safeArtworkUri(item.artworkUrl)?.let { setArtworkUri(it) }
        if (context != null) {
          val extras = Bundle()
          extras.putString(AUTO_CONTEXT_KEY, context)
          setExtras(extras)
        }
      }
      .build()

  private fun autoContextFrom(item: MediaItem): String? =
    item.mediaMetadata.extras?.getString(AUTO_CONTEXT_KEY)?.takeIf { it.isNotBlank() }

  private fun autoItemToMediaItem(item: AutoBrowseItem, context: String? = null): MediaItem {
    val builder =
      MediaItem.Builder()
        .setMediaId(SonariumAutoBrowse.itemMediaId(item.id))
        .setMediaMetadata(autoMetadata(item, context))
    item.url?.takeIf { it.isNotBlank() }?.let { builder.setUri(it) }
    return builder.build()
  }

  private fun handleAutoOrNativeMediaItems(
    mediaItems: List<MediaItem>,
    startIndex: Int,
    startPositionMs: Long,
  ) {
    if (destroyed || mediaItems.isEmpty()) return
    val index = startIndex.coerceIn(0, mediaItems.lastIndex)
    val selected = mediaItems[index]
    val autoId = SonariumAutoBrowse.itemIdFromMediaId(selected.mediaId)
    if (autoId != null) {
      playAutoItem(autoId, selected, startPositionMs)
      return
    }
    val resolved = mediaItems.filter { it.localConfiguration?.uri != null }
    if (resolved.isEmpty()) {
      emit(
        "error",
        "code" to "unsupported_source",
        "message" to "No playable source for selection",
      )
      return
    }
    val start = mediaItems.subList(0, index + 1)
      .count { it.localConfiguration?.uri != null }
      .coerceAtLeast(1) - 1
    startNativeMediaItems(resolved, start.coerceIn(0, resolved.lastIndex), startPositionMs)
  }

  private fun playAutoItem(
    autoId: String,
    selected: MediaItem,
    startPositionMs: Long,
  ) {
    val queue = queueItemsForBrowse()
    val item = SonariumAutoBrowse.findItem(autoLibrary, queue, autoId)
    if (item == null) {
      emit(
        "error",
        "code" to "not_found",
        "message" to "Track is no longer in the library",
      )
      return
    }
    if (item.id == SonariumAutoBrowse.CURRENT_ID) {
      playNow()
      return
    }
    val context = autoContextFrom(selected)
    if (actionListener != null) {
      // The WebView owns the JS queue and resolves the highest-quality stream.
      // It answers with a normal queue/source push; native mode follows.
      emit(
        "auto-play",
        "itemId" to item.id,
        "context" to (context ?: SonariumAutoBrowse.CONTEXT_ALL),
        "playlistId" to (SonariumAutoBrowse.playlistIdFromContext(context) ?: ""),
        "positionMs" to startPositionMs.coerceAtLeast(0),
      )
      return
    }
    val sourceItems = SonariumAutoBrowse.itemsForContext(autoLibrary, queue, context)
    val window = SonariumAutoBrowse.playableWindow(sourceItems, item.id)
    if (window == null) {
      emit(
        "error",
        "code" to "unsupported_source",
        "message" to "Track has no resolved stream",
      )
      return
    }
    val media = window.items.mapNotNull { entry ->
      val url = entry.url?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
      MediaItem.Builder()
        .setMediaId(entry.id)
        .setUri(url)
        .setMediaMetadata(autoMetadata(entry))
        .build()
    }
    startNativeMediaItems(media, window.startIndex, startPositionMs.coerceAtLeast(0))
  }

  private fun startNativeMediaItems(
    items: List<MediaItem>,
    startIndex: Int,
    startPositionMs: Long,
  ) {
    val exo = nativePlayer ?: return
    if (items.isEmpty()) return
    val index = startIndex.coerceIn(0, items.lastIndex)
    val start = items[index]
    nativeMode = true
    nativeSourceUrl = start.localConfiguration?.uri?.toString()
    nativeMediaId = start.mediaId
    widgetHasNext = index < items.lastIndex
    widgetHasPrevious = index > 0
    if (::usbAudioController.isInitialized) usbAudioController.updateSourceUrl(nativeSourceUrl)
    suppressPlayerErrorUntil = SystemClock.elapsedRealtime() + 1_500
    suppressStateUntil = SystemClock.elapsedRealtime() + 1_200
    exo.setMediaItems(items, index, startPositionMs.coerceAtLeast(0))
    // Apply the selected item's metadata right away: a headless car start has
    // no WebView push coming, and onMediaItemTransition(PLAYLIST_CHANGED) is
    // intentionally ignored so JS queue tail updates never wipe metadata.
    widgetHasPrevious = exo.hasPreviousMediaItem()
    widgetHasNext = exo.hasNextMediaItem()
    applyNativeItemMetadata(exo, start)
    exo.prepare()
    startPlaybackWithFocus()
    refreshSnapshot()
  }

  // ---- Playback source ---------------------------------------------------

  private fun stopPlaybackInternal() {
    if (destroyed) return
    nativeMode = false
    nativeSourceUrl = null
    nativeMediaId = null
    if (::usbAudioController.isInitialized) usbAudioController.updateSourceUrl(null)
    confirmedNativePlaying = false
    wantsPlayback = false
    userPaused = true
    pausedForFocus = false
    resumeOnFocusGain = false
    abandonAudioFocus()
    cancelStallWatchdog()
    stopTicking()
    nativePlayer?.pause()
    nativePlayer?.stop()
    nativePlayer?.clearMediaItems()
    current = null
    metadataState = null
    artwork = null
    artworkUrl = null
    liveSnapshot = null
    widgetHasNext = false
    widgetHasPrevious = false
    setSessionExtras("", "", 0L)
    releaseWakeLock()
    mainHandler.removeCallbacks(detachForegroundRunnable)
    player.stop()
    player.refresh()
    notifyAutoQueueChanged()
  }

  // ---- Metadata / notification mirror ------------------------------------

  private fun apply(state: NowPlaying) {
    if (destroyed) return
    val exo = nativePlayer
    // In native mode the WebView snapshot is metadata/lyrics only. Transport
    // state and position come from ExoPlayer so an optimistic JS "playing"
    // push can never overwrite a native pause or confirm a start that failed.
    val effective =
      if (nativeMode && exo != null) {
        state.copy(
          isPlaying = isTransportPlaying(exo),
          positionMs = exo.currentPosition.coerceAtLeast(0),
          durationMs = exo.duration.takeIf { it > 0 } ?: state.durationMs,
          albumArtist = state.albumArtist.ifBlank { current?.albumArtist ?: "" },
        )
      } else {
        state
      }
    val visible = displayState(effective)
    current = effective
    widgetHasNext = effective.hasNext
    widgetHasPrevious = effective.hasPrevious

    updateArtwork(visible.artworkUrl)

    metadataState = mediaMetadataFrom(visible)
    player.update(effective)
    setSessionExtras(
      visible.lyricsLrc,
      visible.lyricsPlain,
      visible.lyricsOffsetMs,
    )
    if (effective.isPlaying) acquireWakeLock() else releaseWakeLock()

    updateWidget(effective)
    if (effective.isPlaying) {
      mainHandler.removeCallbacks(detachForegroundRunnable)
      if (!goForeground(buildNotification(nowPlayingFromPlayer(), session))) {
        return
      }
    } else {
      notificationManager().notify(
        NOTIFICATION_ID,
        buildNotification(nowPlayingFromPlayer(), session),
      )
      mainHandler.removeCallbacks(detachForegroundRunnable)
      if (isForeground && !pausedForFocus && !wantsPlayback) {
        mainHandler.postDelayed(detachForegroundRunnable, 60_000L)
      }
    }
  }

  private fun updateArtwork(url: String) {
    val visibleUrl = if (mediaShieldEnabled()) "" else url
    if (visibleUrl == artworkUrl) return
    artworkUrl = visibleUrl
    artwork = null
    if (visibleUrl.isNotBlank()) loadArtwork(visibleUrl)
  }

  /** Native auto-advance updates session/notification metadata immediately
   *  instead of waiting for the WebView to notice track-changed and push. */
  private fun applyNativeItemMetadata(exo: ExoPlayer, mediaItem: MediaItem?) {
    val md = mediaItem?.mediaMetadata ?: return
    val artworkUri = md.artworkUri?.toString() ?: ""
    val base = current
    val title = md.title?.toString()?.takeIf { it.isNotBlank() } ?: "Unknown track"
    val artist = md.artist?.toString() ?: ""
    val album = md.albumTitle?.toString() ?: ""
    val playing = isTransportPlaying(exo)
    val position = exo.currentPosition.coerceAtLeast(0)
    val duration = exo.duration.takeIf { it > 0 } ?: mirrorDurationMs
    val headless = actionListener == null
    val hasPrevious = if (headless) exo.hasPreviousMediaItem() else widgetHasPrevious
    val hasNext = if (headless) exo.hasNextMediaItem() else widgetHasNext
    if (headless) {
      widgetHasPrevious = hasPrevious
      widgetHasNext = hasNext
    }
    val next = (base ?: NowPlaying(
      title = title,
      artist = artist,
      album = album,
      artworkUrl = artworkUri,
      isPlaying = playing,
      positionMs = position,
      durationMs = duration,
      hasPrevious = hasPrevious,
      hasNext = hasNext,
    )).copy(
      title = title,
      artist = artist,
      album = album,
      artworkUrl = artworkUri,
      isPlaying = playing,
      positionMs = position,
      durationMs = duration,
      hasPrevious = hasPrevious,
      hasNext = hasNext,
      lyricsLrc = "",
      lyricsPlain = "",
      lyricsOffsetMs = 0L,
      albumArtist = md.albumArtist?.toString() ?: "",
    )
    val visible = displayState(next)
    current = next
    widgetHasNext = hasNext
    widgetHasPrevious = hasPrevious
    updateArtwork(visible.artworkUrl)
    metadataState = mediaMetadataFrom(visible)
    setSessionExtras("", "", 0L)
    notifyAutoQueueChanged()
    updateWidget(next)
  }

  private fun dropDecodedArtwork() {
    if (destroyed) return
    artwork = null
    artworkUrl = null
  }

  private fun acquireWakeLock() {
    wakeLock?.let { if (!it.isHeld) it.acquire() }
  }

  private fun releaseWakeLock() {
    wakeLock?.let { if (it.isHeld) it.release() }
  }

  private fun applyLyrics(lrc: String, plain: String, offsetMs: Long) {
    if (destroyed) return
    current = current?.copy(
      lyricsLrc = lrc,
      lyricsPlain = plain,
      lyricsOffsetMs = offsetMs,
    )
    setSessionExtras(lrc, plain, offsetMs)
  }

  private fun setSessionExtras(lrc: String, plain: String, offsetMs: Long) {
    if (!::session.isInitialized) return
    val safeLrc = if (mediaShieldEnabled()) "" else lrc
    val safePlain = if (mediaShieldEnabled()) "" else plain
    val safeOffset = if (mediaShieldEnabled()) 0L else offsetMs
    val key = "$safeLrc\u0000$safePlain\u0000$safeOffset"
    if (key == sessionExtrasKey) return
    sessionExtrasKey = key
    // Always publish all three keys; PonyOuterLab NowPlaying reads them
    // directly, including empty strings and a zero offset.
    val extras = Bundle()
    extras.putString("lyrics.lrc", safeLrc)
    extras.putString("lyrics.plain", safePlain)
    extras.putLong("lyrics.offset_ms", safeOffset)
    try {
      session.setSessionExtras(extras)
    } catch (_: Exception) {
      // Session may be releasing; extras are best-effort.
    }
  }

  private fun applyAlbumArtist(albumArtist: String) {
    if (destroyed) return
    val base = current ?: return
    if (base.albumArtist == albumArtist) return
    val next = base.copy(albumArtist = albumArtist)
    current = next
    metadataState = mediaMetadataFrom(displayState(next))
    if (::player.isInitialized) player.refresh()
  }

  /**
   * The media notification/controller reads this URI on its own, so never
   * expose malformed, credential-bearing or non-HTTP URLs to the platform.
   * Local artwork is only allowed over loopback HTTP.
   */
  private fun safeArtworkUri(raw: String): android.net.Uri? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    return runCatching {
      val url = java.net.URL(trimmed)
      val protocol = url.protocol.lowercase()
      if (protocol != "https" && protocol != "http") return null
      if (!url.userInfo.isNullOrEmpty()) return null
      val host = url.host?.takeIf { it.isNotBlank() } ?: return null
      if (protocol == "http" && !isLoopbackHostname(host)) return null
      if (protocol == "https" && isLoopbackHostname(host)) {
        // Loopback is only served over cleartext by the local stream proxy;
        // a remote HTTPS URL must not point at a loopback hostname.
        return null
      }
      if (strictOfflineEnabled() && !isLoopbackHostname(host)) return null
      if (!isLoopbackHostname(host) && host.matchesIpLiteral() &&
        runCatching { isPrivateAddress(java.net.InetAddress.getByName(host)) }.getOrDefault(true)
      ) {
        return null
      }
      android.net.Uri.parse(trimmed)
    }.getOrNull()
  }

  private fun String.matchesIpLiteral(): Boolean =
    matches(Regex("""^\d{1,3}(\.\d{1,3}){3}$""")) || contains(':')

  private fun mediaMetadataFrom(state: NowPlaying): MediaMetadata =
    MediaMetadata.Builder()
      .setTitle(state.title)
      .setArtist(state.artist)
      .setAlbumTitle(state.album)
      .setAlbumArtist(state.albumArtist)
      .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
      .apply {
        if (state.durationMs > 0) setDurationMs(state.durationMs)
        safeArtworkUri(state.artworkUrl)?.let { setArtworkUri(it) }
      }
      .build()

  private fun nowPlayingFromPlayer(): NowPlaying {
    val current = current
    return NowPlaying(
      title = current?.title ?: "Sonarium",
      artist = current?.artist ?: "",
      album = current?.album ?: "",
      artworkUrl = current?.artworkUrl ?: "",
      isPlaying = mirrorPlaying,
      positionMs = player.positionNow(),
      durationMs = current?.durationMs ?: 0L,
      hasPrevious = widgetHasPrevious,
      hasNext = widgetHasNext,
    )
  }

  private fun defaultNowPlaying() =
    NowPlaying("Sonarium", "", "", "", false, 0, 0, false, false)

  // ---- JS event pump ------------------------------------------------------

  private fun emit(vararg args: Any) {
    // emit("ready") | emit("position", "positionMs" to x, "durationMs" to y) | emit("error", "code" to c, "message" to m)
    // Accept both pairs and alternating key/value arguments.
    val json = buildString {
      append('{')
      append("\"type\":")
      val type = args[0] as String
      append('"').append(type).append('"')
      var i = 1
      while (i < args.size) {
        val arg = args[i]
        val key: String
        val value: Any?
        when (arg) {
          is Pair<*, *> -> {
            key = arg.first as String
            value = arg.second
          }
          is String -> {
            key = arg
            value = args.getOrNull(i + 1)
            i += 1
          }
          else -> break
        }
        append(',')
        append('"').append(key).append("\":")
        append(jsonValue(value ?: ""))
        i += 1
      }
      append('}')
    }
    eventListener?.invoke(json)
  }

  private val urlLiteralPattern = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

  private fun redactUrlLiterals(value: String): String =
    urlLiteralPattern.replace(value) { match ->
      runCatching {
        val uri = java.net.URI(match.value)
        if (uri.host.isNullOrBlank()) "<url>" else "${uri.scheme}://${uri.host}"
      }.getOrDefault("<url>")
    }

  private fun jsonString(value: String): String = buildString {
    append('"')
    for (ch in value) {
      when (ch) {
        '\\' -> append("\\\\")
        '"' -> append("\\\"")
        '\n' -> append("\\n")
        '\r' -> append("\\r")
        '\t' -> append("\\t")
        '\b' -> append("\\b")
        '\u000C' -> append("\\f")
        else -> when {
          ch < ' ' || ch == '\u2028' || ch == '\u2029' ->
            append(String.format(java.util.Locale.ROOT, "\\u%04x", ch.code))
          else -> append(ch)
        }
      }
    }
    append('"')
  }

  private fun jsonValue(v: Any): String = when (v) {
    is Long, is Int -> v.toString()
    is Double -> if (v.isFinite()) v.toString() else "null"
    is Float -> if (v.isFinite()) v.toString() else "null"
    is Boolean -> v.toString()
    else -> jsonString(redactUrlLiterals(v.toString()))
  }

  private fun currentOutputRouteType(): Int? =
    routedDeviceSnapshot()?.type ?: activeAttributeRouteType()

  private fun isSystemEffectRouteAllowed(): Boolean {
    val am = audioManager
    return NativeAudioEffectPolicy.allowsSystemEffects(
      routeType = currentOutputRouteType(),
      bluetoothActive = am?.isBluetoothA2dpOn == true || am?.isBluetoothScoOn == true,
    )
  }

  private fun parseDspBands(eqJson: String): FloatArray =
    runCatching {
      val array = JSONArray(eqJson)
      FloatArray(array.length()) { index -> array.optDouble(index, 0.0).toFloat() }
    }.getOrElse { FloatArray(0) }

  private fun applyEqBands(eq: Equalizer, bands: FloatArray) {
    val nativeBands = eq.numberOfBands.toInt()
    for (band in 0 until nativeBands) {
      val centerHz = eq.getCenterFreq(band.toShort()) / 1000.0
      val index = when {
        centerHz < 150 -> 0
        centerHz < 600 -> 1
        centerHz < 2000 -> 2
        centerHz < 8000 -> 3
        else -> 4
      }
      val db = bands.getOrElse(index) { 0f }
      eq.setBandLevel(band.toShort(), NativeAudioEffectPolicy.clampBandLevelDb(db))
    }
  }

  private fun releaseEq() {
    runCatching { nativeEq?.enabled = false }
    runCatching { nativeEq?.release() }
    nativeEq = null
    nativeEqApplied = null
  }

  private fun releaseBass() {
    runCatching { nativeBass?.enabled = false }
    runCatching { nativeBass?.release() }
    nativeBass = null
    nativeBassApplied = Int.MIN_VALUE
  }

  private fun releaseLoudness() {
    runCatching { nativeLoudness?.enabled = false }
    runCatching { nativeLoudness?.release() }
    nativeLoudness = null
    nativeLoudnessApplied = Int.MIN_VALUE
  }

  private fun applyNativeDsp(
    eqJson: String,
    bassDb: Float,
    loudnessDb: Float,
    sessionId: Int? = null,
  ) {
    val dspChanged = dspBandsJson != eqJson || dspBassDb != bassDb || dspLoudnessDb != loudnessDb
    dspBandsJson = eqJson
    dspBassDb = bassDb
    dspLoudnessDb = loudnessDb
    val bitPerfect = ::usbAudioController.isInitialized &&
      usbAudioController.isBitPerfectPathActive()
    // Exclusive USB output bypasses Sonarium's DSP so the stream stays
    // unprocessed until Android's bit-perfect mixer (when active).
    if (bitPerfect) {
      releaseNativeDsp()
      return
    }
    val exo = nativePlayer ?: return
    if (!nativeMode) return
    val session = sessionId ?: exo.audioSessionId
    if (session <= 0) return
    if (nativeEffectsSessionId != session) {
      // Bluetooth/USB route changes open a new audio session. Drop effects on
      // the old session once instead of leaving them bound to a dead track.
      releaseNativeDsp()
      nativeEffectsSessionId = session
    }
    val routeAllowed = isSystemEffectRouteAllowed()
    if (!routeAllowed) {
      releaseEq()
      releaseBass()
      releaseLoudness()
      return
    }
    val bands = parseDspBands(eqJson)
    val wantEq = NativeAudioEffectPolicy.shouldApplyEq(bands, false, true)
    val wantBass = NativeAudioEffectPolicy.shouldApplyBass(bassDb, false, true)
    val wantLoudness = NativeAudioEffectPolicy.shouldApplyLoudness(loudnessDb, false, true)
    if (!dspChanged && !wantEq && !wantBass && !wantLoudness &&
      nativeEq == null && nativeBass == null && nativeLoudness == null
    ) {
      return
    }
    try {
      if (wantEq) {
        val key = bands.joinToString(",") { value ->
          NativeAudioEffectPolicy.clampBandLevelDb(value).toString()
        }
        val eq = nativeEq
        if (eq == null) {
          val created = Equalizer(0, session)
          applyEqBands(created, bands)
          created.enabled = true
          nativeEq = created
          nativeEqApplied = key
        } else if (nativeEqApplied != key) {
          applyEqBands(eq, bands)
          nativeEqApplied = key
        }
      } else if (nativeEq != null) {
        releaseEq()
      }

      if (wantBass) {
        val strength = NativeAudioEffectPolicy.clampBassStrength(bassDb)
        val bass = nativeBass
        if (bass == null) {
          val created = BassBoost(0, session)
          created.setStrength(strength)
          created.enabled = true
          nativeBass = created
          nativeBassApplied = strength.toInt()
        } else if (nativeBassApplied != strength.toInt()) {
          bass.setStrength(strength)
          nativeBassApplied = strength.toInt()
        }
      } else if (nativeBass != null) {
        releaseBass()
      }

      if (wantLoudness) {
        val gain = NativeAudioEffectPolicy.clampLoudnessGain(loudnessDb)
        val loudness = nativeLoudness
        if (loudness == null) {
          val created = LoudnessEnhancer(session)
          created.setTargetGain(gain)
          created.enabled = true
          nativeLoudness = created
          nativeLoudnessApplied = gain
        } else if (nativeLoudnessApplied != gain) {
          loudness.setTargetGain(gain)
          nativeLoudnessApplied = gain
        }
      } else if (nativeLoudness != null) {
        releaseLoudness()
      }
    } catch (_: Exception) {
      // effects are best effort; never break playback
      releaseEq()
      releaseBass()
      releaseLoudness()
    }
  }

  private fun releaseNativeDsp() {
    releaseEq()
    releaseBass()
    releaseLoudness()
    releaseNativeLimiter()
    nativeEffectsSessionId = 0
  }

  private fun applyNativeUserVolume(volume: Float) {
    val next = if (volume.isFinite()) volume.coerceIn(0f, 1f) else 1f
    if (next == userVolume) return
    userVolume = next
    applyNativeVolume()
  }

  private fun applyNativeSpeed(speed: Float, preservePitch: Boolean) {
    val exo = nativePlayer ?: return
    nativeSpeed = if (speed.isFinite()) speed.coerceIn(0.25f, 3f) else 1f
    nativePreservePitch = preservePitch
    val bypass = ::usbAudioController.isInitialized &&
      usbAudioController.isBitPerfectPathActive()
    val effectiveSpeed = if (bypass) 1f else nativeSpeed
    val pitch = if (preservePitch) 1f else effectiveSpeed
    if (effectiveSpeed == lastAppliedSpeed && pitch == lastAppliedPitch) return
    lastAppliedSpeed = effectiveSpeed
    lastAppliedPitch = pitch
    runCatching {
      exo.playbackParameters =
        androidx.media3.common.PlaybackParameters(effectiveSpeed, pitch)
    }
  }

  private fun applyNativePreamp(preampDb: Float) {
    dspPreampDb = preampDb
    val nextLinear = if (preampDb.isFinite()) {
      Math.pow(10.0, (preampDb.coerceIn(-12f, 12f) / 20f).toDouble()).toFloat()
    } else {
      1f
    }
    if (nextLinear == preampLinear) return
    preampLinear = nextLinear
    applyNativeVolume()
  }

  private fun publishUsbStatus() {
    if (::usbAudioController.isInitialized) {
      usbExclusiveStatus = usbAudioController.statusSnapshot()
    }
  }

  private fun applyUsbExclusiveConfig(enabled: Boolean, preferredDeviceId: Int) {
    if (destroyed) return
    if (!::usbAudioController.isInitialized) return
    val changed = enabled != appliedUsbExclusive ||
      preferredDeviceId != appliedUsbPreferredDeviceId
    appliedUsbExclusive = enabled
    appliedUsbPreferredDeviceId = preferredDeviceId
    if (!changed) {
      publishUsbStatus()
      return
    }
    usbAudioController.updateRequest(enabled, preferredDeviceId)
    val exo = nativePlayer
    if (exo != null && exo.audioSessionId > 0) {
      // Media3 only reads mixer attributes when it builds an AudioTrack.
      // Resetting the session releases the sink's track so the next buffer
      // rebuilds it with the new pin/mixer policy (or the default path).
      runCatching { exo.setAudioSessionId(0) }
    }
    refreshUsbAudioPath()
  }

  private fun refreshUsbAudioPath() {
    if (!::usbAudioController.isInitialized) return
    publishUsbStatus()
    val bypass = usbAudioController.isBitPerfectPathActive()
    if (bypass == usbBypassApplied) return
    usbBypassApplied = bypass
    applyNativeDsp(dspBandsJson, dspBassDb, dspLoudnessDb)
    applyNativeLimiter(limiterRequested)
    applyNativeSpeed(nativeSpeed, nativePreservePitch)
    applyNativeVolume()
  }

  private fun applyNativeReplayGain(gainLinear: Float) {
    val next = if (gainLinear.isFinite()) {
      gainLinear.coerceIn(0f, MAX_NATIVE_GAIN)
    } else {
      1f
    }
    if (next == replayGainLinear) return
    replayGainLinear = next
    applyNativeVolume()
  }

  /** ExoPlayer volume is 0..1, so the gain sits on top of the user volume. */
  private fun applyNativeVolume() {
    val bypass = ::usbAudioController.isInitialized &&
      usbAudioController.isBitPerfectPathActive()
    // ReplayGain/preamp are DSP too; exclusive USB keeps them at unity.
    val gain = if (bypass) 1f else replayGainLinear * preampLinear
    val effective = (userVolume * gain).coerceIn(0f, 1f)
    if (effective == lastAppliedPlayerVolume) return
    lastAppliedPlayerVolume = effective
    nativePlayer?.volume = effective
    if (::usbAudioController.isInitialized) {
      usbAudioController.setVolumeScale(effective)
    }
    publishUsbStatus()
  }

  private fun applyNativeLimiter(enabled: Boolean, sessionId: Int? = null) {
    limiterRequested = enabled
    val bitPerfect = ::usbAudioController.isInitialized &&
      usbAudioController.isBitPerfectPathActive()
    val routeAllowed = isSystemEffectRouteAllowed()
    if (!NativeAudioEffectPolicy.shouldAttachLimiter(enabled, bitPerfect, routeAllowed)) {
      if (nativeLimiter != null) releaseNativeLimiter()
      return
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
    val exo = nativePlayer ?: return
    if (!nativeMode) return
    val audioSession = sessionId ?: exo.audioSessionId
    if (audioSession <= 0) return
    if (nativeLimiterSessionId != audioSession) {
      releaseNativeLimiter()
      nativeLimiterSessionId = audioSession
    }
    if (nativeLimiter == null) {
      try {
        val created = createNativeLimiter(audioSession) ?: return
        created.enabled = true
        nativeLimiter = created
        nativeLimiterApplied = true
      } catch (_: Exception) {
        // A device may reject the effect even on API 28+; playback stays intact.
        releaseNativeLimiter()
      }
    } else if (!nativeLimiterApplied) {
      runCatching { nativeLimiter?.enabled = true }
      nativeLimiterApplied = true
    }
  }

  /**
   * Brickwall-ish tail limiter matching the Web Audio graph: -1 dBFS
   * threshold, hard ratio, 3 ms attack, 250 ms release. The effect owns its
   * own audio session; creation failures are silent.
   */
  @RequiresApi(Build.VERSION_CODES.P)
  private fun createNativeLimiter(audioSession: Int): AudioEffect? =
    try {
      val limiter = DynamicsProcessing.Limiter(
        true, // inUse
        true, // enabled
        0, // linkGroup
        3f, // attackTime (ms)
        250f, // releaseTime (ms)
        20f, // ratio
        -1f, // threshold (dBFS)
        0f, // postGain (dB)
      )
      val config = DynamicsProcessing.Config.Builder(
        DynamicsProcessing.VARIANT_FAVOR_TIME_RESOLUTION,
        2, // channelCount
        false, 0, // preEq
        false, 0, // multiband compressor
        false, 0, // postEq
        true, // limiter
      )
        .setLimiterAllChannelsTo(limiter)
        .build()
      DynamicsProcessing(0, audioSession, config)
    } catch (_: Exception) {
      null
    }

  private fun releaseNativeLimiter() {
    runCatching { nativeLimiter?.enabled = false }
    runCatching { nativeLimiter?.release() }
    nativeLimiter = null
    nativeLimiterSessionId = 0
    nativeLimiterApplied = false
  }

  private val castListener = object : Player.Listener {
    override fun onIsPlayingChanged(isPlaying: Boolean) {
      if (destroyed || !castMode) return
      syncMirrorFromCast()
      if (isPlaying) startTicking() else stopTicking()
    }

    override fun onPlaybackStateChanged(playbackState: Int) {
      if (destroyed || !castMode) return
      if (playbackState == Player.STATE_ENDED) {
        emit("ended")
      }
      if (playbackState == Player.STATE_READY) {
        emit("ready")
      }
      syncMirrorFromCast()
    }

    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
      if (destroyed || !castMode) return
      if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) return
      nativeMediaId = mediaItem?.mediaId
      nativeSourceUrl = mediaItem?.localConfiguration?.uri?.toString()
      emit(
        "track-changed",
        "index" to (castPlayer?.currentMediaItemIndex ?: 0),
        "mediaId" to (mediaItem?.mediaId ?: ""),
        "positionMs" to (castPlayer?.currentPosition?.coerceAtLeast(0) ?: 0L),
      )
      syncMirrorFromCast()
    }

    override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
      if (destroyed || !castMode) return
      emit(
        "error",
        "code" to error.errorCodeName,
        "message" to (error.message?.takeIf { it.isNotBlank() } ?: error.errorCodeName),
      )
      syncMirrorFromCast()
    }
  }

  private fun initCast() {
    try {
      SonariumCast.init(this)
      SonariumCast.onConnectionChanged = { connected ->
        mainHandler.post { onCastConnectionChanged(connected) }
      }
      // If a session is already connected (activity recreated), pick it up.
      if (SonariumCast.isConnected()) {
        mainHandler.post { onCastConnectionChanged(true) }
      }
    } catch (_: Throwable) {
      // Cast unavailable (missing Play services / FOSS flavor). Ignore.
    }
  }

  private fun isCastLoadableUrl(url: String?): Boolean {
    if (url.isNullOrBlank()) return false
    val parsed = Uri.parse(url)
    val scheme = parsed.scheme?.lowercase() ?: return false
    if (scheme != "http" && scheme != "https") return false
    val host = parsed.host?.lowercase() ?: return false
    if (host == "localhost" || host == "127.0.0.1" || host == "0.0.0.0" || host == "::1" || host == "[::1]") return false
    return true
  }

  private fun unwrapLoopbackProxyUrl(url: String): String {
    return try {
      val parsed = Uri.parse(url)
      val host = parsed.host?.lowercase() ?: return url
      val isLoopback = host == "localhost" || host == "127.0.0.1" || host == "0.0.0.0" || host == "::1" || host == "[::1]"
      if (!isLoopback) return url
      val path = parsed.path ?: return url
      if (!path.startsWith("/stream/")) return url
      val encoded = path.removePrefix("/stream/")
      if (encoded.isBlank()) return url
      val padded = encoded.replace('-', '+').replace('_', '/').let {
        val rem = it.length % 4
        if (rem == 0) it else it + "=".repeat(4 - rem)
      }
      val decoded = String(android.util.Base64.decode(padded, android.util.Base64.DEFAULT), Charsets.UTF_8)
      if (isCastLoadableUrl(decoded)) decoded else url
    } catch (_: Throwable) {
      url
    }
  }

  private fun castUrlFor(url: String): String? {
    if (isCastLoadableUrl(url)) return url
    val unwrapped = unwrapLoopbackProxyUrl(url)
    return if (isCastLoadableUrl(unwrapped)) unwrapped else null
  }

  private fun onCastConnectionChanged(connected: Boolean) {
    if (destroyed) return
    if (connected) {
      val player = try { SonariumCast.getOrCreatePlayer(this) } catch (_: Throwable) { null } ?: return
      if (castPlayer !== player) {
        castPlayer?.removeListener(castListener)
        castPlayer = player
        castPlayer?.addListener(castListener)
      }
      val wasPlaying = nativePlayer?.isPlaying == true || (nativeMode && wantsPlayback)
      val position = nativePlayer?.currentPosition?.coerceAtLeast(0) ?: mirrorPositionMs
      // Pause local playback before handing off.
      try { nativePlayer?.pause() } catch (_: Throwable) {}
      castMode = true
      loadCurrentIntoCast(wasPlaying, position)
      emit("cast", "state" to "connected")
    } else {
      if (!castMode) return
      val castPos = castPlayer?.currentPosition?.coerceAtLeast(0) ?: mirrorPositionMs
      val wasPlaying = castPlayer?.isPlaying == true
      try { castPlayer?.pause() } catch (_: Throwable) {}
      castMode = false
      emit("cast", "state" to "disconnected")
      // Return control to local player. Only resume if local has the same source.
      val exo = nativePlayer
      if (exo != null && nativeMode && nativeSourceUrl != null) {
        try { exo.seekTo(castPos) } catch (_: Throwable) {}
        if (wasPlaying) {
          startPlaybackWithFocus()
        } else {
          syncMirrorFromNative()
        }
      } else {
        syncMirrorFromNative()
      }
    }
  }

  private fun buildCastMediaItem(entry: NativeQueueEntry): MediaItem? {
    val castUrl = castUrlFor(entry.url) ?: return null
    val metadata = MediaMetadata.Builder()
      .setTitle(entry.title)
      .setArtist(entry.artist)
      .setAlbumTitle(entry.album)
      .setAlbumArtist(entry.albumArtist)
      .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
      .apply { safeArtworkUri(entry.artworkUrl)?.let { setArtworkUri(it) } }
      .build()
    return MediaItem.Builder()
      .setMediaId(entry.mediaId)
      .setUri(castUrl)
      .setMediaMetadata(metadata)
      .build()
  }

  private fun loadCurrentIntoCast(autoPlay: Boolean, positionMs: Long) {
    val c = castPlayer ?: return
    // Prefer the known native queue; fall back to the current source.
    val queueSource = lastNativeQueue ?: pendingQueue
    val queue = queueSource?.entries
    val index = queueSource?.startIndex?.coerceIn(0, (queue?.lastIndex ?: 0)) ?: 0
    if (!queue.isNullOrEmpty()) {
      val mediaItems = queue.mapNotNull { buildCastMediaItem(it) }
      if (mediaItems.isNotEmpty()) {
        val startIndex = mediaItems.indexOfFirst { it.mediaId == queue.getOrNull(index)?.mediaId }.let {
          if (it >= 0) it else 0
        }
        try {
          c.setMediaItems(mediaItems, startIndex, positionMs.coerceAtLeast(0))
          c.prepare()
          c.playWhenReady = autoPlay
          syncMirrorFromCast()
          return
        } catch (_: Throwable) {
          // fall through
        }
      }
    }
    val url = nativeSourceUrl
    val castUrl = if (url != null) castUrlFor(url) else null
    if (castUrl != null) {
      try {
        val meta = current?.let { state ->
          MediaMetadata.Builder()
            .setTitle(state.title)
            .setArtist(state.artist)
            .setAlbumTitle(state.album)
            .setAlbumArtist(state.albumArtist)
            .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
            .apply { safeArtworkUri(state.artworkUrl)?.let { setArtworkUri(it) } }
            .build()
        } ?: MediaMetadata.EMPTY
        val item = MediaItem.Builder()
          .setMediaId(nativeMediaId ?: url ?: "cast-current")
          .setUri(castUrl)
          .setMediaMetadata(meta)
          .build()
        c.setMediaItem(item, positionMs.coerceAtLeast(0))
        c.prepare()
        c.playWhenReady = autoPlay
        syncMirrorFromCast()
        return
      } catch (_: Throwable) {
        // fall through
      }
    }
    emit(
      "error",
      "code" to "cast_unsupported_source",
      "message" to "Current stream is not castable (only direct http/https streams are supported).",
    )
  }

  private fun syncMirrorFromCast() {
    if (destroyed) return
    val c = castPlayer ?: return
    val playing = c.isPlaying
    confirmedNativePlaying = castMode && playing
    val position = c.currentPosition.coerceAtLeast(0)
    val duration = c.duration.takeIf { it > 0 } ?: mirrorDurationMs
    if (castMode && actionListener == null) {
      widgetHasNext = c.hasNextMediaItem()
      widgetHasPrevious = c.hasPreviousMediaItem()
    }
    mirrorPlaying = playing
    mirrorPositionMs = position
    mirrorDurationMs = duration
    mirrorPositionSetAt = SystemClock.elapsedRealtime()
    if (castMode) {
      val base = current
      if (base != null) {
        current = base.copy(isPlaying = playing, positionMs = position, durationMs = duration)
        if (playing) {
          acquireWakeLock()
          mainHandler.removeCallbacks(detachForegroundRunnable)
        } else {
          releaseWakeLock()
          if (isForeground && !pausedForFocus && !wantsPlayback) {
            mainHandler.removeCallbacks(detachForegroundRunnable)
            mainHandler.postDelayed(detachForegroundRunnable, 60_000L)
          }
        }
        current?.let { updateWidget(it) }
      }
    }
    player.updateFromNative(
      isPlaying = playing,
      positionMs = position,
      durationMs = duration,
    )
    if (SystemClock.elapsedRealtime() >= suppressStateUntil) {
      emit("state", "playing" to playing, "reason" to "cast")
    }
  }

  private fun rejectNativeSource() {
    if (destroyed) return
    Log.w("SonariumMediaService", "Rejected unsupported native playback URL")
    clearPendingPlaybackRequests()
    clearNativeQueue()
    emit(
      "error",
      "code" to "unsupported_source",
      "message" to "Unsupported native playback URL",
    )
  }

  private fun setNativeSource(url: String, startPositionMs: Long) {
    if (destroyed) return
    if (castMode) {
      val c = castPlayer ?: return
      nativeMode = true
      nativeSourceUrl = url
      nativeMediaId = null
      val castUrl = castUrlFor(url)
      if (castUrl == null) {
        emit(
          "error",
          "code" to "cast_unsupported_source",
          "message" to "Current stream is not castable (only direct http/https streams are supported).",
        )
        return
      }
      try {
        c.setMediaItem(MediaItem.fromUri(castUrl), startPositionMs.coerceAtLeast(0))
        c.prepare()
        c.playWhenReady = true
      } catch (_: Throwable) {}
      refreshSnapshot()
      notifyAutoQueueChanged()
      return
    }
    val exo = nativePlayer ?: return
    nativeMode = true
    if (::usbAudioController.isInitialized) usbAudioController.updateSourceUrl(url)
    if (nativeSourceUrl != url) {
      nativeSourceUrl = url
      nativeMediaId = null
      suppressPlayerErrorUntil = SystemClock.elapsedRealtime() + 1_500
      suppressStateUntil = SystemClock.elapsedRealtime() + 1_200
      exo.setMediaItem(MediaItem.fromUri(url))
      exo.prepare()
    }
    exo.seekTo(startPositionMs.coerceAtLeast(0))
    refreshSnapshot()
    notifyAutoQueueChanged()
  }

  /**
   * Applies a queue window from the webview. The current item is at
   * [startIndex] and everything after it is already-resolved lookahead.
   *
   * When the current track is already loaded we only touch the tail, so a
   * lookahead that grows while the track plays never restarts it. A different
   * current track replaces the playlist and keeps playWhenReady, which is what
   * the JS queue expects after next/previous.
   */
  private fun applyNativeQueue(parsed: ParsedNativeQueue) {
    if (destroyed) return
    lastNativeQueue = parsed
    if (castMode) {
      val c = castPlayer ?: return
      if (parsed.rejected) {
        emit("error", "code" to "unsupported_source", "message" to "Unsupported native playback URL")
        return
      }
      val items = parsed.entries
      if (items.isEmpty()) return
      nativeMode = true
      val index = parsed.startIndex.coerceIn(0, items.lastIndex)
      val mediaItems = items.mapNotNull { buildCastMediaItem(it) }
      if (mediaItems.isEmpty()) {
        emit("error", "code" to "cast_unsupported_source", "message" to "Current stream is not castable (only direct http/https streams are supported).")
        return
      }
      val startIndex = mediaItems.indexOfFirst { it.mediaId == items[index].mediaId }.let { if (it >= 0) it else 0 }
      val current = c.currentMediaItem
      nativeSourceUrl = items[index].url
      nativeMediaId = items[index].mediaId
      try {
        if (current == null || current.mediaId != items[index].mediaId) {
          c.setMediaItems(mediaItems, startIndex, 0L)
          c.prepare()
          c.playWhenReady = true
        } else {
          // Keep position; only refresh queue if size changed.
          val pos = c.currentPosition.coerceAtLeast(0)
          if (c.mediaItemCount != mediaItems.size) {
            c.setMediaItems(mediaItems, startIndex, pos)
            c.prepare()
            c.playWhenReady = true
          }
        }
      } catch (_: Throwable) {}
      refreshSnapshot()
      notifyAutoQueueChanged()
      return
    }
    val exo = nativePlayer ?: return
    if (parsed.rejected) {
      Log.w("SonariumMediaService", "Rejected unsupported native playback URL")
      clearPendingPlaybackRequests()
      clearNativeQueue()
      emit(
        "error",
        "code" to "unsupported_source",
        "message" to "Unsupported native playback URL",
      )
      return
    }
    val items = parsed.entries
    if (items.isEmpty()) {
      clearNativeQueue()
      return
    }

    nativeMode = true
    val index = parsed.startIndex.coerceIn(0, items.lastIndex)
    val mediaItems = items.map { it.toMediaItem() }
    val start = mediaItems[index]
    if (::usbAudioController.isInitialized) usbAudioController.updateSourceUrl(items[index].url)
    val current = exo.currentMediaItem

    if (current == null || current.mediaId != start.mediaId) {
      nativeSourceUrl = items[index].url
      nativeMediaId = items[index].mediaId
      suppressPlayerErrorUntil = SystemClock.elapsedRealtime() + 1_500
      suppressStateUntil = SystemClock.elapsedRealtime() + 1_200
      exo.setMediaItems(mediaItems, index, 0L)
      exo.prepare()
      refreshSnapshot()
      notifyAutoQueueChanged()
      return
    }

    nativeSourceUrl = items[index].url
    nativeMediaId = items[index].mediaId
    val currentIndex = exo.currentMediaItemIndex
    val currentUri = current.localConfiguration?.uri?.toString()
    val nextUri = start.localConfiguration?.uri?.toString()
    val position = exo.currentPosition.coerceAtLeast(0)

    if (currentUri != nextUri) {
      // Same queue item, re-resolved url. Keep the playback position.
      suppressPlayerErrorUntil = SystemClock.elapsedRealtime() + 1_500
      suppressStateUntil = SystemClock.elapsedRealtime() + 1_200
      exo.replaceMediaItem(currentIndex, start)
      exo.seekTo(currentIndex, position)
    }
    reconcileQueueTail(exo, currentIndex, mediaItems.drop(index + 1))
    refreshSnapshot()
    notifyAutoQueueChanged()
  }

  private fun reconcileQueueTail(
    exo: ExoPlayer,
    currentIndex: Int,
    desiredTail: List<MediaItem>,
  ) {
    if (currentIndex < 0) return
    val existingCount = exo.mediaItemCount - currentIndex - 1
    val existingTail = (0 until existingCount).map {
      exo.getMediaItemAt(currentIndex + 1 + it)
    }

    if (sameQueueTail(desiredTail, existingTail)) return

    val shared = minOf(desiredTail.size, existingTail.size)
    val prefixMatches = (0 until shared).all {
      sameQueueItem(desiredTail[it], existingTail[it])
    }

    if (prefixMatches) {
      if (desiredTail.size > existingTail.size) {
        exo.addMediaItems(desiredTail.drop(existingTail.size))
      } else if (desiredTail.size < existingTail.size) {
        // The JS window is authoritative: shuffle/repeat-one or queue edits
        // can shrink the tail. Leaving the old items would let ExoPlayer
        // auto-advance to a track the JS queue no longer has next.
        exo.removeMediaItems(
          currentIndex + 1 + desiredTail.size,
          exo.mediaItemCount,
        )
      }
      return
    }

    if (existingCount == 0) {
      if (desiredTail.isNotEmpty()) exo.addMediaItems(desiredTail)
      return
    }

    exo.replaceMediaItems(
      currentIndex + 1,
      exo.mediaItemCount,
      desiredTail,
    )
  }

  private fun sameQueueTail(
    desired: List<MediaItem>,
    existing: List<MediaItem>,
  ): Boolean =
    desired.size == existing.size &&
      desired.indices.all { sameQueueItem(desired[it], existing[it]) }

  private fun sameQueueItem(left: MediaItem, right: MediaItem): Boolean =
    left.mediaId == right.mediaId &&
      left.localConfiguration?.uri == right.localConfiguration?.uri

  private fun NativeQueueEntry.toMediaItem(): MediaItem {
    val metadata = MediaMetadata.Builder()
      .setTitle(title)
      .setArtist(artist)
      .setAlbumTitle(album)
      .setAlbumArtist(albumArtist)
      .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
      .apply {
        safeArtworkUri(artworkUrl)?.let { setArtworkUri(it) }
      }
      .build()
    return MediaItem.Builder()
      .setMediaId(mediaId)
      .setUri(url)
      .setMediaMetadata(metadata)
      .build()
  }

  private fun clearNativeQueue() {
    if (destroyed) return
    nativeMode = false
    confirmedNativePlaying = false
    nativeSourceUrl = null
    nativeMediaId = null
    lastNativeQueue = null
    if (castMode) {
      try { castPlayer?.clearMediaItems() } catch (_: Throwable) {}
      try { castPlayer?.stop() } catch (_: Throwable) {}
    }
    if (::usbAudioController.isInitialized) usbAudioController.updateSourceUrl(null)
    wantsPlayback = false
    userPaused = true
    pausedForFocus = false
    resumeOnFocusGain = false
    abandonAudioFocus()
    cancelStallWatchdog()
    nativePlayer?.pause()
    nativePlayer?.clearMediaItems()
    stopTicking()
    // Do not leave a stale item and extrapolating PLAYING state behind after
    // the source is cleared; the next real source/track update repopulates
    // this through updateFromNative.
    mirrorPlaying = false
    mirrorPositionMs = 0
    mirrorDurationMs = 0
    mirrorPositionSetAt = SystemClock.elapsedRealtime()
    current = null
    metadataState = null
    artwork = null
    artworkUrl = null
    liveSnapshot = null
    widgetHasNext = false
    widgetHasPrevious = false
    setSessionExtras("", "", 0L)
    releaseWakeLock()
    removeForegroundNotification()
    refreshSnapshot()
    player.refresh()
    notifyAutoQueueChanged()
    stopSelf()
  }

  private fun playNow() {
    if (destroyed) return
    if (castMode) {
      try { castPlayer?.play() } catch (_: Throwable) {}
      mirrorPlaying = true
      syncMirrorFromCast()
      return
    }
    val exo = nativePlayer
    if (nativeMode && exo != null) {
      startPlaybackWithFocus()
    } else {
      dispatch("play")
    }
  }

  private fun pauseNow() {
    if (destroyed) return
    if (castMode) {
      try { castPlayer?.pause() } catch (_: Throwable) {}
      syncMirrorFromCast()
      return
    }
    val exo = nativePlayer
    if (nativeMode && exo != null) {
      pausePlaybackByUser()
    } else {
      dispatch("pause")
    }
  }

  private fun isNativePlaybackWanted(): Boolean {
    val exo = nativePlayer ?: return false
    return nativeMode && (wantsPlayback || exo.playWhenReady || exo.isPlaying)
  }

  private fun startPlaybackInternal() {
    if (destroyed) return
    val exo = nativePlayer ?: return
    mainHandler.removeCallbacks(focusResumePoll)
    focusResumeDeadline = 0L
    focusIdleChecks = 0
    pausedForFocus = false
    wantsPlayback = true
    exo.play()
    if (exo.playbackState == Player.STATE_BUFFERING) armStallWatchdog()
    syncMirrorFromNative()
    startTicking()
  }

  private fun isCallAudioActive(): Boolean {
    val am = audioManager ?: return false
    return AudioFocusPolicy.isCallActive(am.mode, am.isBluetoothScoOn)
  }

  private fun stopPlaybackForFocus(reason: String = "focus") {
    if (destroyed) return
    val exo = nativePlayer ?: return
    // Internal pause: leave userPaused alone for transient focus changes so
    // focus gain can resume, and mark the state event so the webview does not
    // mirror it back as a user pause (which would cancel delayed focus).
    pausedForFocus = reason == "focus"
    suppressStateUntil = SystemClock.elapsedRealtime() + 500
    exo.pause()
    cancelStallWatchdog()
    syncMirrorFromNative()
    stopTicking()
    emit("state", "playing" to false, "reason" to reason)
  }

  private fun requestFocusOutcome(am: AudioManager): FocusRequestOutcome =
    when (am.requestAudioFocus(audioFocusRequest)) {
      AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> FocusRequestOutcome.GRANTED
      AudioManager.AUDIOFOCUS_REQUEST_DELAYED -> FocusRequestOutcome.DELAYED
      else -> FocusRequestOutcome.REFUSED
    }

  private fun startPlaybackWithFocus() {
    if (destroyed) return
    userPaused = false
    if (focusHeld) {
      // Avoid duplicate AudioFocusRequest cycles when JS and MediaSession both
      // ask to play; reusing the held request can desync focus state on OEMs.
      mainHandler.removeCallbacks(focusResumePoll)
      focusResumeDeadline = 0L
      focusIdleChecks = 0
      pausedForFocus = false
      resumeOnFocusGain = false
      startPlaybackInternal()
      return
    }
    if (focusRequested) {
      // A delayed or transient request is already queued with the system. A
      // second request can desync OEM focus state, so wait for GAIN or the
      // poll fallback instead.
      wantsPlayback = true
      resumeOnFocusGain = true
      if (!pausedForFocus) {
        pausedForFocus = true
        scheduleFocusResumePoll(1_500)
      } else if (focusResumeDeadline == 0L) {
        scheduleFocusResumePoll(1_000)
      }
      return
    }
    mainHandler.removeCallbacks(focusResumePoll)
    focusResumeDeadline = 0L
    focusIdleChecks = 0
    val am = audioManager
    if (am == null) {
      resumeOnFocusGain = false
      pausedForFocus = false
      startPlaybackInternal()
      return
    }
    when (AudioFocusPolicy.startDecision(requestFocusOutcome(am))) {
      FocusStartDecision.START_PLAYBACK -> {
        focusHeld = true
        focusRequested = true
        resumeOnFocusGain = false
        pausedForFocus = false
        startPlaybackInternal()
      }
      FocusStartDecision.WAIT_FOR_GAIN -> {
        // Queued behind another app. Do not start until focus is handed over.
        focusHeld = false
        focusRequested = true
        resumeOnFocusGain = true
        wantsPlayback = true
        pausedForFocus = true
        scheduleFocusResumePoll(1_500)
      }
      FocusStartDecision.REJECT_REQUEST -> {
        // Focus refused (for example an ongoing call): stay paused instead
        // of playing over the other app.
        focusHeld = false
        focusRequested = false
        resumeOnFocusGain = false
        pausedForFocus = false
        wantsPlayback = false
        userPaused = true
        suppressStateUntil = SystemClock.elapsedRealtime() + 500
        nativePlayer?.pause()
        cancelStallWatchdog()
        confirmedNativePlaying = false
        syncMirrorFromNative()
        stopTicking()
        emit("state", "playing" to false, "reason" to "user")
      }
    }
  }

  private fun pausePlaybackByUser(emitState: Boolean = true) {
    if (destroyed) return
    val exo = nativePlayer
    val wasActive = wantsPlayback || exo?.playWhenReady == true || mirrorPlaying
    userPaused = true
    wantsPlayback = false
    pausedForFocus = false
    resumeOnFocusGain = false
    abandonAudioFocus()
    if (emitState) suppressStateUntil = SystemClock.elapsedRealtime() + 500
    exo?.pause()
    cancelStallWatchdog()
    syncMirrorFromNative()
    stopTicking()
    if (emitState && wasActive) emit("state", "playing" to false, "reason" to "user")
  }

  private fun abandonAudioFocus() {
    mainHandler.removeCallbacks(focusResumePoll)
    focusResumeDeadline = 0L
    focusIdleChecks = 0
    val requested = focusHeld || focusRequested
    if (requested) {
      audioManager?.abandonAudioFocusRequest(audioFocusRequest)
    }
    focusHeld = false
    focusRequested = false
  }

  private fun scheduleFocusResumePoll(delayMs: Long) {
    if (userPaused) return
    mainHandler.removeCallbacks(focusResumePoll)
    focusIdleChecks = 0
    focusResumeDeadline = SystemClock.elapsedRealtime() + 5 * 60_000
    mainHandler.postDelayed(focusResumePoll, delayMs)
  }

  private fun giveUpFocusResume() {
    resumeOnFocusGain = false
    pausedForFocus = false
    wantsPlayback = false
    userPaused = true
    abandonAudioFocus()
    emit("state", "playing" to false, "reason" to "user")
  }

  private fun handleAudioFocusChange(change: Int) {
    if (destroyed) return
    when (change) {
      AudioManager.AUDIOFOCUS_GAIN -> {
        // Ignore a stale GAIN posted before abandonAudioFocus took effect.
        if (!AudioFocusPolicy.shouldAcceptGain(focusRequested, focusHeld)) return
        mainHandler.removeCallbacks(focusResumePoll)
        focusResumeDeadline = 0L
        focusIdleChecks = 0
        focusHeld = true
        focusRequested = true
        if (AudioFocusPolicy.shouldResumeOnGain(resumeOnFocusGain, userPaused)) {
          if (isCallAudioActive()) {
            wantsPlayback = true
            pausedForFocus = true
            scheduleFocusResumePoll(AudioFocusPolicy.CALL_POLL_DELAY_MS)
          } else {
            resumeOnFocusGain = false
            startPlaybackInternal()
          }
        }
      }
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
        focusHeld = false
        if (AudioFocusPolicy.shouldPauseForTransientLoss(isNativePlaybackWanted(), userPaused)) {
          resumeOnFocusGain = true
          stopPlaybackForFocus()
          // Fallback in case the transient owner exits without a GAIN
          // callback; the poll checks isMusicActive before asking again.
          scheduleFocusResumePoll(1_000)
        }
      }
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
        // Pause instead of ducking over another app's video or call. Focus
        // gain resumes only when playback was wanted and not user-paused.
        focusHeld = false
        if (AudioFocusPolicy.shouldPauseForCanDuck(isNativePlaybackWanted(), userPaused)) {
          resumeOnFocusGain = true
          stopPlaybackForFocus()
          scheduleFocusResumePoll(1_000)
        }
      }
      AudioManager.AUDIOFOCUS_LOSS -> {
        // Permanent loss: another app owns audio now. Do not auto-resume or
        // poll for focus back (that can steal audio after nav/call/other
        // player sessions).
        mainHandler.removeCallbacks(focusResumePoll)
        focusResumeDeadline = 0L
        focusIdleChecks = 0
        resumeOnFocusGain = false
        if (isNativePlaybackWanted()) {
          userPaused = true
          wantsPlayback = false
          pausedForFocus = false
          stopPlaybackForFocus(reason = "user")
        } else {
          pausedForFocus = false
          wantsPlayback = false
        }
        abandonAudioFocus()
      }
    }
  }

  private fun seekNow(positionMs: Long) {
    if (destroyed) return
    if (castMode) {
      val target = positionMs.coerceAtLeast(0)
      lastSeekAt = SystemClock.elapsedRealtime()
      try { castPlayer?.seekTo(target) } catch (_: Throwable) {}
      mirrorPositionMs = target
      mirrorPositionSetAt = SystemClock.elapsedRealtime()
      refreshSnapshot()
      syncMirrorFromCast()
      return
    }
    val exo = nativePlayer
    if (nativeMode && exo != null) {
      val target = positionMs.coerceAtLeast(0)
      lastSeekAt = SystemClock.elapsedRealtime()
      val item = exo.currentMediaItem
      if (item != null && !exo.isCurrentMediaItemSeekable) {
        // Some progressive streams (for example FLAC without seek tables)
        // report as unseekable; restarting at the target uses HTTP range
        // support instead of an in-stream seek that can reset to start.
        exo.setMediaItem(item, target)
        exo.prepare()
        if (wantsPlayback && !userPaused) {
          exo.playWhenReady = true
        }
      } else {
        exo.seekTo(target)
      }
      mirrorPositionMs = target
      mirrorPositionSetAt = SystemClock.elapsedRealtime()
      refreshSnapshot()
    } else {
      dispatch("seek", positionMs)
    }
  }

  private fun stopNative() {
    if (destroyed) return
    nativeMode = false
    confirmedNativePlaying = false
    nativeSourceUrl = null
    nativeMediaId = null
    lastNativeQueue = null
    if (castMode) {
      try { castPlayer?.stop() } catch (_: Throwable) {}
      try { castPlayer?.clearMediaItems() } catch (_: Throwable) {}
    }
    if (::usbAudioController.isInitialized) usbAudioController.updateSourceUrl(null)
    wantsPlayback = false
    userPaused = true
    pausedForFocus = false
    resumeOnFocusGain = false
    abandonAudioFocus()
    cancelStallWatchdog()
    nativePlayer?.pause()
    nativePlayer?.stop()
    nativePlayer?.clearMediaItems()
    stopTicking()
    mirrorPlaying = false
    mirrorPositionMs = 0
    mirrorDurationMs = 0
    mirrorPositionSetAt = SystemClock.elapsedRealtime()
    current = null
    metadataState = null
    artwork = null
    artworkUrl = null
    liveSnapshot = null
    widgetHasNext = false
    widgetHasPrevious = false
    setSessionExtras("", "", 0L)
    releaseWakeLock()
    removeForegroundNotification()
    refreshSnapshot()
    player.refresh()
    notifyAutoQueueChanged()
    stopSelf()
  }

  private fun syncMirrorFromNative() {
    if (destroyed) return
    if (castMode) {
      syncMirrorFromCast()
      return
    }
    val exo = nativePlayer ?: return
    val playing = isTransportPlaying(exo)
    confirmedNativePlaying = nativeMode && !userPaused && playing
    val position = exo.currentPosition.coerceAtLeast(0)
    val duration = exo.duration.takeIf { it > 0 } ?: mirrorDurationMs
    if (nativeMode && actionListener == null) {
      // Headless car playback has no WebView state pushes; keep transport
      // command availability tied to the real native queue.
      widgetHasNext = exo.hasNextMediaItem()
      widgetHasPrevious = exo.hasPreviousMediaItem()
    }
    if (nativeMode) {
      val base = current
      if (base != null && base.isPlaying != playing) {
        val next =
          base.copy(
            isPlaying = playing,
            positionMs = position,
            durationMs = duration,
          )
        current = next
        if (playing) {
          acquireWakeLock()
          mainHandler.removeCallbacks(detachForegroundRunnable)
        } else {
          releaseWakeLock()
          if (isForeground && !pausedForFocus && !wantsPlayback) {
            mainHandler.removeCallbacks(detachForegroundRunnable)
            mainHandler.postDelayed(detachForegroundRunnable, 60_000L)
          }
        }
        updateWidget(next)
      }
    }
    // Keep the media session in the playing state while ExoPlayer is merely
    // buffering; otherwise a transient underrun publishes PAUSED and can make
    // controllers treat background playback as stopped.
    player.updateFromNative(
      isPlaying = playing,
      positionMs = position,
      durationMs = duration,
    )
  }

  /** Refresh the immutable snapshot read by the JS bridge thread. Runs on main. */
  private fun refreshSnapshot() {
    val state = current
    val mediaId = nativeMediaId?.takeIf { it.isNotBlank() }
    val url = nativeSourceUrl?.takeIf { it.isNotBlank() }
    if (destroyed || !nativeMode || state == null || mediaId == null || url == null) {
      liveSnapshot = null
      return
    }
    liveSnapshot = LiveSnapshot(
      mediaId = mediaId,
      url = url,
      title = state.title,
      artist = state.artist,
      album = state.album,
      albumArtist = state.albumArtist,
      playing = confirmedNativePlaying,
      positionMs = mirrorPositionMs,
      durationMs = mirrorDurationMs,
      positionSetAt = mirrorPositionSetAt,
      hasNext = widgetHasNext,
      hasPrevious = widgetHasPrevious,
    )
  }

  private fun buildSnapshotJson(): String {
    val snapshot = liveSnapshot ?: return "null"
    val elapsed =
      if (snapshot.playing) {
        (SystemClock.elapsedRealtime() - snapshot.positionSetAt).coerceAtLeast(0L)
      } else {
        0L
      }
    val position = (snapshot.positionMs + elapsed).coerceAtLeast(0L)
    val duration = snapshot.durationMs.coerceAtLeast(0L)
    return JSONObject()
      .put("nativeMode", true)
      .put("playing", snapshot.playing)
      .put("mediaId", snapshot.mediaId)
      .put("url", snapshot.url)
      .put("title", snapshot.title)
      .put("artist", snapshot.artist)
      .put("album", snapshot.album)
      .put("positionMs", position)
      .put("durationMs", duration)
      .put("hasNext", snapshot.hasNext)
      .put("hasPrevious", snapshot.hasPrevious)
      .toString()
  }

  private val tick = object : Runnable {
    override fun run() {
      val exo = nativePlayer ?: return
      if (!nativeMode || !exo.isPlaying) return
      val position = exo.currentPosition.coerceAtLeast(0)
      val duration = exo.duration.takeIf { it > 0 } ?: mirrorDurationMs
      // Keep the bridge snapshot current without invalidating the media
      // session every tick (that churned controllers and the notification).
      mirrorPositionMs = position
      mirrorPositionSetAt = SystemClock.elapsedRealtime()
      mirrorDurationMs = duration
      refreshSnapshot()
      emit("position", "positionMs" to position, "durationMs" to duration)
      mainHandler.postDelayed(this, 500)
    }
  }

  private fun startTicking() {
    mainHandler.removeCallbacks(tick)
    mainHandler.postDelayed(tick, 500)
  }

  private fun stopTicking() {
    mainHandler.removeCallbacks(tick)
  }

  // ---- Service plumbing ---------------------------------------------------

  private fun removeForegroundNotification() {
    mainHandler.removeCallbacks(detachForegroundRunnable)
    if (!isForeground) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION") stopForeground(true)
    }
    isForeground = false
  }

  private fun goForeground(notification: Notification): Boolean {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      isForeground = true
      return true
    } catch (error: Exception) {
      // Background-start restriction or a bad notification; do not keep a
      // phantom foreground service alive without a client, and do not let the
      // WebView keep an optimistic playing icon.
      Log.w(
        "SonariumMediaService",
        "Could not enter foreground: ${error.javaClass.simpleName}",
      )
      isForeground = false
      wantsPlayback = false
      userPaused = true
      pausedForFocus = false
      resumeOnFocusGain = false
      pendingPlay = false
      confirmedNativePlaying = false
      abandonAudioFocus()
      cancelStallWatchdog()
      nativePlayer?.pause()
      stopTicking()
      releaseWakeLock()
      current?.let { state ->
        val stopped = state.copy(isPlaying = false)
        current = stopped
        if (::player.isInitialized) player.update(stopped)
        updateWidget(stopped)
      }
      refreshSnapshot()
      val detail = buildString {
        append(error.javaClass.simpleName)
        error.message?.let { append(": ").append(it) }
      }
      emit(
        "state",
        "playing" to false,
        "reason" to "background-start",
        "message" to SonariumDiagnostics.redactText(detail),
      )
      stopSelf()
      return false
    }
  }

  private fun dispatch(action: String, positionMs: Long = 0) {
    actionListener?.invoke(action, positionMs)
  }

  private fun shutdown() {
    if (destroyed) return
    stopTicking()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION") stopForeground(true)
    }
    stopPlaybackInternal()
    stopSelf()
  }

  private fun registerNoisy() {
    if (noisyRegistered) return
    val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      registerReceiver(noisyReceiver, filter)
    }
    noisyRegistered = true
  }

  private fun unregisterNoisy() {
    if (!noisyRegistered) return
    try { unregisterReceiver(noisyReceiver) } catch (_: Exception) {}
    noisyRegistered = false
  }

  private fun registerAudioDevices() {
    if (audioDevicesRegistered) return
    val am = audioManager ?: return
    runCatching {
      am.registerAudioDeviceCallback(audioDeviceCallback, mainHandler)
      audioDevicesRegistered = true
    }
  }

  private fun unregisterAudioDevices() {
    if (!audioDevicesRegistered) return
    runCatching { audioManager?.unregisterAudioDeviceCallback(audioDeviceCallback) }
    audioDevicesRegistered = false
  }

  private fun strictOfflineEnabled(): Boolean =
    runCatching { SonariumNative.isStrictOffline() }.getOrDefault(true)

  private fun mediaShieldEnabled(): Boolean = isMediaShieldEnabled()

  private fun displayState(state: NowPlaying): NowPlaying =
    if (SonariumPrivacyPolicy.shouldExposeMetadata(mediaShieldEnabled())) {
      state
    } else {
      state.copy(
        title = SonariumPrivacyPolicy.displayTitle(true, state.title),
        artist = SonariumPrivacyPolicy.displayArtist(true, state.isPlaying, state.artist),
        album = "",
        albumArtist = "",
        artworkUrl = "",
        lyricsLrc = "",
        lyricsPlain = "",
        lyricsOffsetMs = 0L,
      )
    }

  private fun updateWidget(state: NowPlaying? = current) {
    if (destroyed) return
    val base = state ?: return
    val visible = displayState(base)
    try {
      SonariumWidgetProvider.updateAll(
        this,
        visible.title,
        visible.artist,
        base.isPlaying,
        if (mediaShieldEnabled()) null else artwork,
      )
    } catch (_: Exception) {}
  }

  private fun onPrivacyShieldChanged() {
    if (destroyed) return
    if (mediaShieldEnabled()) {
      autoLibrary = AutoLibrary()
      dropDecodedArtwork()
    }
    val state = current
    if (state != null) {
      apply(state)
    } else if (mediaShieldEnabled()) {
      dropDecodedArtwork()
    }
  }

  private fun isAllowedArtworkUrl(url: URL): Boolean {
    if (url.protocol != "https" && url.protocol != "http") return false
    if (url.userInfo != null) return false
    val host = url.host?.takeIf { it.isNotBlank() } ?: return false
    if (isLoopbackHostname(host)) {
      // Local downloaded-track artwork is served by the loopback stream proxy.
      return true
    }
    if (url.protocol != "https") return false
    if (strictOfflineEnabled()) return false
    val addresses = runCatching { java.net.InetAddress.getAllByName(host) }.getOrNull()
      ?: return false
    if (addresses.isEmpty() || addresses.any { isPrivateAddress(it) }) return false
    return true
  }

  private fun loadArtwork(url: String) {
    val requestId = ++artworkRequestId
    if (destroyed || artworkExecutor.isShutdown) return
    try {
      artworkExecutor.execute {
        var bmp: Bitmap? = null
        try {
          var currentUrl = URL(url)
          var redirects = 0
          while (true) {
            if (!isAllowedArtworkUrl(currentUrl)) break
            val conn = currentUrl.openConnection() as? HttpURLConnection ?: break
            try {
              conn.connectTimeout = 8000
              conn.readTimeout = 8000
              conn.instanceFollowRedirects = false
              conn.setRequestProperty("User-Agent", "Mozilla/5.0 Sonarium")
              val code = conn.responseCode
              if (code in 300..399) {
                val location = conn.getHeaderField("Location") ?: break
                if (++redirects > 5) break
                currentUrl = URL(currentUrl, location)
                continue
              }
              if (code !in 200..299) break
              conn.inputStream.use { bmp = decodeBounded(it) }
              break
            } finally {
              conn.disconnect()
            }
          }
        } catch (_: Throwable) {
          // Throwable, not Exception: OutOfMemoryError is an Error, and one
          // escaping this thread kills the whole process.
          bmp = null
        }
        val decoded = bmp
        if (decoded == null) return@execute
        mainHandler.post {
          if (destroyed || mediaShieldEnabled() || artworkUrl != url || artworkRequestId != requestId) {
            decoded.recycle()
            return@post
          }
          artwork = decoded
          updateWidget()
          notificationManager().notify(
            NOTIFICATION_ID,
            buildNotification(nowPlayingFromPlayer(), session),
          )
        }
      }
    } catch (_: RejectedExecutionException) {
      // The service is shutting down; a late artwork request is not worth a crash.
    }
  }

  /**
   * Artwork URLs are untrusted sizes: a 3000x3000 cover decodes to ~36MB and
   * an 8000x8000 one to ~250MB, enough to OOM the process under memory
   * pressure. Read a capped buffer, decode bounds first, then sample down so
   * the full bitmap never materializes.
   */
  private fun decodeBounded(input: InputStream): Bitmap? {
    var bytes = ByteArray(1 shl 20)
    var read = 0
    while (read < ARTWORK_MAX_BYTES) {
      if (read == bytes.size) {
        bytes = bytes.copyOf(minOf(bytes.size * 2, ARTWORK_MAX_BYTES))
      }
      val n = input.read(bytes, read, bytes.size - read)
      if (n < 0) break
      read += n
    }
    // Hit the cap (or beyond): not a cover, refuse.
    if (read == ARTWORK_MAX_BYTES) return null

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, read, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    val opts = BitmapFactory.Options().apply {
      inSampleSize = sampleSizeFor(bounds.outWidth, bounds.outHeight, artworkMaxDimension)
    }
    val decoded = BitmapFactory.decodeByteArray(bytes, 0, read, opts) ?: return null
    val scaled = scale(decoded)
    if (scaled !== decoded) decoded.recycle()
    return scaled
  }

  /** Largest power of two keeping the shorter side at or above [target]. */
  private fun sampleSizeFor(width: Int, height: Int, target: Int): Int {
    var sample = 1
    while (minOf(width, height) / (sample * 2) >= target) {
      sample *= 2
    }
    return sample
  }

  private fun scale(src: Bitmap): Bitmap {
    val max = artworkMaxDimension
    if (src.width <= max && src.height <= max) return src
    val ratio = minOf(max.toFloat() / src.width, max.toFloat() / src.height)
    val scaled = Bitmap.createScaledBitmap(src, (src.width * ratio).toInt(), (src.height * ratio).toInt(), true)
    if (scaled !== src) src.recycle()
    return scaled
  }

  private fun notificationManager() =
    getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun createChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "Now playing", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Media controls for the current track"
        setShowBadge(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      notificationManager().createNotificationChannel(channel)
    }
  }

  private fun contentIntent(): PendingIntent {
    val launch = packageManager.getLaunchIntentForPackage(packageName)
      ?: Intent(this, MainActivity::class.java)
    launch.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    return PendingIntent.getActivity(this, 0, launch, pendingFlags())
  }

  private fun pendingFlags() =
    PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)

  private fun buildNotification(
    state: NowPlaying,
    mediaSession: MediaSession? = null,
    actionFactory: MediaNotification.ActionFactory? = null,
  ): Notification {
    val shown = displayState(state)
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationCompat.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION") NotificationCompat.Builder(this)
    }

    val playPause = if (actionFactory != null && mediaSession != null) {
      NotificationCompat.Action.Builder(
        if (state.isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
        if (state.isPlaying) "Pause" else "Play",
        actionFactory.createMediaActionPendingIntent(
          mediaSession,
          Player.COMMAND_PLAY_PAUSE.toLong(),
        ),
      ).build()
    } else {
      serviceAction(
        if (state.isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
        if (state.isPlaying) "Pause" else "Play",
        serviceIntent(if (state.isPlaying) ACTION_PAUSE else ACTION_PLAY, if (state.isPlaying) 2 else 1),
      )
    }

    val style: NotificationCompat.Style? = mediaSession?.let {
      MediaStyleNotificationHelper.MediaStyle(it).setShowActionsInCompactView(0, 1, 2)
    }

    style?.let { builder.setStyle(it) }
    return builder
      .setSmallIcon(R.drawable.ic_stat_sonarium)
      .setContentTitle(shown.title)
      .setContentText(shown.artist)
      .setSubText(shown.album.ifBlank { null })
      .setLargeIcon(if (mediaShieldEnabled()) null else artwork)
      .setContentIntent(contentIntent())
      .setDeleteIntent(serviceIntent(ACTION_STOP, 5))
      .setVisibility(
        if (mediaShieldEnabled()) Notification.VISIBILITY_PRIVATE else Notification.VISIBILITY_PUBLIC,
      )
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setOngoing(state.isPlaying)
      .apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          setColorized(true)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        }
      }
      .addAction(previousAction(actionFactory, mediaSession))
      .addAction(playPause)
      .addAction(nextAction(actionFactory, mediaSession))
      .build()
  }

  private fun previousAction(
    actionFactory: MediaNotification.ActionFactory?,
    mediaSession: MediaSession?,
  ): NotificationCompat.Action = if (actionFactory != null && mediaSession != null) {
    NotificationCompat.Action.Builder(
      android.R.drawable.ic_media_previous,
      "Previous",
      actionFactory.createMediaActionPendingIntent(mediaSession, Player.COMMAND_SEEK_TO_PREVIOUS.toLong()),
    ).build()
  } else {
    serviceAction(
      android.R.drawable.ic_media_previous,
      "Previous",
      serviceIntent(ACTION_PREVIOUS, 3),
    )
  }

  private fun nextAction(
    actionFactory: MediaNotification.ActionFactory?,
    mediaSession: MediaSession?,
  ): NotificationCompat.Action = if (actionFactory != null && mediaSession != null) {
    NotificationCompat.Action.Builder(
      android.R.drawable.ic_media_next,
      "Next",
      actionFactory.createMediaActionPendingIntent(mediaSession, Player.COMMAND_SEEK_TO_NEXT.toLong()),
    ).build()
  } else {
    serviceAction(
      android.R.drawable.ic_media_next,
      "Next",
      serviceIntent(ACTION_NEXT, 4),
    )
  }

  private fun serviceAction(iconRes: Int, title: String, intent: PendingIntent): NotificationCompat.Action =
    NotificationCompat.Action.Builder(iconRes, title, intent).build()

  private fun serviceIntent(action: String, requestCode: Int): PendingIntent {
    val i = Intent(this, SonariumMediaService::class.java).setAction(action)
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      PendingIntent.getForegroundService(this, requestCode, i, pendingFlags())
    } else {
      PendingIntent.getService(this, requestCode, i, pendingFlags())
    }
  }
}
