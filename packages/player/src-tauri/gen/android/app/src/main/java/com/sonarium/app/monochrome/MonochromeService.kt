/*
 * Sonarium Monochrome support.
 *
 * Playback currently goes through Spectrima's public API while Monochrome's
 * own servers are down. Protected roots still use a Cloudflare Turnstile
 * session, kept in SharedPreferences and only shown when a stream request
 * rejects the current session with 401.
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
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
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

  private const val API_ROOT = MonochromeProtocol.API_ROOT
  private const val CATALOG_ROOT = MonochromeProtocol.CATALOG_ROOT
  // Covers the challenge page's three load attempts (3 * 8s) plus margin.
  // Once Turnstile becomes interactive the bridge extends the deadline so a
  // user solving the check is never cut off by the load watchdog.
  private const val CHALLENGE_TIMEOUT_MS = 30_000L
  private const val CHALLENGE_INTERACTIVE_TIMEOUT_MS = 90_000L
  private const val SESSION_RENEW_MARGIN_SECONDS = 30L * 60L
  private const val MAX_STREAM_ATTEMPTS = 4
  private const val MAX_RATE_LIMIT_RETRIES = 2
  private const val DEFAULT_RATE_LIMIT_DELAY_MS = 2_000L
  private const val MAX_RETRY_AFTER_SECONDS = 15L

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
      .pingInterval(30, TimeUnit.SECONDS)
      .build()

  private val jsonMediaType = "application/json".toMediaType()
  private val textMediaType = "text/plain".toMediaType()
  private val trackIdRegex =
    Regex("(\\d{17,20}|(?:newapi|fallback2?|default|pooh|senl|x):[\\w-]+)")

  private class TimedEntry<T>(val value: T, val expiresAtMs: Long)
  private class ReportContext(val rid: String, val lossless: Boolean)
  private data class TrackMeta(
    val title: String?,
    val durationSeconds: Double?,
    val album: String?,
    val artists: List<String>,
    val albumArtists: List<String>,
    val uploadDate: String?,
  )
  private data class HttpResponse(
    val code: Int,
    val body: String,
    val retryAfterSeconds: Long? = null,
  )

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
  private val reportIds = LruCache<String, ReportContext>(128)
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

    val url = MonochromeProtocol.searchUrl(cleanQuery, limit)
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

    var session: String? = null
    var refreshed = false
    var rateLimitRetries = 0
    var lastError: String? = null

    for (attempt in 0 until MAX_STREAM_ATTEMPTS) {
      val pickOrError =
        requestPick(id, session.orEmpty(), excluded.lastOrNull())
      if (pickOrError.code == 401) {
        if (!refreshed) {
          refreshed = true
          clearSession(context)
          session = ensureSession(host, force = true)["session"] as? String
          continue
        }
        lastError = "Monochrome session was rejected"
        break
      }
      if (pickOrError.code == 404) {
        throw IllegalStateException("Monochrome has no stream for this track")
      }
      if (pickOrError.code == 429) {
        rateLimitRetries += 1
        lastError = "Monochrome source picker rate limited (429)"
        if (rateLimitRetries > MAX_RATE_LIMIT_RETRIES) {
          break
        }
        val delayMs = rateLimitDelayMs(pickOrError.retryAfterSeconds, rateLimitRetries)
        Log.w(TAG, "Source picker rate limited (429), retrying in ${delayMs}ms")
        sleepQuietly(delayMs)
        continue
      }
      val pick = pickOrError.pick
      if (pick == null) {
        lastError = "Monochrome source picker returned ${pickOrError.code}"
        break
      }

      // The picker occasionally returns a track page instead of media. Catch
      // it from the URL instead of spending a network probe on every resolve;
      // ExoPlayer reports any other bad stream and JS recovery re-resolves it.
      if (MonochromeProtocol.isTrackPageUrl(pick.streamUrl)) {
        Log.w(TAG, "Picker returned a track page, not audio; excluding ${pick.source}")
        excluded.add(pick.rid ?: pick.source)
        lastError = "Monochrome source ${pick.source} did not serve audio"
        if (attempt == MAX_STREAM_ATTEMPTS - 1) break
        continue
      }

      val playableUrl =
        session?.let { MonochromeProtocol.withSession(pick.streamUrl, it) }
          ?: pick.streamUrl
      val streamFormat = MonochromeProtocol.streamFormat(pick.format, pick.lossless)
      pick.rid?.let { reportIds.put(id, ReportContext(it, pick.lossless)) }
      Log.i(
        TAG,
        "Resolved source=${pick.source} format=${pick.format ?: streamFormat.container} " +
          "lossless=${pick.lossless}",
      )
      return mapOf(
        "stream_url" to playableUrl,
        "duration" to null,
        "title" to null,
        "container" to streamFormat.container,
        "codec" to streamFormat.codec,
        "album" to null,
        "artists" to emptyList<String>(),
        "album_artists" to emptyList<String>(),
        "upload_date" to null,
        "source" to pick.source,
        "rid" to pick.rid,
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
    val pick: MonochromeProtocol.PlayDescriptor?,
    val retryAfterSeconds: Long? = null,
  )

  private fun requestPick(
    id: String,
    session: String,
    failed: String?,
  ): PickResult {
    val url = MonochromeProtocol.playUrl(id, session, failed)
    val response = execute(Request.Builder().url(url).get().build())
    if (response.code == 401 || response.code == 404) {
      return PickResult(response.code, null, response.retryAfterSeconds)
    }
    if (response.code !in 200..299) {
      Log.w(TAG, "Source picker returned ${response.code}")
      return PickResult(response.code, null, response.retryAfterSeconds)
    }

    val pick = MonochromeProtocol.parsePlayResponse(response.body)
      ?: return PickResult(response.code, null, response.retryAfterSeconds)
    return PickResult(response.code, pick, response.retryAfterSeconds)
  }

  // ---------------------------------------------------------------------------
  // Report
  // ---------------------------------------------------------------------------

  fun report(context: Context, trackId: String, source: String, ok: Boolean): Boolean {
    val id = runCatching { normalizeTrackId(trackId, null) }.getOrNull() ?: return false
    val cleanSource = source.trim()
    val reportContext = reportIds.get(id)
    if (reportContext == null) {
      Log.w(TAG, "No playback report id for source=$cleanSource")
      return false
    }
    val url =
      runCatching { MonochromeProtocol.reportUrl(reportContext.rid) }.getOrNull()
        ?: return false
    val body =
      JSONObject()
        .put("ok", ok)
        .put("ms", 0)
        .put("lossless", reportContext.lossless)
        .toString()

    return try {
      val response =
        execute(
          Request.Builder()
            .url(url)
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
    val deadline = AtomicLong(SystemClock.elapsedRealtime() + CHALLENGE_TIMEOUT_MS)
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
              if (!cleaned.get() && token.isNotBlank()) {
                results.offer(ChallengeOutcome.Token(token))
              }
            }

            @JavascriptInterface
            fun onError(message: String) {
              if (!cleaned.get()) {
                results.offer(ChallengeOutcome.Failure(message.ifBlank { "challenge error" }))
              }
            }

            @JavascriptInterface
            fun onCancel() {
              if (!cleaned.get()) {
                results.offer(ChallengeOutcome.Cancelled)
                mainHandler.post { closeAndCleanup() }
              }
            }

            @JavascriptInterface
            fun onInteractive() {
              // Turnstile is waiting for the user (or the retry panel is
              // visible). Extend the deadline without shortening an existing
              // extension.
              if (cleaned.get()) return
              val extended = SystemClock.elapsedRealtime() + CHALLENGE_INTERACTIVE_TIMEOUT_MS
              deadline.updateAndGet { current -> if (extended > current) extended else current }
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

    var outcome: ChallengeOutcome? = null
    var interrupted = false
    try {
      while (outcome == null) {
        if (host.isFinishing || host.isDestroyed || !MainActivity.isResumed) {
          outcome = ChallengeOutcome.Failure("Monochrome playback check was interrupted")
          break
        }
        val remaining = deadline.get() - SystemClock.elapsedRealtime()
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

  private fun encodeId(id: String): String = MonochromeProtocol.encodeId(id)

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
      HttpResponse(response.code, readBoundedBody(response), parseRetryAfterSeconds(response))
    }

  private fun parseRetryAfterSeconds(response: okhttp3.Response): Long? {
    val raw = response.header("Retry-After")?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val seconds = raw.toLongOrNull()
    if (seconds != null) {
      return seconds.coerceIn(0, MAX_RETRY_AFTER_SECONDS)
    }
    val date = runCatching {
      java.time.ZonedDateTime.parse(raw, java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME)
        .toEpochSecond()
    }.getOrNull() ?: return null
    val delta = date - nowSeconds()
    return delta.coerceIn(0, MAX_RETRY_AFTER_SECONDS)
  }

  private fun dp(metrics: DisplayMetrics, value: Int): Int =
    (value * metrics.density).toInt()

  private fun now(): Long = System.currentTimeMillis()

  private fun nowSeconds(): Long = now() / 1000L

  private fun rateLimitDelayMs(retryAfterSeconds: Long?, attempt: Int): Long {
    val fromHeader = retryAfterSeconds?.let { (it.coerceIn(1, MAX_RETRY_AFTER_SECONDS)) * 1000L }
    if (fromHeader != null) {
      return fromHeader
    }
    val factor = 1L shl (attempt - 1).coerceIn(0, 3)
    return (DEFAULT_RATE_LIMIT_DELAY_MS * factor).coerceAtMost(MAX_RETRY_AFTER_SECONDS * 1000L)
  }

  private fun sleepQuietly(delayMs: Long) {
    try {
      Thread.sleep(delayMs.coerceAtLeast(0L))
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }
}
