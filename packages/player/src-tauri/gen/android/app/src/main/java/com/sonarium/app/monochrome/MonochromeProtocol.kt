/*
 * Monochrome playback protocol helpers.
 *
 * Playback lives on the v2 API: /v2/play/{id} returns a JSON stream
 * descriptor and /v2/report/{rid} records playback telemetry. Keep URL
 * building, response parsing and URL rewriting free of Android types so they
 * can be covered by JVM unit tests.
 */

package com.sonarium.app.monochrome

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject

internal object MonochromeProtocol {
  const val API_ROOT = "https://api.jukebox.work"
  // Music catalog, search and playback currently run through Spectrima while
  // Monochrome's own servers are down. Point MUSIC_ROOT back at API_ROOT once
  // they recover; session support below stays in place for protected hosts.
  const val MUSIC_ROOT = "https://api.spectrima.org/api"
  const val CATALOG_ROOT = "$MUSIC_ROOT/catalog"
  const val SEARCH_TRACKS_PATH = "/catalog/search/tracks"
  const val PLAY_PATH = "/v2/play"
  const val REPORT_PATH = "/v2/report"
  const val QUALITY = "lossless"

  data class PlayDescriptor(
    val streamUrl: String,
    val source: String,
    val rid: String?,
    val format: String?,
    val lossless: Boolean,
    val bitrate: Int?,
    val bitDepth: Int?,
    val sampleRateHz: Int?,
  )

  data class StreamFormat(val container: String, val codec: String?)

  fun encodeId(id: String): String = java.net.URLEncoder.encode(id, "UTF-8")

  fun searchUrl(
    query: String,
    maxResults: Int,
    root: String = MUSIC_ROOT,
  ): String {
    val builder = "$root$SEARCH_TRACKS_PATH".toHttpUrlOrNull()?.newBuilder()
      ?: throw IllegalArgumentException("Invalid Monochrome search query")
    builder.addQueryParameter("q", query.trim())
    builder.addQueryParameter("limit", maxResults.coerceIn(1, 50).toString())
    return builder.build().toString()
  }

  fun playUrl(
    id: String,
    session: String,
    failed: String? = null,
    root: String = MUSIC_ROOT,
  ): String {
    val builder = "$root$PLAY_PATH/${encodeId(id)}".toHttpUrlOrNull()?.newBuilder()
      ?: throw IllegalArgumentException("Invalid Monochrome track id")
    builder.addQueryParameter("q", QUALITY)
    if (session.isNotBlank()) {
      builder.addQueryParameter("s", session)
    }
    if (!failed.isNullOrBlank()) {
      builder.addQueryParameter("failed", failed)
    }
    return builder.build().toString()
  }

  fun reportUrl(rid: String, root: String = MUSIC_ROOT): String {
    val builder = "$root$REPORT_PATH/${encodeId(rid)}".toHttpUrlOrNull()?.newBuilder()
      ?: throw IllegalArgumentException("Invalid Monochrome report id")
    return builder.build().toString()
  }

  private val DESCRIPTOR_KEYS =
    listOf(
      "url",
      "source",
      "format",
      "rid",
      "lossless",
      "quality",
      "bitrate",
      "bit_rate",
      "bitRate",
      "bit_depth",
      "bitDepth",
      "bits_per_sample",
      "bitsPerSample",
      "sample_rate",
      "sampleRate",
      "sample_rate_hz",
    )

  fun parsePlayResponse(body: String, root: String = MUSIC_ROOT): PlayDescriptor? {
    val json = runCatching { JSONObject(body) }.getOrNull() ?: return null
    val values = HashMap<String, Any?>()
    for (key in DESCRIPTOR_KEYS) {
      if (json.has(key) && !json.isNull(key)) values[key] = json.opt(key)
    }
    return parsePlayValues(values, root)
  }

  /** Pure descriptor mapping; kept separate so JVM tests avoid android.jar JSON. */
  fun parsePlayValues(values: Map<String, Any?>, root: String = MUSIC_ROOT): PlayDescriptor? {
    val rawUrl = textValue(values["url"])
    if (rawUrl.isEmpty()) return null
    val source = textValue(values["source"]).ifBlank { "unknown" }
    val format = textValue(values["format"]).lowercase().takeIf { it.isNotBlank() }
    return PlayDescriptor(
      streamUrl = absoluteUrl(rawUrl, root),
      source = source,
      rid = textValue(values["rid"]).takeIf { it.isNotBlank() },
      format = format,
      lossless = parseLossless(values),
      bitrate = firstPositiveInt(values, "bitrate", "bit_rate", "bitRate"),
      bitDepth =
        firstPositiveInt(
          values,
          "bit_depth",
          "bitDepth",
          "bits_per_sample",
          "bitsPerSample",
        ),
      sampleRateHz = firstPositiveInt(values, "sample_rate", "sampleRate", "sample_rate_hz"),
    )
  }

  fun streamFormat(format: String?, lossless: Boolean): StreamFormat {
    val normalized =
      format?.trim()?.lowercase()?.takeIf { it.isNotBlank() }
        ?: if (lossless) "flac" else "m4a"
    val container =
      when (normalized) {
        "mp4", "m4a", "aac" -> "m4a"
        "flac", "mp3", "webm", "ogg" -> normalized
        else -> normalized
      }
    val codec =
      when (container) {
        "flac" -> "flac"
        "m4a" -> "mp4a.40.2"
        "mp3" -> "mp3"
        "webm" -> "opus"
        "ogg" -> "vorbis"
        else -> null
      }
    return StreamFormat(container, codec)
  }

  /** Only Monochrome-owned HTTPS hosts may receive the playback session. */
  fun withSession(rawUrl: String, session: String): String {
    if (session.isBlank()) return rawUrl
    val parsed = rawUrl.toHttpUrlOrNull() ?: return rawUrl
    if (parsed.scheme != "https" || !isProtectedHost(parsed.host)) {
      return rawUrl
    }
    return parsed.newBuilder().setQueryParameter("s", session).build().toString()
  }

  fun isTrackPageUrl(rawUrl: String): Boolean {
    val path = rawUrl.toHttpUrlOrNull()?.encodedPath?.lowercase() ?: return false
    return path.startsWith("/default/track/") || path.startsWith("/track/")
  }

  private fun isProtectedHost(host: String): Boolean {
    val normalized = host.lowercase()
    return normalized == "monochrome.st" ||
      normalized.endsWith(".monochrome.st") ||
      normalized == "jukebox.work" ||
      normalized.endsWith(".jukebox.work")
  }

  private fun absoluteUrl(rawUrl: String, root: String): String {
    if (
      rawUrl.startsWith("https://", ignoreCase = true) ||
        rawUrl.startsWith("http://", ignoreCase = true)
    ) {
      return rawUrl
    }
    if (rawUrl.startsWith("//")) return "https:$rawUrl"
    val base = if (root.endsWith("/")) root else "$root/"
    return base.toHttpUrlOrNull()?.resolve(rawUrl)?.toString() ?: "$root/$rawUrl"
  }

  private fun textValue(value: Any?): String = (value ?: "").toString().trim()

  private fun intValue(value: Any?): Int? =
    when (value) {
      is Number -> value.toInt()
      is String -> value.trim().toIntOrNull()
      else -> null
    }

  private fun parseLossless(values: Map<String, Any?>): Boolean {
    val value = values["lossless"]
    if (value != null) {
      return when (value) {
        is Boolean -> value
        is Number -> value.toInt() != 0
        is String -> {
          val trimmed = value.trim().lowercase()
          trimmed == "true" || trimmed == "1" || trimmed == "lossless"
        }
        else -> true
      }
    }
    return when (textValue(values["quality"]).lowercase()) {
      "lossless", "flac", "hires" -> true
      "high", "low", "lossy" -> false
      else -> true
    }
  }

  private fun firstPositiveInt(values: Map<String, Any?>, vararg keys: String): Int? {
    for (key in keys) {
      val value = intValue(values[key])
      if (value != null && value > 0) return value
    }
    return null
  }
}
