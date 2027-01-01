package com.sonarium.app.monochrome

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MonochromeProtocolTest {
  @Test
  fun buildsCurrentPlaybackAndReportRoutes() {
    val play =
      MonochromeProtocol.playUrl(
        id = "155142491052445696",
        session = "session-token",
        failed = "rid-1",
      )
    assertEquals(
      "https://api.spectrima.org/api/v2/play/155142491052445696" +
        "?q=lossless&s=session-token&failed=rid-1",
      play,
    )
    assertTrue(play.startsWith("https://api.spectrima.org/api/v2/play/"))

    assertEquals(
      "https://api.spectrima.org/api/v2/report/rid-1",
      MonochromeProtocol.reportUrl("rid-1"),
    )
    assertEquals(
      "https://api.spectrima.org/api/v2/play/x%3Aabc_DEF-123?q=lossless",
      MonochromeProtocol.playUrl("x:abc_DEF-123", session = ""),
    )
    assertEquals(
      "https://api.spectrima.org/api/catalog/search/tracks?q=linkin%20park&limit=12",
      MonochromeProtocol.searchUrl(" linkin park ", 12),
    )
  }

  @Test
  fun parsesPlayDescriptorWithQualityAndFormatFields() {
    val descriptor =
      MonochromeProtocol.parsePlayValues(
        mapOf(
          "url" to "https://api.jukebox.work/v2/stream/abc",
          "source" to "qobuz",
          "rid" to "rid-42",
          "quality" to "lossless",
          "format" to "FLAC",
          "bitrate" to 1411,
          "bit_depth" to 24,
          "sample_rate" to 96000,
        ),
      )
    assertNotNull(descriptor)
    descriptor!!
    assertEquals("https://api.jukebox.work/v2/stream/abc", descriptor.streamUrl)
    assertEquals("qobuz", descriptor.source)
    assertEquals("rid-42", descriptor.rid)
    assertEquals("flac", descriptor.format)
    assertTrue(descriptor.lossless)
    assertEquals(1411, descriptor.bitrate)
    assertEquals(24, descriptor.bitDepth)
    assertEquals(96000, descriptor.sampleRateHz)
  }

  @Test
  fun parsesLossyRepliesAndRelativeUrls() {
    val descriptor =
      MonochromeProtocol.parsePlayValues(
        mapOf(
          "url" to "/v2/stream/abc",
          "lossless" to false,
          "quality" to "high",
          "bitsPerSample" to 16,
          "sampleRate" to 44100,
        ),
      )
    assertNotNull(descriptor)
    descriptor!!
    assertEquals("https://api.spectrima.org/v2/stream/abc", descriptor.streamUrl)
    assertEquals("unknown", descriptor.source)
    assertNull(descriptor.rid)
    assertNull(descriptor.format)
    assertFalse(descriptor.lossless)
    assertEquals(16, descriptor.bitDepth)
    assertEquals(44100, descriptor.sampleRateHz)

    assertNull(MonochromeProtocol.parsePlayValues(mapOf("source" to "qobuz")))
    assertNull(MonochromeProtocol.parsePlayValues(emptyMap()))
  }

  @Test
  fun resolvesSpectrimasRootRelativeMediaPathWithoutDoublingApi() {
    val descriptor =
      MonochromeProtocol.parsePlayValues(
        mapOf(
          "url" to "/api/media/audio/t1",
          "rid" to "r1",
          "quality" to "lossless",
          "lossless" to true,
          "format" to "flac",
          "bitrate" to 1992,
          "codec" to "flac",
          "source" to "Bromine",
        ),
      )
    assertNotNull(descriptor)
    descriptor!!
    assertEquals(
      "https://api.spectrima.org/api/media/audio/t1",
      descriptor.streamUrl,
    )
    assertEquals("Bromine", descriptor.source)
    assertEquals("r1", descriptor.rid)
    assertTrue(descriptor.lossless)
    assertEquals(1992, descriptor.bitrate)
  }

  @Test
  fun mapsContainerAndCodecToProviderValues() {
    assertEquals(
      MonochromeProtocol.StreamFormat("flac", "flac"),
      MonochromeProtocol.streamFormat("flac", true),
    )
    assertEquals(
      MonochromeProtocol.StreamFormat("flac", "flac"),
      MonochromeProtocol.streamFormat(null, true),
    )
    assertEquals(
      MonochromeProtocol.StreamFormat("m4a", "mp4a.40.2"),
      MonochromeProtocol.streamFormat("mp4", false),
    )
    assertEquals(
      MonochromeProtocol.StreamFormat("m4a", "mp4a.40.2"),
      MonochromeProtocol.streamFormat(null, false),
    )
    assertEquals(
      MonochromeProtocol.StreamFormat("webm", "opus"),
      MonochromeProtocol.streamFormat("webm", false),
    )
  }

  @Test
  fun attachesSessionOnlyToProtectedHttpsHosts() {
    assertEquals(
      "https://api.jukebox.work/v2/stream/abc?x=1&s=session",
      MonochromeProtocol.withSession(
        "https://api.jukebox.work/v2/stream/abc?x=1",
        "session",
      ),
    )
    assertEquals(
      "https://apiv2.monochrome.st/listen/1?s=session",
      MonochromeProtocol.withSession(
        "https://apiv2.monochrome.st/listen/1",
        "session",
      ),
    )
    assertEquals(
      "https://cdn.example/audio.flac",
      MonochromeProtocol.withSession("https://cdn.example/audio.flac", "session"),
    )
    assertEquals(
      "http://apiv2.monochrome.st/listen/1",
      MonochromeProtocol.withSession("http://apiv2.monochrome.st/listen/1", "session"),
    )
    assertEquals(
      "https://api.jukebox.work/v2/stream/abc",
      MonochromeProtocol.withSession("https://api.jukebox.work/v2/stream/abc", ""),
    )
    assertEquals(
      "https://api.spectrima.org/api/media/audio/t1",
      MonochromeProtocol.withSession(
        "https://api.spectrima.org/api/media/audio/t1",
        "session",
      ),
    )
  }

  @Test
  fun detectsTrackPagesButNotPlaybackUrls() {
    assertTrue(
      MonochromeProtocol.isTrackPageUrl(
        "https://apiv2.monochrome.st/default/track/155142491052445696",
      ),
    )
    assertTrue(
      MonochromeProtocol.isTrackPageUrl("https://monochrome.st/track/155142491052445696"),
    )
    assertFalse(
      MonochromeProtocol.isTrackPageUrl(
        "https://api.jukebox.work/v2/play/155142491052445696?q=lossless&s=session",
      ),
    )
    assertFalse(
      MonochromeProtocol.isTrackPageUrl(
        "https://api.jukebox.work/v2/stream/155142491052445696",
      ),
    )
    assertFalse(
      MonochromeProtocol.isTrackPageUrl(
        "https://api.spectrima.org/api/media/audio/t1",
      ),
    )
  }
}
