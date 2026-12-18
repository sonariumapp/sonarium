package com.sonarium.app

import android.content.Context
import android.os.StatFs
import android.util.Log
import android.webkit.WebView
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * Budget and trim the disposable WebView/artwork disk cache. Chromium owns
 * its own cache format, so its HTTP cache is cleared through WebView.clearCache
 * when the combined cache budget is exceeded; the app cache directory is
 * trimmed oldest-first.
 */
object SonariumCacheManager {
  private const val TAG = "SonariumCache"
  private val WEBVIEW_CACHE_PATHS = listOf(
    "app_webview/Default/Cache",
    "app_webview/Default/HTTP Cache",
    "app_webview/Cache",
  )

  private val executor =
    Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "sonarium-cache").apply { isDaemon = true }
    }

  fun webViewCacheDirs(context: Context): List<File> {
    val dataDir = context.applicationInfo?.dataDir ?: return emptyList()
    val base = File(dataDir, "app_webview")
    val basePath = try {
      base.canonicalPath
    } catch (_: Throwable) {
      base.absolutePath
    }
    return WEBVIEW_CACHE_PATHS
      .map { File(dataDir, it) }
      .filter { dir ->
        if (!dir.exists()) return@filter false
        try {
          dir.canonicalPath.startsWith(basePath)
        } catch (_: Throwable) {
          false
        }
      }
  }

  fun webViewCacheBytes(context: Context): Long =
    webViewCacheDirs(context).sumOf { CacheBudget.sizeBytes(it) }

  fun totalCacheBytes(context: Context): Long =
    CacheBudget.sizeBytes(context.cacheDir) + webViewCacheBytes(context)

  fun isLowStorage(context: Context): Boolean {
    return try {
      val stats = StatFs(context.cacheDir.path)
      stats.availableBytes < CacheBudget.LOW_STORAGE_FREE_BYTES
    } catch (_: Throwable) {
      false
    }
  }

  fun trimIfNeeded(context: Context, webView: WebView?, reason: String) {
    try {
      executor.execute { trimIfNeededNow(context.applicationContext, webView, reason) }
    } catch (_: RejectedExecutionException) {
      // The process is going away; nothing to trim.
    }
  }

  private fun trimIfNeededNow(context: Context, webView: WebView?, reason: String) {
    val lowStorage = isLowStorage(context)
    val budget = if (lowStorage) {
      CacheBudget.LOW_STORAGE_BUDGET_BYTES
    } else {
      CacheBudget.DEFAULT_BUDGET_BYTES
    }
    val cacheDir = context.cacheDir
    val cacheDirBytes = CacheBudget.sizeBytes(cacheDir)
    val webViewBytes = webViewCacheBytes(context)
    val total = cacheDirBytes + webViewBytes
    if (total <= budget) return

    // Keep the WebView cache under the budget first, then trim the app cache
    // oldest-first to fill the remaining allowance.
    val webViewAllowance = minOf(webViewBytes, budget)
    val appCacheTarget = (budget - webViewAllowance).coerceAtLeast(0L)
    val freedAppCache = CacheBudget.trimToBudget(cacheDir, appCacheTarget)
    var remaining = total - freedAppCache
    var clearedWebView = false
    if (remaining > budget && webView != null) {
      webView.post {
        try {
          webView.clearCache(true)
        } catch (_: Throwable) {
          // WebView may be tearing down.
        }
      }
      clearedWebView = true
      remaining -= webViewBytes
    }
    Log.i(
      TAG,
      "trim reason=$reason lowStorage=$lowStorage totalBefore=$total " +
        "freedAppCache=$freedAppCache clearedWebView=$clearedWebView " +
        "remainingEstimate=${remaining.coerceAtLeast(0L)} budget=$budget",
    )
  }

  fun clearWebViewCaches(webView: WebView?) {
    if (webView == null) return
    webView.post {
      try {
        webView.clearCache(true)
      } catch (_: Throwable) {
        // WebView may be tearing down.
      }
    }
  }
}
