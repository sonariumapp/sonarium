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
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import org.schabi.newpipe.extractor.MediaFormat
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.linkhandler.SearchQueryHandler
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.services.youtube.extractors.YoutubeSearchExtractor
import org.schabi.newpipe.extractor.services.youtube.extractors.YoutubeStreamExtractor
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeStreamLinkHandlerFactory
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.AudioTrackType
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import com.sonarium.app.youtube.potoken.PoTokenProviderImpl

/**
 * NewPipe Extractor facade used by the Tauri plugin.
 *
 * The extractor is initialized once per process. All methods are blocking and
 * are expected to run on the plugin's background executor.
 */
object YoutubeService {
  private const val TAG = "SonariumYoutube"
  private val uploadDateFormatter =
    DateTimeFormatter.ofPattern("yyyyMMdd").withZone(ZoneOffset.UTC)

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

    // The current extractor wires poTokens internally for clients that need
    // them. Keep the provider installed so future extractor versions use it,
    // and so we can generate tokens explicitly if needed.
    PoTokenProviderImpl.init(appContext)
    YoutubeStreamExtractor.setPoTokenProvider(PoTokenProviderImpl)

    initialized = true
    Log.i(TAG, "NewPipe Extractor initialized")
  }

  fun search(context: Context, query: String, maxResults: Int): List<Map<String, Any?>> {
    ensureInitialized(context)
    val limit = maxResults.coerceIn(1, 50)

    val queryHandler =
      SearchQueryHandler(
        "",
        "",
        query,
        emptyList(),
        "",
      )

    val extractor =
      ServiceList.YouTube.getSearchExtractor(queryHandler) as YoutubeSearchExtractor
    extractor.fetchPage()

    return extractor.initialPage.items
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
  }

  fun getStream(
    context: Context,
    url: String?,
    videoId: String?,
  ): Map<String, Any?> {
    ensureInitialized(context)

    val target = normalizeStreamUrl(url, videoId)
    Log.i(TAG, "Resolving stream for $target")

    val extractor =
      ServiceList.YouTube.getStreamExtractor(target) as YoutubeStreamExtractor
    extractor.fetchPage()

    val audio =
      selectBestAudio(extractor.audioStreams)
        ?: throw IllegalStateException("NewPipe returned no playable audio stream")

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
        ?: MediaFormat.getSuffixById(audio.formatId).takeIf { it.isNotBlank() }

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
      "Resolved '${title ?: target}' container=$container codec=$codec duration=$duration",
    )

    return mapOf(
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

  private fun codecTier(stream: AudioStream): Int {
    val mime = stream.format?.mimeType.orEmpty().lowercase()
    val codec = stream.itagItem?.codec.orEmpty().lowercase()
    return when {
      mime.contains("audio/mp4") || codec.startsWith("mp4a") -> 2
      mime.contains("audio/webm") || codec.contains("opus") -> 1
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
      return trimmed.removePrefix("yt:").trim().takeIf { it.isNotBlank() }
    }

    val fromQuery = Regex("[?&]v=([A-Za-z0-9_-]{11})").find(trimmed)?.groupValues?.get(1)
    if (fromQuery != null) return fromQuery

    val fromShortUrl = Regex("youtu\\.be/([A-Za-z0-9_-]{11})")
      .find(trimmed)
      ?.groupValues
      ?.get(1)
    if (fromShortUrl != null) return fromShortUrl

    if (Regex("^[A-Za-z0-9_-]{11}$").matches(trimmed)) {
      return trimmed
    }

    // Let NewPipe's own link handler try for unusual watch URLs.
    return runCatching {
      YoutubeStreamLinkHandlerFactory.getInstance().getId(trimmed)
    }.getOrNull()
  }
}
