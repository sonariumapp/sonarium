package com.sonarium.app.monochrome

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MonochromeChallengeTest {
  @Test
  fun usesAnIsolatedHttpsOrigin() {
    assertTrue(MonochromeChallenge.BASE_URL.startsWith("https://"))
    assertFalse(MonochromeChallenge.BASE_URL.contains("tauri.localhost"))
    assertFalse(MonochromeChallenge.BASE_HOST == "tauri.localhost")
    assertEquals("sonarium-challenge.localhost", MonochromeChallenge.BASE_HOST)
  }

  @Test
  fun rejectsUnsafeThemeColors() {
    assertEquals("#123456", MonochromeChallenge.sanitizeColor(" #123456 ", "#000"))
    assertEquals(
      "#000",
      MonochromeChallenge.sanitizeColor("red; background:url(https://evil)", "#000"),
    )
    assertEquals("#000", MonochromeChallenge.sanitizeColor("", "#000"))
    assertEquals("#000", MonochromeChallenge.sanitizeColor("a".repeat(81), "#000"))
    assertEquals("oklch(0.2 0.02 280)", MonochromeChallenge.sanitizeColor("oklch(0.2 0.02 280)", "#000"))
  }

  @Test
  fun buildsThemedProgressAndRetryPanel() {
    val html = MonochromeChallenge.buildHtml(MonochromeChallenge.defaultTheme)

    assertTrue(html.contains("id=\"progress\""))
    assertTrue(html.contains("id=\"retry\""))
    assertTrue(html.contains("id=\"status\""))
    assertTrue(html.contains("aria-live=\"polite\""))
    assertTrue(html.contains("background: #1d1b1e"))
    assertTrue(html.contains(MonochromeChallenge.URL))
    assertTrue(html.contains("monochrome-challenge"))
    assertTrue(html.contains("The check could not load."))
    assertTrue(html.contains("startCheck"))
    assertTrue(html.contains("if (settled) return;"))
    assertTrue(html.contains("armAttemptTimer"))
    assertTrue(html.contains("setTimeout(failAttempt, 15000)"))
    assertTrue(html.contains("clearAttemptTimer"))
    assertFalse(html.contains("SonariumChallenge.onError"))
  }
}
