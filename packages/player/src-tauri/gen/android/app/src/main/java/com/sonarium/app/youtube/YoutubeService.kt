/*
 * Sonarium YouTube support, built on NewPipe Extractor.
 *
 * NewPipe Extractor is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by the
 * Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version.
 */

package com.sonarium.app.youtube

import android.content.Context
import android.util.Log
import android.util.LruCache
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import org.schabi.newpipe.extractor.MediaFormat
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.services.youtube.extractors.YoutubePlaylistExtractor
import org.schabi.newpipe.extractor.services.youtube.extractors.YoutubeSearchExtractor
import org.schabi.newpipe.extractor.services.youtube.extractors.YoutubeStreamExtractor
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeStreamLinkHandlerFactory
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.AudioTrackType
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType

/**
 * NewPipe Extractor facade used by the Tauri plugin.
 *
 * The extractor is initialized once per process. All methods are blocking and
 * are expected to run on the plugin's background executor.
 */
object YoutubeService {
  private const val TAG = "SonariumYoutube"

  private const val SEARCH_TTL_MS = 5 * 60 * 1000L
  private const val STREAM_TTL_MS = 60 * 1000L
  private const val SEARCH_CACHE_SIZE = 32
  private const val STREAM_CACHE_SIZE = 64

  private val uploadDateFormatter =
    DateTimeFormatter.ofPattern("yyyyMMdd").withZone(ZoneOffset.UTC)
  private val videoIdRegex = Regex("^[A-Za-z0-9_-]{11}$")

  private class TimedEntry<T>(val value: T, val expiresAtMs: Long)

  // Both caches are access-ordered and internally synchronized by LruCache.
  private val searchCache =
    LruCache<String, TimedEntry<List<Map<String, Any?>>>>(SEARCH_CACHE_SIZE)
  private val streamCache =
    LruCache<String, TimedEntry<Map<String, Any?>>>(STREAM_CACHE_SIZE)

  fun clearCaches() {
    searchCache.evictAll()
    streamCache.evictAll()
  }

  @Volatile private var initialized = false

  @Synchronized
  fun ensureInitialized(context: Context) {
    if (initialized) return
    val appContext = context.applicationContext

    NewPipe.init(
      SonariumYoutubeDownloader.getInstance(appContext),
      Localization.DEFAULT,
      ContentCountry.DEFAULT,
    )

    initialized = true
    Log.i(TAG, "NewPipe Extractor initialized")
  }

  fun search(context: Context, query: String, maxResults: Int): List<Map<String, Any?>> {
    ensureInitialized(context)
    val limit = maxResults.coerceIn(1, 50)
    val cacheKey = "$query|$limit"

    searchCache.readFresh(cacheKey)?.let { cached ->
      Log.i(TAG, "Search cache hit (limit=$limit)")
      return cached
    }

    val queryHandler =
      ServiceList.YouTube.getSearchQHFactory().fromQuery(query, emptyList(), "")

    val extractor =
      ServiceList.YouTube.getSearchExtractor(queryHandler) as YoutubeSearchExtractor
    extractor.fetchPage()

    val results = extractor.initialPage.items
      .filterIsInstance<StreamInfoItem>()
      .asSequence()
      .mapNotNull { item ->
        val id = extractVideoId(item.url) ?: return@mapNotNull null
        val thumbnail =
          item.thumbnails.maxByOrNull { if (it.height > 0) it.height else 0 }?.url
        mapOf(
          "id" to id,
          "title" to item.name,
          "duration" to item.duration.takeIf { it > 0 }?.toDouble(),
          "thumbnail" to thumbnail,
          "channel" to item.uploaderName?.takeIf { it.isNotBlank() },
        )
      }
      .take(limit)
      .toList()

    searchCache.put(cacheKey, TimedEntry(results, now() + SEARCH_TTL_MS))
    return results
  }

  fun getStream(
    context: Context,
    url: String?,
    videoId: String?,
  ): Map<String, Any?> {
    ensureInitialized(context)

    val target = normalizeStreamUrl(url, videoId)
    val cacheKey = extractVideoId(target)?.let { "id:$it" } ?: "url:$target"

    streamCache.readFresh(cacheKey)?.let { cached ->
      Log.i(TAG, "Stream cache hit for $cacheKey")
      return cached
    }

    Log.i(TAG, "Resolving stream for $cacheKey")

    val extractor =
      ServiceList.YouTube.getStreamExtractor(target) as YoutubeStreamExtractor
    extractor.fetchPage()

    // NewPipe exposes live streams as DASH/OTF manifests, which have no direct
    // audio URL. Report a precise error so the JS layer can fall back to the
    // Rust/InnerTube path instead of a generic "no audio stream".
    if (isLiveStreamType(extractor.streamType)) {
      throw IllegalStateException("Live streams are not supported by the NewPipe path")
    }

    val audioStreams = runCatching { extractor.audioStreams }.getOrElse { emptyList() }
    val audio =
      selectBestAudio(audioStreams)
        ?: throw IllegalStateException(
          if (audioStreams.isNotEmpty()) {
            "This stream only has segmented DASH audio, which is not supported"
          } else {
            "NewPipe returned no playable audio stream"
          },
        )

    val streamUrl = audio.content
    if (streamUrl.isBlank()) {
      throw IllegalStateException("NewPipe returned an empty audio stream URL")
    }

    val mime = audio.format?.mimeType.orEmpty()
    val container =
      audio.format?.suffix?.takeIf { it.isNotBlank() }
        ?: if (mime.contains("webm")) "webm" else "m4a"
    val codec =
      audio.itagItem?.codec?.takeIf { it.isNotBlank() }
        ?: audio.format?.name?.takeIf { it.isNotBlank() }
        ?: runCatching { MediaFormat.getSuffixById(audio.formatId) }
          .getOrNull()
          ?.takeIf { it.isNotBlank() }

    val title = runCatching { extractor.name }.getOrNull()?.takeIf { it.isNotBlank() }
    val duration =
      runCatching { extractor.length }
        .getOrNull()
        ?.takeIf { it > 0 }
        ?.toDouble()
    val uploader = runCatching { extractor.uploaderName }.getOrNull()?.takeIf { it.isNotBlank() }
    val uploadDate =
      runCatching { extractor.uploadDate?.instant }.getOrNull()?.let {
        uploadDateFormatter.format(it)
      }

    Log.i(
      TAG,
      "Resolved stream container=$container codec=$codec duration=$duration",
    )

    val info =
      mapOf(
        "stream_url" to streamUrl,
        "duration" to duration,
        "title" to title,
        "container" to container,
        "codec" to codec,
        "album" to null,
        "artists" to listOfNotNull(uploader),
        "album_artists" to emptyList<String>(),
        "upload_date" to uploadDate,
      )

    // Only successful resolutions are cached; failures always retry.
    streamCache.put(cacheKey, TimedEntry(info, now() + STREAM_TTL_MS))
    return info
  }

  fun getPlaylist(context: Context, url: String): Map<String, Any?> {
    ensureInitialized(context)

    val target = url.trim().takeIf { it.isNotBlank() }
      ?: throw IllegalArgumentException("Playlist url must be provided")
    Log.i(TAG, "Resolving playlist")

    val extractor =
      ServiceList.YouTube.getPlaylistExtractor(target) as YoutubePlaylistExtractor
    extractor.fetchPage()

    val entries = extractor.initialPage.items
      .filterIsInstance<StreamInfoItem>()
      .mapNotNull { item ->
        val id = extractVideoId(item.url) ?: return@mapNotNull null
        val thumbnails = item.thumbnails.map { image ->
          mapOf(
            "url" to image.url,
            "width" to image.width.takeIf { it > 0 },
            "height" to image.height.takeIf { it > 0 },
          )
        }
        mapOf(
          "id" to id,
          "title" to item.name,
          "duration" to item.duration.takeIf { it > 0 }?.toDouble(),
          "thumbnails" to thumbnails,
          "channel" to item.uploaderName?.takeIf { it.isNotBlank() },
        )
      }

    val id =
      runCatching { extractor.id }.getOrNull()?.takeIf { it.isNotBlank() }
        ?: playlistIdFromUrl(target)
        ?: target
    val title =
      runCatching { extractor.name }.getOrNull()?.takeIf { it.isNotBlank() }
        ?: "Playlist"

    Log.i(TAG, "Resolved playlist ($id) with ${entries.size} entries")

    return mapOf(
      "id" to id,
      "title" to title,
      "entries" to entries,
    )
  }

  private fun selectBestAudio(streams: List<AudioStream>): AudioStream? {
    return streams
      .asSequence()
      .filter { it.isUrl && it.content.isNotBlank() }
      .filterNot { stream ->
        val signature =
          (stream.format?.mimeType.orEmpty() + " " + stream.itagItem?.codec.orEmpty())
            .lowercase()
        isUnsupportedSurroundCodec(signature)
      }
      .maxWithOrNull(
        compareBy<AudioStream> { codecTier(it) }
          .thenBy { stereoRank(it) }
          .thenBy { originalTrackRank(it) }
          .thenBy { it.averageBitrate }
      )
  }

  private fun isLiveStreamType(streamType: StreamType): Boolean {
    return streamType == StreamType.LIVE_STREAM ||
      streamType == StreamType.AUDIO_LIVE_STREAM ||
      streamType == StreamType.POST_LIVE_STREAM ||
      streamType == StreamType.POST_LIVE_AUDIO_STREAM
  }

  private fun codecTier(stream: AudioStream): Int {
    val mime = stream.format?.mimeType.orEmpty().lowercase()
    val codec = (stream.itagItem?.codec ?: stream.codec).orEmpty().lowercase()
    return when {
      // YouTube's Opus stream is ~160 kbps vs ~128 kbps for AAC at the same
      // source. Media3 handles WebM/Opus; AAC remains the fallback.
      mime.contains("audio/webm") || codec.contains("opus") -> 2
      mime.contains("audio/mp4") || codec.startsWith("mp4a") -> 1
      else -> 0
    }
  }

  private fun stereoRank(stream: AudioStream): Int {
    val channels = stream.itagItem?.audioChannels ?: 0
    return if (channels in 1..2) 1 else 0
  }

  private fun originalTrackRank(stream: AudioStream): Int {
    return if (stream.audioTrackType == AudioTrackType.DUBBED) 0 else 1
  }

  private fun isUnsupportedSurroundCodec(signature: String): Boolean {
    return signature.contains("ec-3") ||
      signature.contains("ac-3") ||
      signature.contains("dtse") ||
      signature.contains("dtsx") ||
      signature.contains("iamf") ||
      signature.contains("mp4a.40.42")
  }

  private fun normalizeStreamUrl(url: String?, videoId: String?): String {
    val raw = url?.takeIf { it.isNotBlank() } ?: videoId?.takeIf { it.isNotBlank() }
      ?: throw IllegalArgumentException("Either url or videoId must be provided")

    val id = extractVideoId(raw)
    if (id != null) {
      return "https://www.youtube.com/watch?v=$id"
    }

    return if (raw.startsWith("http://") || raw.startsWith("https://")) {
      raw.trim()
    } else {
      "https://www.youtube.com/watch?v=${raw.trim()}"
    }
  }

  private fun extractVideoId(input: String): String? {
    val trimmed = input.trim()
    if (trimmed.startsWith("yt:")) {
      return trimmed.removePrefix("yt:").trim().takeIf { videoIdRegex.matches(it) }
    }

    val fromQuery = Regex("[?&]v=([A-Za-z0-9_-]{11})").find(trimmed)?.groupValues?.get(1)
    if (fromQuery != null) return fromQuery

    val fromShortUrl = Regex("youtu\\.be/([A-Za-z0-9_-]{11})")
      .find(trimmed)
      ?.groupValues
      ?.get(1)
    if (fromShortUrl != null) return fromShortUrl

    if (videoIdRegex.matches(trimmed)) {
      return trimmed
    }

    // Let NewPipe's own link handler try for unusual watch URLs.
    return runCatching {
      YoutubeStreamLinkHandlerFactory.getInstance().getId(trimmed)
    }.getOrNull()
  }

  private fun playlistIdFromUrl(url: String): String? {
    Regex("[?&]list=([A-Za-z0-9_-]+)")
      .find(url)
      ?.groupValues
      ?.get(1)
      ?.let { return it }
    return null
  }

  private fun now(): Long = System.currentTimeMillis()

  private fun <T> LruCache<String, TimedEntry<T>>.readFresh(key: String): T? {
    val entry = get(key) ?: return null
    if (entry.expiresAtMs <= now()) {
      remove(key)
      return null
    }
    return entry.value
  }
}
