/*
 * Sonarium Monochrome plugin.
 *
 * The API work lives in `MonochromeService`; this class only translates Tauri
 * invokes into blocking calls on a dedicated executor and forwards the JSON
 * payloads unchanged.
 */

package com.sonarium.app

import android.app.Activity
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import com.sonarium.app.monochrome.MonochromeService
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory

@InvokeArg
class MonochromeSearchArgs {
  lateinit var query: String
  var maxResults: Int = 10
}

@InvokeArg
class MonochromeStreamArgs {
  var trackId: String? = null
  var url: String? = null
  var exclude: List<String> = emptyList()
}

@InvokeArg
class MonochromeThemeArgs {
  var background: String? = null
  var foreground: String? = null
  var muted: String? = null
  var border: String? = null
  var buttonBackground: String? = null
  var buttonForeground: String? = null
}

@InvokeArg
class MonochromeReportArgs {
  lateinit var trackId: String
  lateinit var source: String
  var ok: Boolean = false
}

@TauriPlugin
class SonariumMonochromePlugin(private val activity: Activity) : Plugin(activity) {
  // One thread keeps the challenge dialog and session refresh serialized.
  private val executor =
    Executors.newSingleThreadExecutor(
      ThreadFactory { runnable ->
        Thread(runnable, "sonarium-monochrome").apply { isDaemon = true }
      }
    )

  @Command
  fun ensureSession(invoke: Invoke) {
    executor.execute {
      try {
        invoke.resolveObject(MonochromeService.ensureSession(activity))
      } catch (error: Throwable) {
        Log.e(TAG, "Monochrome session failed: ${error.javaClass.simpleName}: ${error.monochromeLogMessage()}")
        invoke.reject(error.userMessage(), Exception(error.userMessage()))
      }
    }
  }

  @Command
  fun setChallengeTheme(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(MonochromeThemeArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid theme arguments: ${error.message}")
        return
      }
    MonochromeService.setChallengeTheme(
      args.background,
      args.foreground,
      args.muted,
      args.border,
      args.buttonBackground,
      args.buttonForeground,
    )
    invoke.resolveObject(mapOf("ok" to true))
  }

  @Command
  fun search(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(MonochromeSearchArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid search arguments: ${error.message}")
        return
      }

    executor.execute {
      try {
        val results = MonochromeService.search(args.query, args.maxResults)
        invoke.resolveObject(results)
      } catch (error: Throwable) {
        Log.e(TAG, "Monochrome search failed: ${error.javaClass.simpleName}: ${error.monochromeLogMessage()}")
        invoke.reject(error.userMessage(), Exception(error.userMessage()))
      }
    }
  }

  @Command
  fun getStream(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(MonochromeStreamArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid stream arguments: ${error.message}")
        return
      }

    executor.execute {
      try {
        val info =
          MonochromeService.getStream(activity, args.trackId, args.url, args.exclude)
        invoke.resolveObject(info)
      } catch (error: Throwable) {
        Log.e(TAG, "Monochrome stream resolution failed: ${error.javaClass.simpleName}: ${error.monochromeLogMessage()}")
        invoke.reject(error.userMessage(), Exception(error.userMessage()))
      }
    }
  }

  @Command
  fun report(invoke: Invoke) {
    val args =
      try {
        invoke.parseArgs(MonochromeReportArgs::class.java)
      } catch (error: Throwable) {
        invoke.reject("Invalid report arguments: ${error.message}")
        return
      }

    executor.execute {
      try {
        val reported =
          MonochromeService.report(activity, args.trackId, args.source, args.ok)
        invoke.resolveObject(mapOf("ok" to reported))
      } catch (error: Throwable) {
        Log.w(TAG, "Monochrome report failed: ${error.javaClass.simpleName}: ${error.monochromeLogMessage()}")
        invoke.resolveObject(mapOf("ok" to false))
      }
    }
  }

  companion object {
    private const val TAG = "SonariumMonochrome"
  }
}

private val monochromeUrlLiteral = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

private fun String.monochromeRedactUrls(): String =
  monochromeUrlLiteral.replace(this) { match ->
    runCatching {
      val uri = java.net.URI(match.value)
      if (uri.host.isNullOrBlank()) "<url>" else "${uri.scheme}://${uri.host}"
    }.getOrDefault("<url>")
  }.take(240)

private fun Throwable.monochromeLogMessage(): String =
  (message?.takeIf { it.isNotBlank() } ?: javaClass.name).monochromeRedactUrls()

private fun Throwable.userMessage(): String = monochromeLogMessage()

private fun Throwable.asException(): Exception = this as? Exception ?: Exception(this)
