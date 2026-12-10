/*
 * Sonarium YouTube plugin.
 *
 * Extraction is provided by NewPipe Extractor, which is licensed under the
 * GNU General Public License v3.0 or later. See
 * https://github.com/TeamNewPipe/NewPipeExtractor for the original project.
 */

package com.sonarium.app

import android.app.Activity
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import com.sonarium.app.youtube.YoutubeService
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit

@InvokeArg
class YoutubeSearchArgs {
  lateinit var query: String
  var maxResults: Int = 10
}

@InvokeArg
class YoutubeStreamArgs {
  var url: String? = null
  var videoId: String? = null
}

@TauriPlugin
class SonariumYoutubePlugin(private val activity: Activity) : Plugin(activity) {
  private val executor =
    Executors.newSingleThreadExecutor(
      ThreadFactory { runnable ->
        Thread(runnable, "sonarium-youtube").apply { isDaemon = true }
      }
    )

  @Command
  fun search(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(YoutubeSearchArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid search arguments: ${error.message}")
        return
      }

    executor.execute {
      try {
        val results = YoutubeService.search(activity, args.query, args.maxResults)
        invoke.resolveObject(results)
      } catch (error: Throwable) {
        Log.e(TAG, "YouTube search failed", error)
        invoke.reject(error.message ?: error.toString(), error.asException())
      }
    }
  }

  @Command
  fun getStream(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(YoutubeStreamArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid stream arguments: ${error.message}")
        return
      }

    executor.execute {
      try {
        val info = YoutubeService.getStream(activity, args.url, args.videoId)
        invoke.resolveObject(info)
      } catch (error: Throwable) {
        Log.e(TAG, "YouTube stream extraction failed", error)
        invoke.reject(error.message ?: error.toString(), error.asException())
      }
    }
  }

  override fun onDestroy(activity: androidx.appcompat.app.AppCompatActivity) {
    executor.shutdownNow()
    runCatching { executor.awaitTermination(2, TimeUnit.SECONDS) }
  }

  companion object {
    private const val TAG = "SonariumYoutube"
  }
}

private fun Throwable.asException(): Exception = this as? Exception ?: Exception(this)
