/*
 * Ported from Team NewPipe (NewPipe) app/src/main/java/org/schabi/newpipe/util/potoken/
 * PoTokenProviderImpl.kt.
 *
 * Copyright (C) Team NewPipe.
 * NewPipe is free software: you can redistribute it and/or modify it under the
 * terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See https://github.com/TeamNewPipe/NewPipe for the original source.
 *
 * Changes from upstream: App.instance and DeviceUtils were replaced with an
 * application context passed in by the Sonarium YouTube plugin, and the debug
 * flag comes from this app's BuildConfig.
 */

package com.sonarium.app.youtube.potoken

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.CookieManager
import com.sonarium.app.BuildConfig
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.services.youtube.InnertubeClientRequestInfo
import org.schabi.newpipe.extractor.services.youtube.PoTokenProvider
import org.schabi.newpipe.extractor.services.youtube.PoTokenResult
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper

private class WebPoTokenState(
  val generator: PoTokenGenerator,
  val visitorData: String,
  val streamingPot: String,
  val hasBeenRecreated: Boolean,
)

object PoTokenProviderImpl : PoTokenProvider {
  val TAG = PoTokenProviderImpl::class.simpleName

  @Volatile private var appContext: Context? = null
  private var webViewBadImpl = false // whether the system has a bad WebView implementation

  private object WebPoTokenGenLock
  private var webPoTokenVisitorData: String? = null
  private var webPoTokenStreamingPot: String? = null
  private var webPoTokenGenerator: PoTokenGenerator? = null

  fun init(context: Context) {
    appContext = context.applicationContext
  }

  private fun supportsWebView(): Boolean {
    return try {
      CookieManager.getInstance()
      true
    } catch (_: Throwable) {
      false
    }
  }

  override fun getWebClientPoToken(videoId: String): PoTokenResult? {
    if (appContext == null || !supportsWebView() || webViewBadImpl) {
      return null
    }

    try {
      return getWebClientPoToken(videoId = videoId, forceRecreate = false)
    } catch (e: RuntimeException) {
      // RxJava's Single wraps exceptions into RuntimeErrors, so we need to unwrap them here
      when (val cause = e.cause) {
        is BadWebViewException -> {
          Log.e(TAG, "Could not obtain poToken because WebView is broken", e)
          webViewBadImpl = true
          return null
        }

        null -> throw e

        else -> throw cause // includes PoTokenException
      }
    }
  }

  /**
   * @param forceRecreate whether to force the recreation of [webPoTokenGenerator], to be used in
   * case the current [webPoTokenGenerator] threw an error last time
   * [PoTokenGenerator.generatePoToken] was called
   */
  private fun getWebClientPoToken(videoId: String, forceRecreate: Boolean): PoTokenResult {
    val context = appContext ?: throw PoTokenException("PoTokenProvider is not initialized")

    val state =
      synchronized(WebPoTokenGenLock) {
        val shouldRecreate =
          webPoTokenGenerator == null || forceRecreate || webPoTokenGenerator!!.isExpired()

        if (shouldRecreate) {
          val innertubeClientRequestInfo = InnertubeClientRequestInfo.ofWebClient()
          innertubeClientRequestInfo.clientInfo.clientVersion =
            YoutubeParsingHelper.getClientVersion()

          webPoTokenVisitorData =
            YoutubeParsingHelper.getVisitorDataFromInnertube(
              innertubeClientRequestInfo,
              NewPipe.getPreferredLocalization(),
              NewPipe.getPreferredContentCountry(),
              YoutubeParsingHelper.getYouTubeHeaders(),
              YoutubeParsingHelper.YOUTUBEI_V1_URL,
              null,
              false,
            )
          // close the current webPoTokenGenerator on the main thread
          webPoTokenGenerator?.let { Handler(Looper.getMainLooper()).post { it.close() } }

          // create a new webPoTokenGenerator
          webPoTokenGenerator = PoTokenWebView.newPoTokenGenerator(context).blockingGet()

          // The streaming poToken needs to be generated exactly once before generating
          // any other (player) tokens.
          webPoTokenStreamingPot =
            webPoTokenGenerator!!.generatePoToken(webPoTokenVisitorData!!).blockingGet()
        }

        WebPoTokenState(
          webPoTokenGenerator!!,
          webPoTokenVisitorData!!,
          webPoTokenStreamingPot!!,
          shouldRecreate,
        )
      }

    val poTokenGenerator = state.generator
    val visitorData = state.visitorData
    val streamingPot = state.streamingPot
    val hasBeenRecreated = state.hasBeenRecreated

    val playerPot =
      try {
        // Not using synchronized here, since poTokenGenerator would be able to generate
        // multiple poTokens in parallel if needed. The only important thing is for exactly one
        // visitorData/streaming poToken to be generated before anything else.
        poTokenGenerator.generatePoToken(videoId).blockingGet()
      } catch (throwable: Throwable) {
        if (hasBeenRecreated) {
          // the poTokenGenerator has just been recreated (and possibly this is already the
          // second time we try), so there is likely nothing we can do
          throw throwable
        } else {
          // retry, this time recreating the [webPoTokenGenerator] from scratch;
          // this might happen for example if NewPipe goes in the background and the WebView
          // content is lost
          Log.e(TAG, "Failed to obtain poToken, retrying", throwable)
          return getWebClientPoToken(videoId = videoId, forceRecreate = true)
        }
      }

    if (BuildConfig.DEBUG) {
      Log.d(
        TAG,
        "poToken for $videoId: playerPot=$playerPot, " +
          "streamingPot=$streamingPot, visitor_data=$visitorData",
      )
    }

    return PoTokenResult(visitorData, playerPot, streamingPot)
  }
}
