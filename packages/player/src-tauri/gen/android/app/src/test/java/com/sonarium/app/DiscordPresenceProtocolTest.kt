package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiscordPresenceProtocolTest {
  @Test
  fun parsesUnsignedSnowflakeApplicationIdsAndFallsBackWhenInvalid() {
    assertEquals(
      DiscordPresenceProtocol.DEFAULT_APPLICATION_ID,
      DiscordPresenceProtocol.parseApplicationId(null),
    )
    assertEquals(
      DiscordPresenceProtocol.DEFAULT_APPLICATION_ID,
      DiscordPresenceProtocol.parseApplicationId("123"),
    )
    assertEquals(
      DiscordPresenceProtocol.DEFAULT_APPLICATION_ID,
      DiscordPresenceProtocol.parseApplicationId("18446744073709551616"),
    )
    assertEquals(
      12345678901234567L,
      DiscordPresenceProtocol.parseApplicationId(" 12345678901234567 "),
    )
    val maxUnsigned = DiscordPresenceProtocol.parseApplicationId("18446744073709551615")
    assertEquals("18446744073709551615", DiscordPresenceProtocol.formatApplicationId(maxUnsigned))
    assertEquals(
      "1038970224050962582",
      DiscordPresenceProtocol.formatApplicationId(
        DiscordPresenceProtocol.DEFAULT_APPLICATION_ID,
      ),
    )
  }

  @Test
  fun compactsLongFieldsWithEllipsisAndKeepsCodePointsIntact() {
    val long = "x".repeat(200)
    assertEquals(128, DiscordPresenceProtocol.compactText(long, 128).length)
    assertTrue(DiscordPresenceProtocol.compactText(long, 128).endsWith("…"))
    assertEquals("a b c", DiscordPresenceProtocol.compactText("  a\n\tb  c  ", 64))
    val emoji = "🎵".repeat(40)
    val fitted = DiscordPresenceProtocol.compactText(emoji, 32)
    assertEquals(32, fitted.codePointCount(0, fitted.length))
    assertTrue(fitted.endsWith("…"))
  }

  @Test
  fun validatesLinkUrlsAndRejectsControlCharacters() {
    val longUrl = "https://example.com/" + "a".repeat(300)
    assertTrue(DiscordPresenceProtocol.isHttpUrl("https://musicbrainz.org/search?query=release&type=release", 256))
    assertFalse(DiscordPresenceProtocol.isHttpUrl(longUrl, 256))
    assertTrue(DiscordPresenceProtocol.isHttpUrl(longUrl, 512))
    assertFalse(DiscordPresenceProtocol.isHttpUrl("javascript:alert(1)", 256))
    assertFalse(DiscordPresenceProtocol.isHttpUrl("https://example.com/a\u0000b", 256))
    assertFalse(DiscordPresenceProtocol.isHttpUrl("https://example.com/a b", 256))
  }

  @Test
  fun retryDelaysStayResponsiveAndBounded() {
    assertEquals(1_000L, DiscordPresenceProtocol.retryDelayMs(0))
    assertEquals(2_000L, DiscordPresenceProtocol.retryDelayMs(1))
    assertEquals(4_000L, DiscordPresenceProtocol.retryDelayMs(2))
    assertEquals(5_000L, DiscordPresenceProtocol.retryDelayMs(3))
    assertEquals(5_000L, DiscordPresenceProtocol.retryDelayMs(99))
  }

  @Test
  fun convertsPositiveUnixSecondsToMilliseconds() {
    assertNull(DiscordPresenceProtocol.secondsToMillis(0L))
    assertNull(DiscordPresenceProtocol.secondsToMillis(-10L))
    assertNull(DiscordPresenceProtocol.secondsToMillis(Long.MAX_VALUE / 1_000L + 1L))
    assertEquals(1_700_000_000_000L, DiscordPresenceProtocol.secondsToMillis(1_700_000_000L))
  }

  @Test
  fun truncatesByCodePointsAndValidatesHttpUrls() {
    val emoji = "🎵".repeat(130)
    val truncated = DiscordPresenceProtocol.truncateCodePoints(emoji, 128)
    assertEquals(128, truncated.codePointCount(0, truncated.length))
    assertEquals("🎵".repeat(128), truncated)

    assertTrue(DiscordPresenceProtocol.isHttpUrl("https://example.com/a"))
    assertTrue(DiscordPresenceProtocol.isHttpUrl("HTTP://example.com/a"))
    assertFalse(DiscordPresenceProtocol.isHttpUrl("ftp://example.com/a"))
    assertFalse(DiscordPresenceProtocol.isHttpUrl("https://"))
    assertFalse(DiscordPresenceProtocol.isHttpUrl("https://example.com/a b"))
  }
}
