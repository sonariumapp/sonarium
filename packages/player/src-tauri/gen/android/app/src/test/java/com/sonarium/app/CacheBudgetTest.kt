package com.sonarium.app

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CacheBudgetTest {
  @Test
  fun countsNestedFilesAndSkipsMissingRoots() {
    val root = Files.createTempDirectory("cache-budget-size").toFile()
    try {
      val nested = File(root, "a/b").apply { mkdirs() }
      File(root, "one.bin").writeBytes(ByteArray(10))
      File(nested, "two.bin").writeBytes(ByteArray(25))
      assertEquals(35L, CacheBudget.sizeBytes(root))
      assertEquals(0L, CacheBudget.sizeBytes(File(root, "missing")))
    } finally {
      root.deleteRecursively()
    }
  }

  @Test
  fun trimsOldestFilesUntilUnderBudget() {
    val root = Files.createTempDirectory("cache-budget-trim").toFile()
    try {
      val dir = File(root, "http").apply { mkdirs() }
      val oldest = File(dir, "old.bin").apply { writeBytes(ByteArray(60)) }
      val middle = File(dir, "mid.bin").apply { writeBytes(ByteArray(60)) }
      val newest = File(dir, "new.bin").apply { writeBytes(ByteArray(60)) }
      oldest.setLastModified(1_000L)
      middle.setLastModified(2_000L)
      newest.setLastModified(3_000L)

      val freed = CacheBudget.trimToBudget(root, 120L)

      assertEquals(60L, freed)
      assertTrue(!oldest.exists())
      assertTrue(middle.exists())
      assertTrue(newest.exists())
      assertTrue(CacheBudget.sizeBytes(root) <= 120L)
    } finally {
      root.deleteRecursively()
    }
  }

  @Test
  fun leavesCacheAloneWhenAlreadyUnderBudget() {
    val root = Files.createTempDirectory("cache-budget-small").toFile()
    try {
      val file = File(root, "cover.jpg").apply { writeBytes(ByteArray(20)) }
      assertEquals(0L, CacheBudget.trimToBudget(root, 64L))
      assertTrue(file.exists())
    } finally {
      root.deleteRecursively()
    }
  }
}
