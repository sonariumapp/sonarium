/*
 * Sonarium Monochrome support.
 *
 * Playback goes through Monochrome's public API. Cloudflare Turnstile gates
 * stream resolution behind a short-lived session, so the service keeps that
 * session in SharedPreferences and only shows the challenge when it expires.
 */

package com.sonarium.app.monochrome

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.util.DisplayMetrics
import android.util.Log
import android.util.LruCache
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/**
 * Monochrome API facade used by the Tauri plugin.
 *
 * All methods are blocking and run on the plugin's background executor.
 */
object MonochromeService {
  private const val TAG = "SonariumMonochrome"

  private const val API_ROOT = "https://apiv2.monochrome.st"
  private const val CATALOG_ROOT = "$API_ROOT/catalog"
  private const val CHALLENGE_URL = "https://monochrome.st/challenge"
  private const val CHALLENGE_ORIGIN = "https://monochrome.st"
  private const val CHALLENGE_BASE_URL = "https://tauri.localhost/"
  private const val CHALLENGE_TIMEOUT_MS = 45_000L
  private const val SESSION_RENEW_MARGIN_SECONDS = 30L * 60L
  private const val MAX_STREAM_ATTEMPTS = 4
  // Metadata and FLAC-header probes are blocking OkHttp calls. Keep them off
  // ForkJoinPool.commonPool so a slow lookup cannot starve the shared pool.
  private val ioExecutor: ExecutorService = Executors.newFixedThreadPool(2)

  private const val PREFS_NAME = "sonarium-monochrome"
  private const val KEY_SESSION = "session"
  private const val KEY_EXPIRES = "expires"

  private const val SEARCH_TTL_MS = 5 * 60 * 1000L
  private const val META_TTL_MS = 30 * 60 * 1000L

  private val client =
    OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(20, TimeUnit.SECONDS)
      .writeTimeout(20, TimeUnit.SECONDS)
      .callTimeout(35, TimeUnit.SECONDS)
      .build()

  private val jsonMediaType = "application/json".toMediaType()
  private val textMediaType = "text/plain".toMediaType()
  private val trackIdRegex = Regex("(\\d{17,20}|(?:newapi|fallback2?|x):[\\w-]+)")

  private class TimedEntry<T>(val value: T, val expiresAtMs: Long)
  private class Pick(
    val streamUrl: String,
    val source: String,
    val format: String?,
    val lossless: Boolean,
    val bitrate: Int?,
    val bitDepth: Int?,
    val sampleRateHz: Int?,
  )
  private data class TrackMeta(
    val title: String?,
    val durationSeconds: Double?,
    val album: String?,
    val artists: List<String>,
    val albumArtists: List<String>,
    val uploadDate: String?,
  )
  private data class HttpResponse(val code: Int, val body: String)

  private sealed class ChallengeOutcome {
    class Token(val value: String) : ChallengeOutcome()
    class Failure(val message: String) : ChallengeOutcome()
    object Cancelled : ChallengeOutcome()
  }

  private data class ChallengeTheme(
    val background: String,
    val foreground: String,
    val muted: String,
    val border: String,
    val buttonBackground: String,
    val buttonForeground: String,
  )

  @Volatile
  private var challengeTheme =
    ChallengeTheme(
      background = "#1d1b1e",
      foreground = "#f2f2f2",
      muted = "#b7b7bf",
      border = "#3a3a42",
      buttonBackground = "#26242a",
      buttonForeground = "#f2f2f2",
    )

  fun setChallengeTheme(
    background: String?,
    foreground: String?,
    muted: String?,
    border: String?,
    buttonBackground: String?,
    buttonForeground: String?,
  ) {
    // The colors come from CSS variables; keep them to simple color literals
    // so the challenge HTML cannot be broken by stray markup.
    fun safe(value: String?, fallback: String): String {
      val trimmed = value?.trim().orEmpty()
      if (
        trimmed.isEmpty() ||
        trimmed.length > 80 ||
        !trimmed.matches(Regex("^[#a-zA-Z0-9(),.%\\s-]+$"))
      ) {
        return fallback
      }
      return trimmed
    }
    val previous = challengeTheme
    challengeTheme =
      ChallengeTheme(
        safe(background, previous.background),
        safe(foreground, previous.foreground),
        safe(muted, previous.muted),
        safe(border, previous.border),
        safe(buttonBackground, previous.buttonBackground),
        safe(buttonForeground, previous.buttonForeground),
      )
  }

  private val searchCache = LruCache<String, TimedEntry<List<Map<String, Any?>>>>(32)
  private val metaCache = LruCache<String, TimedEntry<TrackMeta>>(128)
  private val sessionLock = Any()

  // ---------------------------------------------------------------------------
  // Session
  // ---------------------------------------------------------------------------

  fun ensureSession(activity: Activity, force: Boolean = false): Map<String, Any?> {
    val context = activity.applicationContext
    if (!force) {
      freshSession(context)?.let { return sessionPayload(it) }
    }

    synchronized(sessionLock) {
      if (!force) {
        freshSession(context)?.let { return sessionPayload(it) }
      }

      val token = requestChallengeToken(activity)
      val response =
        execute(
          Request.Builder()
            .url("$API_ROOT/session")
            .post(JSONObject().put("token", token).toString().toRequestBody(jsonMediaType))
            .build(),
        )
      if (response.code !in 200..299) {
        Log.e(TAG, "Session request failed (${response.code})")
        throw IllegalStateException(
          if (response.code == 403) {
            "Monochrome rejected the playback check; try again"
          } else {
            "Monochrome session request failed (${response.code})"
          },
        )
      }

      val body = runCatching { JSONObject(response.body) }.getOrNull()
        ?: throw IllegalStateException("Monochrome returned an invalid session response")
      val session = body.optString("session")
      val expires =
        body.optLong("expires").takeIf { it > 0 }
          ?: (nowSeconds() + 60L * 60L)
      saveSession(context, session, expires)
      Log.i(TAG, "Playback session acquired (expires in ${expires - nowSeconds()}s)")
      return sessionPayload(StoredSession(session, expires))
    }
  }

  fun clearSession(context: Context) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .remove(KEY_SESSION)
      .remove(KEY_EXPIRES)
      .apply()
  }

  private class StoredSession(val session: String, val expires: Long)

  private fun saveSession(context: Context, session: String, expires: Long) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putString(KEY_SESSION, session)
      .putLong(KEY_EXPIRES, expires)
      .apply()
  }

  private fun loadSession(context: Context): StoredSession? {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val session = prefs.getString(KEY_SESSION, null) ?: return null
    val expires = prefs.getLong(KEY_EXPIRES, 0L)
    if (session.isBlank() || expires <= 0L) return null
    return StoredSession(session, expires)
  }

  private fun freshSession(context: Context): StoredSession? {
    val stored = loadSession(context) ?: return null
    return stored.takeIf {
      it.expires - SESSION_RENEW_MARGIN_SECONDS > nowSeconds()
    }
  }

  private fun sessionPayload(session: StoredSession): Map<String, Any?> =
    mapOf(
      "session" to session.session,
      "expires" to session.expires,
    )

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  fun search(query: String, maxResults: Int): List<Map<String, Any?>> {
    val cleanQuery = query.trim()
    if (cleanQuery.isEmpty()) return emptyList()
    val limit = maxResults.coerceIn(1, 50)
    val cacheKey = "$cleanQuery|$limit"

    searchCache.get(cacheKey)?.let { entry ->
      if (entry.expiresAtMs > now()) return entry.value
      searchCache.remove(cacheKey)
    }

    val url = "$API_ROOT/default/search/tracks".toHttpUrlOrNull()
      ?.newBuilder()
      ?.addQueryParameter("q", cleanQuery)
      ?.addQueryParameter("limit", limit.toString())
      ?.build()
      ?: throw IllegalArgumentException("Invalid Monochrome search query")

    val response = execute(Request.Builder().url(url).get().build())
    if (response.code !in 200..299) {
      throw IllegalStateException("Monochrome search failed (${response.code})")
    }

    val root = runCatching { JSONObject(response.body) }.getOrNull()
      ?: throw IllegalStateException("Monochrome returned an invalid search response")
    val tracks = root.optJSONArray("tracks") ?: JSONArray()

    val results = ArrayList<Map<String, Any?>>(tracks.length())
    for (index in 0 until tracks.length()) {
      if (results.size >= limit) break
      val item = tracks.optJSONObject(index) ?: continue
      val id = item.optString("trackId").ifBlank { item.optString("id") }
      if (id.isBlank()) continue
      val duration = item.optDouble("duration", 0.0)
      val channel = artistsOf(item).joinToString(", ").takeIf { it.isNotBlank() }
      results.add(
        mapOf(
          "id" to id,
          "title" to item.optString("title").ifBlank { "Unknown Title" },
          "duration" to if (duration > 0) duration / 1000.0 else null,
          "thumbnail" to item.optString("artwork").takeIf { it.isNotBlank() },
          "channel" to channel,
        ),
      )
    }

    searchCache.put(cacheKey, TimedEntry(results, now() + SEARCH_TTL_MS))
    Log.i(TAG, "Search '$cleanQuery' returned ${results.size} tracks")
    return results
  }

  // ---------------------------------------------------------------------------
  // Stream resolution
  // ---------------------------------------------------------------------------

  fun getStream(
    activity: Activity,
    trackId: String?,
    url: String?,
    exclude: List<String>,
  ): Map<String, Any?> {
    val id = normalizeTrackId(trackId, url)
    // The metadata request only needs the id, so start it before the session,
    // pick and probe round trips and let it overlap with them.
    val metaFuture = CompletableFuture.supplyAsync({ fetchMetadata(id) }, ioExecutor)
    val context = activity.applicationContext
    val excluded = LinkedHashSet<String>()
    exclude.mapNotNull { it.trim().takeIf(String::isNotBlank) }
      .forEach(excluded::add)

    var session = ensureSession(activity)
    var refreshed = false
    var lastError: String? = null

    for (attempt in 0 until MAX_STREAM_ATTEMPTS) {
      val pickOrError = requestPick(id, session.get("session") as String, excluded)
      if (pickOrError.code == 401) {
        if (!refreshed) {
          refreshed = true
          clearSession(context)
          session = ensureSession(activity, force = true)
          continue
        }
        lastError = "Monochrome session was rejected"
        break
      }
      if (pickOrError.code == 404) {
        throw IllegalStateException("Monochrome has no stream for this track")
      }
      val pick = pickOrError.pick
      if (pick == null) {
        lastError = "Monochrome source picker returned ${pickOrError.code}"
        break
      }

      val streamUrl = withSession(pick.streamUrl, session.get("session") as String)
      when (val probe = probeStream(streamUrl)) {
        is ProbeResult.Ok -> {
          val playableUrl = probe.url
          val format = pick.format?.lowercase()
            ?: if (pick.lossless) "flac" else "m4a"
          val container = when (format) {
            "mp4", "m4a" -> "m4a"
            "flac", "mp3", "webm", "ogg" -> format
            else -> format
          }
          val codec = when (container) {
            "flac" -> "flac"
            "m4a" -> "mp4a.40.2"
            "mp3" -> "mp3"
            "webm" -> "opus"
            "ogg" -> "vorbis"
            else -> null
          }
          // The flac header is independent of the metadata request, so fetch
          // it on the same pool while the metadata future finishes.
          val flacFuture =
            if (container == "flac") {
              CompletableFuture.supplyAsync({ fetchFlacInfo(playableUrl) }, ioExecutor)
            } else {
              CompletableFuture.completedFuture(null)
            }
          val meta =
            runCatching { metaFuture.get(20, TimeUnit.SECONDS) }
              .getOrNull()
              ?: TrackMeta(null, null, null, emptyList(), emptyList(), null)
          val flacInfo = runCatching { flacFuture.get(20, TimeUnit.SECONDS) }.getOrNull()
          Log.i(
            TAG,
            "Resolved source=${pick.source} format=${pick.format ?: "flac"} " +
              "lossless=${pick.lossless} title=${meta.title} " +
              "artists=${meta.artists.joinToString(" / ")} " +
              "duration=${meta.durationSeconds}",
          )
          return mapOf(
            "stream_url" to playableUrl,
            "duration" to meta.durationSeconds,
            "title" to meta.title,
            "container" to container,
            "codec" to codec,
            "album" to meta.album,
            "artists" to meta.artists,
            "album_artists" to meta.albumArtists,
            "upload_date" to meta.uploadDate,
            "source" to pick.source,
            "bitrate" to pick.bitrate,
            "lossless" to pick.lossless,
            "bit_depth" to (pick.bitDepth ?: flacInfo?.second),
            "sample_rate" to (pick.sampleRateHz ?: flacInfo?.first),
          )
        }

        ProbeResult.Unauthorized -> {
          if (!refreshed) {
            refreshed = true
            clearSession(context)
            session = ensureSession(activity, force = true)
            continue
          }
          lastError = "Monochrome stream session was rejected"
        }

        ProbeResult.Failed -> {
          lastError = "Monochrome source ${pick.source} did not serve audio"
        }
      }

      Log.w(TAG, "Source ${pick.source} failed, excluding it and retrying")
      excluded.add(pick.source)
      if (attempt == MAX_STREAM_ATTEMPTS - 1) break
    }

    throw IllegalStateException(
      lastError ?: "Monochrome could not resolve a playable stream",
    )
  }

  private class PickResult(
    val code: Int,
    val pick: Pick?,
  )

  private fun requestPick(
    id: String,
    session: String,
    exclude: Set<String>,
  ): PickResult {
    val builder = "$API_ROOT/play/${encodeId(id)}".toHttpUrlOrNull()?.newBuilder()
      ?: throw IllegalArgumentException("Invalid Monochrome track id")
    builder.addQueryParameter("q", "lossless")
    if (session.isNotBlank()) {
      builder.addQueryParameter("s", session)
    }
    if (exclude.isNotEmpty()) {
      builder.addQueryParameter("exclude", exclude.joinToString(","))
    }

    val response = execute(Request.Builder().url(builder.build()).get().build())
    if (response.code == 401 || response.code == 404) {
      return PickResult(response.code, null)
    }
    if (response.code !in 200..299) {
      Log.w(TAG, "Source picker returned ${response.code}")
      return PickResult(response.code, null)
    }

    val body = runCatching { JSONObject(response.body) }.getOrNull()
      ?: return PickResult(response.code, null)
    val rawUrl = body.optString("url")
    if (rawUrl.isBlank()) return PickResult(response.code, null)

    val absoluteUrl =
      when {
        rawUrl.startsWith("http://") || rawUrl.startsWith("https://") -> rawUrl
        rawUrl.startsWith("/") -> "$API_ROOT$rawUrl"
        else -> "$API_ROOT/$rawUrl"
      }
    return PickResult(
      response.code,
      Pick(
        streamUrl = absoluteUrl,
        source = body.optString("source").ifBlank { "unknown" },
        format = body.optString("format").takeIf { it.isNotBlank() },
        lossless = body.optBoolean("lossless", true),
        bitrate = body.optInt("bitrate", 0).takeIf { it > 0 },
        bitDepth = body.optInt("bit_depth", 0).takeIf { it > 0 }
          ?: body.optInt("bitDepth", 0).takeIf { it > 0 }
          ?: body.optInt("bits_per_sample", 0).takeIf { it > 0 }
          ?: body.optInt("bitsPerSample", 0).takeIf { it > 0 },
        sampleRateHz = body.optInt("sample_rate", 0).takeIf { it > 0 }
          ?: body.optInt("sampleRate", 0).takeIf { it > 0 },
      ),
    )
  }

  private sealed class ProbeResult {
    data class Ok(val url: String) : ProbeResult()
    object Unauthorized : ProbeResult()
    object Failed : ProbeResult()
  }

  /** Read FLAC STREAMINFO so the UI can show the real depth and rate. */
  private fun fetchFlacInfo(streamUrl: String): Pair<Int, Int>? {
    return try {
      client
        .newCall(
          Request.Builder()
            .url(streamUrl)
            .header("Range", "bytes=0-63")
            .build(),
        )
        .execute()
        .use { response ->
          if (response.code !in 200..299) return null
          // A CDN that ignores Range can send the whole file. Never buffer it
          // beyond the 64-byte STREAMINFO header.
          val source = response.body?.source() ?: return null
          source.request(64)
          val bytes = source.buffer.readByteArray(minOf(64L, source.buffer.size))
          if (bytes.size < 26) return null
          if (bytes[0] != 'f'.code.toByte() ||
            bytes[1] != 'L'.code.toByte() ||
            bytes[2] != 'a'.code.toByte() ||
            bytes[3] != 'C'.code.toByte()
          ) {
            return null
          }
          val sampleRate =
            ((bytes[18].toInt() and 0xFF) shl 12) or
              ((bytes[19].toInt() and 0xFF) shl 4) or
              ((bytes[20].toInt() and 0xF0) ushr 4)
          val bitDepth =
            (((bytes[20].toInt() and 0x01) shl 4) or
              ((bytes[21].toInt() and 0xF0) ushr 4)) + 1
          if (sampleRate in 1..384000 && bitDepth in 8..32) {
            sampleRate to bitDepth
          } else {
            null
          }
        }
    } catch (_: Exception) {
      null
    }
  }

  private fun probeStream(streamUrl: String): ProbeResult {
    return try {
      client.newCall(
        Request.Builder()
          .url(streamUrl)
          .header("Range", "bytes=0-1")
          .get()
          .build(),
      ).execute().use { response ->
        if (response.code == 401) return ProbeResult.Unauthorized
        if (response.code !in 200..299) {
          Log.w(TAG, "Stream probe returned ${response.code}")
          return ProbeResult.Failed
        }
        val finalUrl = response.request.url.toString()
        val contentType = response.header("Content-Type")?.lowercase().orEmpty()
        // A track page is HTML, not audio. The picker occasionally returns
        // /default/track/<id> instead of the media URL; ExoPlayer cannot play
        // that and would error/skip through the queue.
        if (finalUrl.contains("/default/track/")) {
          // The track URL carries a short-lived session token; keep it out
          // of logcat and bug reports.
          Log.w(TAG, "Probe resolved to a track page, not audio: ${finalUrl.substringBefore('?')}")
          return ProbeResult.Failed
        }
        if (contentType.contains("text/html")) {
          Log.w(TAG, "Probe got HTML instead of audio: $contentType")
          return ProbeResult.Failed
        }
        // Keep the provider URL: it redirects to a fresh, signed CDN target
        // per request. Reusing the probe's redirect target can be rejected.
        ProbeResult.Ok(streamUrl)
      }
    } catch (error: Throwable) {
      Log.w(TAG, "Stream probe failed", error)
      ProbeResult.Failed
    }
  }

  // ---------------------------------------------------------------------------
  // Report
  // ---------------------------------------------------------------------------

  fun report(context: Context, trackId: String, source: String, ok: Boolean) {
    val id = runCatching { normalizeTrackId(trackId, null) }.getOrNull() ?: return
    if (source.isBlank()) return
    val session = loadSession(context)
    val builder = "$API_ROOT/play/${encodeId(id)}/report".toHttpUrlOrNull()?.newBuilder()
      ?: return
    if (session != null && session.session.isNotBlank()) {
      builder.addQueryParameter("s", session.session)
    }
    val body =
      JSONObject()
        .put("source", source)
        .put("ok", ok)
        .put("q", "lossless")
        .toString()

    runCatching {
      execute(
        Request.Builder()
          .url(builder.build())
          .post(body.toRequestBody(textMediaType))
          .build(),
      )
      Log.i(TAG, "Reported source=$source ok=$ok")
    }.onFailure { error ->
      Log.w(TAG, "Playback report failed", error)
    }
  }

  // ---------------------------------------------------------------------------
  // Metadata
  // ---------------------------------------------------------------------------

  private fun fetchMetadata(id: String): TrackMeta {
    metaCache.get(id)?.let { entry ->
      if (entry.expiresAtMs > now()) return entry.value
      metaCache.remove(id)
    }

    var title: String? = null
    var duration: Double? = null
    var album: String? = null
    var artists = emptyList<String>()
    var albumArtists = emptyList<String>()
    var uploadDate: String? = null

    if (id.all(Char::isDigit)) {
      val trackResponse = runCatching {
        execute(Request.Builder().url("$CATALOG_ROOT/tracks/${encodeId(id)}").get().build())
      }.getOrNull()
      if (trackResponse != null && trackResponse.code in 200..299) {
        val item = runCatching { JSONObject(trackResponse.body) }.getOrNull()
        if (item != null) {
          title = item.optString("title").takeIf { it.isNotBlank() }
          duration = item.optDouble("duration", 0.0).takeIf { it > 0 }?.div(1000.0)
          artists = artistsOf(item)
          val releaseId = item.optString("releaseId")
          if (releaseId.isNotBlank()) {
            val releaseResponse = runCatching {
              execute(
                Request.Builder().url("$CATALOG_ROOT/releases/${encodeId(releaseId)}").get().build(),
              )
            }.getOrNull()
            if (releaseResponse != null && releaseResponse.code in 200..299) {
              val release = runCatching { JSONObject(releaseResponse.body) }.getOrNull()
              if (release != null) {
                album = release.optString("title").takeIf { it.isNotBlank() }
                albumArtists = artistsOf(release)
                uploadDate = release.optString("releaseDate")
                  .takeIf { it.isNotBlank() }
                  ?.take(10)
                  ?.replace("-", "")
              }
            }
          }
        }
      }
    }

    val meta = TrackMeta(title, duration, album, artists, albumArtists, uploadDate)
    metaCache.put(id, TimedEntry(meta, now() + META_TTL_MS))
    return meta
  }

  private fun artistsOf(item: JSONObject): List<String> {
    val names = mutableListOf<String>()
    val artists = item.optJSONArray("artists")
    if (artists != null) {
      for (index in 0 until artists.length()) {
        val artist = artists.optJSONObject(index) ?: continue
        val name =
          artist.optString("name").ifBlank { artist.optString("displayName") }
        if (name.isNotBlank() && !names.contains(name)) names.add(name)
      }
    }
    if (names.isEmpty()) {
      val artistNames = item.optJSONArray("artistNames")
      if (artistNames != null) {
        for (index in 0 until artistNames.length()) {
          val name = artistNames.optString(index)
          if (name.isNotBlank() && !names.contains(name)) names.add(name)
        }
      }
    }
    return names
  }

  // ---------------------------------------------------------------------------
  // Challenge dialog
  // ---------------------------------------------------------------------------

  private fun requestChallengeToken(activity: Activity): String {
    val results = ArrayBlockingQueue<ChallengeOutcome>(1)
    val dialogRef = AtomicReference<Dialog?>(null)

    activity.runOnUiThread {
      if (activity.isFinishing || activity.isDestroyed) {
        results.offer(ChallengeOutcome.Failure("Monochrome playback check is unavailable"))
        return@runOnUiThread
      }
      if (!com.sonarium.app.MainActivity.isResumed) {
        results.offer(
          ChallengeOutcome.Failure(
            "Open Sonarium to complete the Monochrome playback check"
          )
        )
        return@runOnUiThread
      }

      val dialog = Dialog(activity)
      val webView = WebView(activity)
      val bridge =
        object {
          @JavascriptInterface
          fun onToken(token: String) {
            if (token.isNotBlank()) results.offer(ChallengeOutcome.Token(token))
          }

          @JavascriptInterface
          fun onError(message: String) {
            results.offer(ChallengeOutcome.Failure(message.ifBlank { "challenge error" }))
          }

          @JavascriptInterface
          fun onCancel() {
            results.offer(ChallengeOutcome.Cancelled)
            activity.runOnUiThread { dialogRef.get()?.dismiss() }
          }
        }

      webView.settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        databaseEnabled = true
        mediaPlaybackRequiresUserGesture = false
        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
      }
      CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
      webView.setBackgroundColor(Color.TRANSPARENT)
      webView.addJavascriptInterface(bridge, "SonariumChallenge")
      webView.webViewClient =
        object : WebViewClient() {
          override fun onReceivedError(
            view: WebView?,
            request: android.webkit.WebResourceRequest?,
            error: android.webkit.WebResourceError?,
          ) {
            if (request?.isForMainFrame == true) {
              results.offer(ChallengeOutcome.Failure("Could not load the Monochrome playback check"))
            }
          }
        }

      dialog.setContentView(webView)
      dialog.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
      dialog.setCanceledOnTouchOutside(true)
      dialog.setOnCancelListener { results.offer(ChallengeOutcome.Cancelled) }
      dialog.setOnDismissListener {
        // A swipe/back dismissal must release the waiting playback call
        // immediately instead of leaving it blocked until the timeout.
        results.offer(ChallengeOutcome.Cancelled)
        webView.removeJavascriptInterface("SonariumChallenge")
        webView.stopLoading()
        webView.destroy()
      }

      dialogRef.set(dialog)
      webView.loadDataWithBaseURL(
        CHALLENGE_BASE_URL,
        challengeHtml(),
        "text/html",
        "utf-8",
        null,
      )
      dialog.show()
      val metrics = activity.resources.displayMetrics
      val width = (metrics.widthPixels * 0.92f).toInt().coerceAtMost(dp(metrics, 420))
      dialog.window?.setLayout(width, dp(metrics, 300))
    }

    val outcome =
      try {
        results.poll(CHALLENGE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
      } catch (_: InterruptedException) {
        null
      }

    activity.runOnUiThread {
      val dialog = dialogRef.getAndSet(null)
      if (dialog?.isShowing == true) dialog.dismiss()
    }

    return when (outcome) {
      is ChallengeOutcome.Token -> outcome.value
      is ChallengeOutcome.Failure ->
        throw IllegalStateException("Monochrome playback check failed: ${outcome.message}")
      ChallengeOutcome.Cancelled ->
        throw IllegalStateException("Monochrome playback check was cancelled")
      null -> throw IllegalStateException("Monochrome playback check timed out")
    }
  }

  private fun challengeHtml(): String =
    """
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>
          html, body {
            margin: 0;
            background: transparent;
            color: #f2f2f2;
            font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
          }
          .card {
            box-sizing: border-box;
            padding: 20px;
            border-radius: 18px;
            background: ${challengeTheme.background};
            border: 1px solid ${challengeTheme.border};
            color: ${challengeTheme.foreground};
          }
          .title { font-size: 17px; font-weight: 650; }
          .hint { margin-top: 8px; font-size: 13px; line-height: 1.45; color: ${challengeTheme.muted}; }
          iframe {
            display: block;
            width: 100%;
            height: 82px;
            margin-top: 10px;
            border: 0;
            background: transparent;
          }
          button {
            margin-top: 12px;
            width: 100%;
            padding: 11px 14px;
            border-radius: 12px;
            border: 1px solid ${challengeTheme.border};
            background: ${challengeTheme.buttonBackground};
            color: ${challengeTheme.buttonForeground};
            font-size: 14px;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="title">One-time playback check</div>
          <div class="hint" id="status">
            Verifying you are human…
          </div>
          <iframe
            id="check"
            src="$CHALLENGE_URL"
            title="Monochrome playback check"
            allow="private-state-token-issuance; private-state-token-redemption"
          ></iframe>
          <button onclick="SonariumChallenge.onCancel()">Cancel</button>
        </div>
        <script>
          var statusEl = document.getElementById('status');
          var frame = document.getElementById('check');
          var retries = 0;
          var setStatus = function (text) {
            statusEl.textContent = text;
          };
          window.addEventListener('message', function (event) {
            if (event.origin !== '$CHALLENGE_ORIGIN') return;
            var data = event.data;
            if (!data || data.type !== 'monochrome-challenge') return;
            if (data.state === 'interactive') {
              setStatus('Complete the check below to continue.');
            } else if (data.state === 'idle') {
              setStatus('Verifying you are human…');
            } else if (data.state === 'done' && typeof data.token === 'string') {
              setStatus('Starting playback…');
              SonariumChallenge.onToken(data.token);
            } else if (data.state === 'error') {
              // Turnstile failures are often transient; reload once or twice
              // instead of leaving the user staring at a blank dialog.
              if (retries < 2) {
                retries += 1;
                setStatus('The check did not load. Retrying…');
                frame.src = '$CHALLENGE_URL';
              } else {
                setStatus('The check could not load.');
                SonariumChallenge.onError('challenge error');
              }
            }
          });
          frame.addEventListener('load', function () {
            // Some Turnstile failures never report through postMessage.
            setTimeout(function () {
              if (statusEl.textContent !== 'Verifying you are human…') return;
              setStatus('Still checking… This can take a few seconds.');
            }, 8000);
          });
        </script>
      </body>
    </html>
    """.trimIndent()

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private fun normalizeTrackId(trackId: String?, url: String?): String {
    val raw = trackId?.trim()?.takeIf(String::isNotBlank)
      ?: url?.trim()?.takeIf(String::isNotBlank)
      ?: throw IllegalArgumentException("Either trackId or url must be provided")

    val stripped = raw.replace(Regex("^(?:tracks|mono):(?:track:)?"), "")
    if (trackIdRegex.matches(stripped)) return stripped

    trackIdRegex.find(raw)?.groupValues?.get(1)?.let { return it }
    throw IllegalArgumentException("Could not find a Monochrome track id")
  }

  private fun encodeId(id: String): String = java.net.URLEncoder.encode(id, "UTF-8")

  private fun withSession(rawUrl: String, session: String): String {
    if (session.isBlank()) return rawUrl
    val parsed = rawUrl.toHttpUrlOrNull() ?: return rawUrl
    return parsed.newBuilder().setQueryParameter("s", session).build().toString()
  }

  private fun execute(request: Request): HttpResponse =
    client.newCall(request).execute().use { response ->
      HttpResponse(response.code, response.body?.string().orEmpty())
    }

  private fun dp(metrics: DisplayMetrics, value: Int): Int =
    (value * metrics.density).toInt()

  private fun now(): Long = System.currentTimeMillis()

  private fun nowSeconds(): Long = now() / 1000L
}
