package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SonariumDiagnosticsTest {
  @Test
  fun redactsUrlsAndTokensFromDetail() {
    val redacted = SonariumDiagnostics.redactText(
      "failed https://cdn.example.com/track?token=secret Authorization: Bearer abcdef123456789",
    )

    assertFalse(redacted.contains("secret"))
    assertFalse(redacted.contains("abcdef123456789"))
    assertTrue(redacted.contains("https://cdn.example.com"))
    assertEquals("network timeout", SonariumDiagnostics.redactText("network timeout"))
  }

  @Test
  fun truncatesLongDetails() {
    val redacted = SonariumDiagnostics.redactText("x".repeat(500))

    assertTrue(redacted.endsWith("..."))
    assertTrue(redacted.length <= 403)
  }
}
