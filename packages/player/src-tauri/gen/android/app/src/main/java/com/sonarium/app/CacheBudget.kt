package com.sonarium.app

import java.io.File
import java.nio.file.Files

/**
 * Pure filesystem helpers for the cache size budget. Kept free of Android
 * imports so the eviction behaviour is covered by plain JVM unit tests.
 */
object CacheBudget {
  const val DEFAULT_BUDGET_BYTES = 64L * 1024L * 1024L
  const val LOW_STORAGE_BUDGET_BYTES = 16L * 1024L * 1024L
  const val LOW_STORAGE_FREE_BYTES = 256L * 1024L * 1024L

  fun sizeBytes(root: File?): Long {
    if (root == null || !root.exists()) return 0L
    return try {
      if (Files.isSymbolicLink(root.toPath())) return 0L
      if (root.isFile) return root.length().coerceAtLeast(0L)
      if (!root.isDirectory) return 0L
      root.listFiles()?.sumOf { sizeBytes(it) } ?: 0L
    } catch (_: Throwable) {
      0L
    }
  }

  private data class CacheEntry(
    val file: File,
    val lastModified: Long,
    val path: String,
  )

  fun regularFilesOldestFirst(root: File?): List<File> {
    if (root == null || !root.exists()) return emptyList()
    val entries = ArrayList<CacheEntry>()
    fun walk(current: File) {
      val children = try {
        current.listFiles()
      } catch (_: Throwable) {
        null
      } ?: return
      for (child in children) {
        try {
          if (Files.isSymbolicLink(child.toPath())) continue
          if (child.isDirectory) {
            walk(child)
          } else if (child.isFile) {
            // Snapshot the key before sorting: the cache directory is live and
            // a concurrent write must not change mtimes mid-sort (TimSort can
            // throw "Comparison method violates its general contract").
            entries.add(
              CacheEntry(
                child,
                child.lastModified(),
                child.absolutePath,
              ),
            )
          }
        } catch (_: Throwable) {
          // Skip unreadable entries; cache trimming is best-effort.
        }
      }
    }
    walk(root)
    entries.sortWith(
      compareBy<CacheEntry> { it.lastModified }
        .thenBy { it.path },
    )
    return entries.map { it.file }
  }

  /**
   * Delete the oldest regular files under [root] until its total size is at
   * or below [budgetBytes]. Returns the number of bytes freed.
   */
  fun trimToBudget(root: File?, budgetBytes: Long): Long {
    if (root == null || !root.exists()) return 0L
    val target = budgetBytes.coerceAtLeast(0L)
    var total = sizeBytes(root)
    if (total <= target) return 0L
    var freed = 0L
    for (file in regularFilesOldestFirst(root)) {
      if (total <= target) break
      val length = try {
        file.length().coerceAtLeast(0L)
      } catch (_: Throwable) {
        0L
      }
      val deleted = try {
        file.delete()
      } catch (_: Throwable) {
        false
      }
      if (deleted) {
        total -= length
        freed += length
        pruneEmptyParents(file.parentFile, root)
      }
    }
    return freed
  }

  private fun pruneEmptyParents(start: File?, root: File) {
    var current = start
    while (current != null && current != root) {
      val children = try {
        current.list()
      } catch (_: Throwable) {
        null
      }
      if (children == null || children.isNotEmpty()) break
      val deleted = try {
        current.delete()
      } catch (_: Throwable) {
        false
      }
      if (!deleted) break
      current = current.parentFile
    }
  }
}
