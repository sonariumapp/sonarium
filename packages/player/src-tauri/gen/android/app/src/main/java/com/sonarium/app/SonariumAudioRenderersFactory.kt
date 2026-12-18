package com.sonarium.app

import android.content.Context
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink

/**
 * Default Media3 renderers with the audio sink wired to Sonarium's USB
 * exclusive AudioTrack provider. When exclusive output is off or unsupported
 * the provider delegates to Media3's default AudioTrack path.
 */
@Suppress("UnstableApiUsage")
class SonariumAudioRenderersFactory(
  context: Context,
  private val audioTrackProvider: DefaultAudioSink.AudioTrackProvider,
) : DefaultRenderersFactory(context) {
  override fun buildAudioSink(
    context: Context,
    enableFloatOutput: Boolean,
    enableAudioTrackPlaybackParams: Boolean,
  ): AudioSink =
    DefaultAudioSink.Builder(context)
      .setEnableFloatOutput(enableFloatOutput)
      .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
      .setAudioTrackProvider(audioTrackProvider)
      .build()
}
