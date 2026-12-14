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
import org.schabi.newpipe.extractor.exceptions.AgeRestrictedContentException
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException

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

@InvokeArg
class YoutubePlaylistArgs {
  lateinit var url: String
}

@TauriPlugin
class SonariumYoutubePlugin(private val activity: Activity) : Plugin(activity) {
  private val executor =
    Executors.newFixedThreadPool(
      2,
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
        Log.e(TAG, "YouTube search failed: ${error.javaClass.simpleName}: ${error.youtubeLogMessage()}")
        invoke.reject(error.userMessage(), Exception(error.userMessage()))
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
        Log.e(TAG, "YouTube stream extraction failed: ${error.javaClass.simpleName}: ${error.youtubeLogMessage()}")
        invoke.reject(error.userMessage(), Exception(error.userMessage()))
      }
    }
  }

  @Command
  fun getPlaylist(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(YoutubePlaylistArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid playlist arguments: ${error.message}")
        return
      }

    executor.execute {
      try {
        val info = YoutubeService.getPlaylist(activity, args.url)
        invoke.resolveObject(info)
      } catch (error: Throwable) {
        Log.e(TAG, "YouTube playlist extraction failed: ${error.javaClass.simpleName}: ${error.youtubeLogMessage()}")
        invoke.reject(error.userMessage(), Exception(error.userMessage()))
      }
    }
  }

  companion object {
    private const val TAG = "SonariumYoutube"
  }
}

/**
 * Keep user-facing errors short. NewPipe's raw messages can include parser
 * details and request URLs, which are not helpful in the UI.
 */
private val youtubeUrlLiteral = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

private fun String.youtubeRedactUrls(): String =
  youtubeUrlLiteral.replace(this) { match ->
    runCatching {
      val uri = java.net.URI(match.value)
      if (uri.host.isNullOrBlank()) "<url>" else "${uri.scheme}://${uri.host}"
    }.getOrDefault("<url>")
  }.take(240)

private fun Throwable.youtubeLogMessage(): String =
  (message?.takeIf { it.isNotBlank() } ?: javaClass.name).youtubeRedactUrls()

private fun Throwable.userMessage(): String = when (this) {
  is ReCaptchaException -> "YouTube is asking for a captcha; please try again later"
  is AgeRestrictedContentException -> "This video is age-restricted and cannot be played here"
  is ContentNotAvailableException -> "This content is not available on YouTube"
  else -> youtubeLogMessage()
}

private fun Throwable.asException(): Exception = this as? Exception ?: Exception(this)
