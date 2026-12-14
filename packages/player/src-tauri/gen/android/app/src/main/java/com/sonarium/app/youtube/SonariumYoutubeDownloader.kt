/*
 * Sonarium YouTube support, built on NewPipe Extractor.
 *
 * NewPipe Extractor is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by the
 * Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version.
 */

package com.sonarium.app.youtube

import android.content.Context
import android.util.Log
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException

/**
 * Minimal [Downloader] for NewPipe Extractor backed by OkHttp.
 *
 * The extractor supplies its own YouTube headers and consent cookie; this
 * class only provides the transport. It follows redirects and transparently
 * handles gzip like OkHttp normally does.
 */
class SonariumYoutubeDownloader private constructor(@Suppress("UNUSED_PARAMETER") context: Context) :
  Downloader() {

  private val client =
    OkHttpClient.Builder()
      .connectTimeout(20, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
      .followRedirects(true)
      .followSslRedirects(true)
      .build()

  override fun execute(request: Request): Response {
    return try {
      executeOnce(request)
    } catch (error: IOException) {
      // YouTube occasionally leaves a stale HTTP/2 stream behind. A single
      // retry on a fresh connection avoids surfacing a transient timeout to
      // the user.
      Log.w(TAG, "Request failed, retrying with a fresh connection: ${error.javaClass.simpleName}")
      client.connectionPool.evictAll()
      executeOnce(request)
    }
  }

  private fun readBoundedBody(response: okhttp3.Response): String {
    val body = response.body ?: return ""
    val source = body.source()
    val buffer = okio.Buffer()
    var total = 0L
    while (true) {
      val read = source.read(buffer, 8192L)
      if (read == -1L) break
      total += read
      if (total > MAX_RESPONSE_BYTES) {
        throw IOException("YouTube response body too large")
      }
    }
    return buffer.readString(Charsets.UTF_8)
  }

  private fun executeOnce(request: Request): Response {
    val requestBody = request.dataToSend()?.toRequestBody()
    val builder =
      okhttp3.Request.Builder()
        .method(request.httpMethod(), requestBody)
        .url(request.url())
        .header("User-Agent", USER_AGENT)

    request.headers().forEach { (name, values) ->
      builder.removeHeader(name)
      values.forEach { value -> builder.addHeader(name, value) }
    }

    client.newCall(builder.build()).execute().use { response ->
      if (response.code == 429) {
        throw ReCaptchaException("reCAPTCHA challenge requested", request.url())
      }

      val responseBody = readBoundedBody(response)
      return Response(
        response.code,
        response.message,
        response.headers.toMultimap(),
        responseBody,
        response.request.url.toString(),
      )
    }
  }

  companion object {
    private const val TAG = "SonariumYoutube"
    private const val MAX_RESPONSE_BYTES = 16L * 1024L * 1024L
    // NewPipe uses a Firefox user agent for the extractor transport. Keep it
    // in sync so YouTube keeps serving the same responses.
    private const val USER_AGENT =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0"

    @Volatile private var instance: SonariumYoutubeDownloader? = null

    @Synchronized
    fun getInstance(context: Context): SonariumYoutubeDownloader {
      return instance ?: SonariumYoutubeDownloader(context.applicationContext).also { instance = it }
    }
  }
}
