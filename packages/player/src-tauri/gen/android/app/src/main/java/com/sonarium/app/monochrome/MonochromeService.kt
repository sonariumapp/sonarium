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
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.Log
import android.util.LruCache
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import com.sonarium.app.MainActivity
import java.io.IOException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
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
  private const val CHALLENGE_TIMEOUT_MS = 45_000L
  private const val SESSION_RENEW_MARGIN_SECONDS = 30L * 60L
  private const val MAX_STREAM_ATTEMPTS = 4

  private const val PREFS_NAME = "sonarium-monochrome"
  private const val KEY_SESSION = "session"
  private const val KEY_EXPIRES = "expires"

  private const val SEARCH_TTL_MS = 5 * 60 * 1000L
  private const val META_TTL_MS = 30 * 60 * 1000L
  private const val MAX_RESPONSE_BYTES = 8L * 1024L * 1024L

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

  @Volatile
  private var challengeTheme = MonochromeChallenge.defaultTheme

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
    val previous = challengeTheme
    challengeTheme =
      MonochromeChallenge.Theme(
        MonochromeChallenge.sanitizeColor(background, previous.background),
        MonochromeChallenge.sanitizeColor(foreground, previous.foreground),
        MonochromeChallenge.sanitizeColor(muted, previous.muted),
        MonochromeChallenge.sanitizeColor(border, previous.border),
        MonochromeChallenge.sanitizeColor(buttonBackground, previous.buttonBackground),
        MonochromeChallenge.sanitizeColor(buttonForeground, previous.buttonForeground),
      )
  }

  private val searchCache = LruCache<String, TimedEntry<List<Map<String, Any?>>>>(32)
  private val metaCache = LruCache<String, TimedEntry<TrackMeta>>(128)
  private val sessionLock = Any()

  fun clearCaches() {
    searchCache.evictAll()
    metaCache.evictAll()
  }

  // ---------------------------------------------------------------------------
  // Session
  // ---------------------------------------------------------------------------

  fun ensureSession(activity: Activity, force: Boolean = false): Map<String, Any?> {
    val host = currentHostActivity(activity)
    val context = host.applicationContext
    if (!force) {
      freshSession(context)?.let { return sessionPayload(it) }
    }

    synchronized(sessionLock) {
      if (!force) {
        freshSession(context)?.let { return sessionPayload(it) }
      }

      val token = requestChallengeToken(host)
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
      if (session.isBlank()) {
        throw IllegalStateException("Monochrome returned an empty session")
      }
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
    Log.i(TAG, "Search returned ${results.size} tracks")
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
    val host = currentHostActivity(activity)
    val context = host.applicationContext
    val excluded = LinkedHashSet<String>()
    exclude.mapNotNull { it.trim().takeIf(String::isNotBlank) }
      .forEach(excluded::add)

    var session = ensureSession(host)
    var refreshed = false
    var lastError: String? = null

    for (attempt in 0 until MAX_STREAM_ATTEMPTS) {
      val pickOrError = requestPick(id, session.get("session") as String, excluded)
      if (pickOrError.code == 401) {
        if (!refreshed) {
          refreshed = true
          clearSession(context)
          session = ensureSession(host, force = true)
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

      // The picker occasionally returns a track page instead of media. Catch
      // it from the URL instead of spending a network probe on every resolve;
      // ExoPlayer reports any other bad stream and JS recovery re-resolves it.
      if (pick.streamUrl.contains("/default/track/")) {
        Log.w(TAG, "Picker returned a track page, not audio; excluding ${pick.source}")
        excluded.add(pick.source)
        lastError = "Monochrome source ${pick.source} did not serve audio"
        if (attempt == MAX_STREAM_ATTEMPTS - 1) break
        continue
      }

      val playableUrl = withSession(pick.streamUrl, session.get("session") as String)
      val format = pick.format?.lowercase() ?: if (pick.lossless) "flac" else "m4a"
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
      Log.i(
        TAG,
        "Resolved source=${pick.source} format=${pick.format ?: "flac"} " +
          "lossless=${pick.lossless}",
      )
      return mapOf(
        "stream_url" to playableUrl,
        "duration" to null,
        "title" to null,
        "container" to container,
        "codec" to codec,
        "album" to null,
        "artists" to emptyList<String>(),
        "album_artists" to emptyList<String>(),
        "upload_date" to null,
        "source" to pick.source,
        "bitrate" to pick.bitrate,
        "lossless" to pick.lossless,
        "bit_depth" to pick.bitDepth,
        "sample_rate" to pick.sampleRateHz,
      )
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

  // ---------------------------------------------------------------------------
  // Report
  // ---------------------------------------------------------------------------

  fun report(context: Context, trackId: String, source: String, ok: Boolean): Boolean {
    val id = runCatching { normalizeTrackId(trackId, null) }.getOrNull() ?: return false
    val cleanSource = source.trim()
    if (cleanSource.isEmpty()) return false
    val session = loadSession(context)?.takeIf { it.expires > nowSeconds() }
    val builder = "$API_ROOT/play/${encodeId(id)}/report".toHttpUrlOrNull()?.newBuilder()
      ?: return false
    if (session != null && session.session.isNotBlank()) {
      builder.addQueryParameter("s", session.session)
    }
    val body =
      JSONObject()
        .put("source", cleanSource)
        .put("ok", ok)
        .put("q", "lossless")
        .toString()

    return try {
      val response =
        execute(
          Request.Builder()
            .url(builder.build())
            .post(body.toRequestBody(textMediaType))
            .build(),
        )
      if (response.code !in 200..299) {
        Log.w(TAG, "Playback report rejected (${response.code})")
        false
      } else {
        Log.i(TAG, "Reported source=$cleanSource ok=$ok")
        true
      }
    } catch (error: Throwable) {
      Log.w(TAG, "Playback report failed: ${error.javaClass.simpleName}")
      false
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

  private fun currentHostActivity(fallback: Activity): Activity {
    val current = MainActivity.current
    if (current != null && !current.isFinishing && !current.isDestroyed) {
      return current
    }
    return fallback
  }

  private fun requestChallengeToken(activity: Activity): String {
    val host = currentHostActivity(activity)
    if (host.isFinishing || host.isDestroyed) {
      throw IllegalStateException("Monochrome playback check is unavailable")
    }
    if (!MainActivity.isResumed) {
      throw IllegalStateException(
        "Open Sonarium to complete the Monochrome playback check"
      )
    }

    val results = ArrayBlockingQueue<ChallengeOutcome>(1)
    val dialogRef = AtomicReference<Dialog?>(null)
    val webViewRef = AtomicReference<WebView?>(null)
    val cleaned = AtomicBoolean(false)
    val mainHandler = Handler(Looper.getMainLooper())

    fun cleanup() {
      if (!cleaned.compareAndSet(false, true)) return
      val webView = webViewRef.getAndSet(null)
      if (webView != null) {
        runCatching { webView.removeJavascriptInterface(MonochromeChallenge.BRIDGE_NAME) }
        runCatching { webView.stopLoading() }
        runCatching { webView.destroy() }
      }
      runCatching {
        WebStorage.getInstance().deleteOrigin(MonochromeChallenge.BASE_ORIGIN)
      }
    }

    fun closeAndCleanup() {
      val dialog = dialogRef.getAndSet(null)
      if (dialog != null) {
        runCatching {
          if (dialog.isShowing) dialog.dismiss()
        }
      }
      cleanup()
    }

    mainHandler.post {
      try {
        if (host.isFinishing || host.isDestroyed) {
          results.offer(ChallengeOutcome.Failure("Monochrome playback check is unavailable"))
          return@post
        }
        if (!MainActivity.isResumed) {
          results.offer(
            ChallengeOutcome.Failure(
              "Open Sonarium to complete the Monochrome playback check"
            )
          )
          return@post
        }

        val dialog = Dialog(host)
        val webView = WebView(host)
        webViewRef.set(webView)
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
              mainHandler.post { closeAndCleanup() }
            }
          }

        webView.settings.apply {
          javaScriptEnabled = true
          domStorageEnabled = true
          databaseEnabled = true
          mediaPlaybackRequiresUserGesture = false
          mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
          allowFileAccess = false
          allowContentAccess = false
          javaScriptCanOpenWindowsAutomatically = false
          setSupportMultipleWindows(false)
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
        webView.setBackgroundColor(Color.TRANSPARENT)
        webView.addJavascriptInterface(bridge, MonochromeChallenge.BRIDGE_NAME)
        webView.webViewClient =
          object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
              view: WebView?,
              request: WebResourceRequest?,
            ): Boolean {
              val uri = request?.url ?: return true
              if (uri.scheme != "https") return true
              if (request.isForMainFrame) {
                return uri.host?.lowercase() != MonochromeChallenge.BASE_HOST
              }
              return false
            }

            override fun onReceivedError(
              view: WebView?,
              request: android.webkit.WebResourceRequest?,
              error: android.webkit.WebResourceError?,
            ) {
              if (request?.isForMainFrame == true) {
                results.offer(ChallengeOutcome.Failure("Could not load the Monochrome playback check"))
              }
            }

            override fun onReceivedHttpError(
              view: WebView?,
              request: android.webkit.WebResourceRequest?,
              errorResponse: android.webkit.WebResourceResponse?,
            ) {
              if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 400) {
                results.offer(ChallengeOutcome.Failure("Could not load the Monochrome playback check"))
              }
            }

            override fun onRenderProcessGone(
              view: WebView?,
              detail: android.webkit.RenderProcessGoneDetail?,
            ): Boolean {
              results.offer(ChallengeOutcome.Failure("The Monochrome playback check stopped unexpectedly"))
              mainHandler.post { closeAndCleanup() }
              return true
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
          dialogRef.set(null)
          cleanup()
        }

        dialogRef.set(dialog)
        dialog.show()
        val metrics = host.resources.displayMetrics
        val width = (metrics.widthPixels * 0.92f).toInt().coerceAtMost(dp(metrics, 420))
        dialog.window?.setLayout(width, WindowManager.LayoutParams.WRAP_CONTENT)
        webView.loadDataWithBaseURL(
          MonochromeChallenge.BASE_URL,
          challengeHtml(),
          "text/html",
          "utf-8",
          null,
        )
      } catch (_: Throwable) {
        results.offer(
          ChallengeOutcome.Failure("Could not show the Monochrome playback check")
        )
        closeAndCleanup()
      }
    }

    val deadline = SystemClock.elapsedRealtime() + CHALLENGE_TIMEOUT_MS
    var outcome: ChallengeOutcome? = null
    var interrupted = false
    try {
      while (outcome == null) {
        if (host.isFinishing || host.isDestroyed || !MainActivity.isResumed) {
          outcome = ChallengeOutcome.Failure("Monochrome playback check was interrupted")
          break
        }
        val remaining = deadline - SystemClock.elapsedRealtime()
        if (remaining <= 0L) break
        outcome = results.poll(minOf(remaining, 250L), TimeUnit.MILLISECONDS)
      }
    } catch (_: InterruptedException) {
      interrupted = true
    }

    mainHandler.post { closeAndCleanup() }

    return when (outcome) {
      is ChallengeOutcome.Token -> outcome.value
      is ChallengeOutcome.Failure ->
        throw IllegalStateException("Monochrome playback check failed: ${outcome.message}")
      ChallengeOutcome.Cancelled ->
        throw IllegalStateException("Monochrome playback check was cancelled")
      null ->
        throw IllegalStateException(
          if (interrupted) {
            "Monochrome playback check was interrupted"
          } else {
            "Monochrome playback check timed out"
          }
        )
    }
  }

  private fun challengeHtml(): String = MonochromeChallenge.buildHtml(challengeTheme)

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
    // Only attach the Monochrome session to Monochrome-owned HTTPS hosts.
    // Picker responses may point at third-party CDNs that must not see it.
    val host = parsed.host.lowercase()
    if (parsed.scheme != "https" || !(host == "monochrome.st" || host.endsWith(".monochrome.st"))) {
      return rawUrl
    }
    return parsed.newBuilder().setQueryParameter("s", session).build().toString()
  }

  private fun readBoundedBody(response: okhttp3.Response): String {
    val body = response.body ?: return ""
    val source = body.source()
    val buffer = okio.Buffer()
    var total = 0L
    while (true) {
      val read = source.read(buffer, 8192L)
      if (read == -1L) break
      total += read
      if (total > MAX_RESPONSE_BYTES) {
        throw IOException("Monochrome response body too large")
      }
    }
    return buffer.readString(Charsets.UTF_8)
  }

  private fun execute(request: Request): HttpResponse =
    client.newCall(request).execute().use { response ->
      HttpResponse(response.code, readBoundedBody(response))
    }

  private fun dp(metrics: DisplayMetrics, value: Int): Int =
    (value * metrics.density).toInt()

  private fun now(): Long = System.currentTimeMillis()

  private fun nowSeconds(): Long = now() / 1000L
}
