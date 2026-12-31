package com.sonarium.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioMixerAttributes
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.media3.common.AudioAttributes as MediaAudioAttributes
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import java.lang.ref.WeakReference

/**
 * Runtime diagnostics for the opt-in exclusive USB output. This describes
 * what Sonarium actually asked Android for and what the AudioTrack reported;
 * it is not a hardware or DAC verification claim.
 */
data class UsbExclusiveStatus(
  val requested: Boolean = false,
  val apiLevel: Int = Build.VERSION.SDK_INT,
  val mode: String = "android_mixer",
  val exclusiveActive: Boolean = false,
  val bitPerfectMixer: Boolean = false,
  val deviceId: Int = 0,
  val deviceName: String = "",
  val fallbackReason: String = UsbFallbackReason.DISABLED.wireValue,
  val sampleRate: Int = 0,
  val encoding: String = "",
  val channels: Int = 0,
  val sampleRateMatched: Boolean = false,
  val dspBypassed: Boolean = false,
  val volumeScale: Float = 1f,
  val dsdSource: Boolean = false,
  val dsdSupported: Boolean = UsbExclusiveAudioPolicy.DSD_SUPPORTED,
  val routedDeviceType: String = "unknown",
)

/**
 * Owns the opt-in exclusive USB path.
 *
 * Media3 still decodes the queue and feeds PCM to a native AudioTrack. When
 * the user opts in, a USB DAC is connected, and Android 14+ advertises a
 * matching bit-perfect mixer format, the AudioTrack is pinned to that DAC and
 * the preferred mixer attributes are set to MIXER_BEHAVIOR_BIT_PERFECT. Any
 * failure or unsupported format falls back to Media3's normal AudioTrack /
 * Android mixer path instead of failing playback.
 *
 * DSD (.dsf/.dff), DoP and a UAPP-style UAC host driver are not implemented.
 */
@Suppress("UnstableApiUsage")
class UsbExclusiveAudioController(
  context: Context,
  private val onChanged: () -> Unit,
) {
  private val appContext = context.applicationContext
  private val mainHandler = Handler(Looper.getMainLooper())
  private val audioManager =
    appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  private val platformAudioAttributes: AudioAttributes =
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
      .apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
        }
      }
      .build()

  private val lock = Any()
  @Volatile
  private var released = false

  private var requestedEnabled = false
  private var preferredDeviceId = 0
  private var currentSourceIsDsd = false

  private var selectedPlan = UsbExclusivePlan(
    requested = false,
    exclusiveEligible = false,
    device = null,
    fallbackReason = UsbFallbackReason.DISABLED,
  )
  private var selectedInfo: AudioDeviceInfo? = null

  @Volatile
  private var status = UsbExclusiveStatus()

  private var activeMixerDevice: AudioDeviceInfo? = null
  private var activePlatformAttributes: AudioAttributes? = null
  private var lastTrack = WeakReference<AudioTrack>(null)

  private val deviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
      handleDeviceChange()
    }

    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
      handleDeviceChange()
    }
  }

  private val trackProvider = object : DefaultAudioSink.AudioTrackProvider {
    override fun getAudioTrack(
      config: AudioSink.AudioTrackConfig,
      audioAttributes: MediaAudioAttributes,
      audioSessionId: Int,
      context: Context?,
    ): AudioTrack = createAudioTrack(config, audioAttributes, audioSessionId, context)
  }

  fun audioTrackProvider(): DefaultAudioSink.AudioTrackProvider = trackProvider

  fun start() {
    runCatching {
      audioManager?.registerAudioDeviceCallback(deviceCallback, mainHandler)
    }
  }

  fun release() {
    synchronized(lock) {
      if (released) return
      released = true
    }
    runCatching { audioManager?.unregisterAudioDeviceCallback(deviceCallback) }
    synchronized(lock) {
      clearPreferredMixerAttributesLocked()
      lastTrack = WeakReference(null)
    }
  }

  fun updateRequest(enabled: Boolean, preferredId: Int) {
    synchronized(lock) {
      if (released) return
      requestedEnabled = enabled
      preferredDeviceId = preferredId
      recomputeSelectionLocked(preserveActive = true)
    }
    notifyChanged()
  }

  fun updateSourceUrl(url: String?) {
    val dsd = UsbExclusiveAudioPolicy.isDsdSource(url)
    var changed = false
    synchronized(lock) {
      if (released) return
      if (currentSourceIsDsd != dsd) {
        currentSourceIsDsd = dsd
        val current = status
        if (dsd && current.requested && selectedPlan.exclusiveEligible) {
          clearPreferredMixerAttributesLocked()
          status = current.copy(
            mode = "android_mixer",
            exclusiveActive = false,
            bitPerfectMixer = false,
            dspBypassed = false,
            fallbackReason = UsbFallbackReason.DSD_SOURCE_UNSUPPORTED.wireValue,
            sampleRate = 0,
            encoding = "",
            channels = 0,
            sampleRateMatched = false,
            dsdSource = true,
          )
        } else if (!dsd && current.fallbackReason == UsbFallbackReason.DSD_SOURCE_UNSUPPORTED.wireValue) {
          status = current.copy(
            dsdSource = false,
            fallbackReason = if (selectedPlan.exclusiveEligible) {
              UsbFallbackReason.NONE.wireValue
            } else {
              selectedPlan.fallbackReason.wireValue
            },
          )
        } else {
          status = current.copy(dsdSource = dsd)
        }
        changed = status != current
      }
    }
    if (changed) notifyChanged()
  }

  fun setVolumeScale(scale: Float) {
    val clamped = if (scale.isFinite()) scale.coerceIn(0f, 1f) else 1f
    synchronized(lock) {
      if (released) return
      if (status.volumeScale != clamped) {
        status = status.copy(volumeScale = clamped)
      }
    }
  }

  fun isBitPerfectPathActive(): Boolean {
    val current = status
    return current.exclusiveActive && current.bitPerfectMixer
  }

  fun currentRoutedDevice(): AudioDeviceInfo? =
    lastTrack.get()?.let { track ->
      runCatching { track.routedDevice }.getOrNull()
    }

  fun statusSnapshot(): UsbExclusiveStatus {
    val base = status
    val track = lastTrack.get()
    val routedType = if (track == null) {
      "unknown"
    } else {
      routedDeviceTypeLabel(runCatching { track.routedDevice?.type }.getOrNull())
    }
    return base.copy(routedDeviceType = routedType, dsdSupported = false)
  }

  private fun handleDeviceChange() {
    var changed = false
    synchronized(lock) {
      if (released) return
      val before = status
      recomputeSelectionLocked(preserveActive = true)
      changed = status != before
    }
    // Bluetooth and other non-USB route changes must not republish the USB
    // status or reapply playback parameters; doing so adds a pause/start
    // delay on Bluetooth audio.
    if (changed) notifyChanged()
  }

  private fun notifyChanged() {
    if (released) return
    mainHandler.post {
      if (!released) {
        onChanged()
      }
    }
  }

  private fun recomputeSelectionLocked(preserveActive: Boolean) {
    val pairs = readDevicePairs()
    val descriptors = pairs.map { it.second }
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = requestedEnabled,
      apiLevel = Build.VERSION.SDK_INT,
      devices = descriptors,
      preferredDeviceId = preferredDeviceId,
    )
    selectedPlan = plan
    selectedInfo = plan.device?.let { selected ->
      pairs.firstOrNull { it.second.id == selected.id }?.first
    }

    val previous = status
    val sameDevice = plan.device != null && previous.deviceId == plan.device.id
    if (
      preserveActive &&
      previous.exclusiveActive &&
      previous.bitPerfectMixer &&
      plan.exclusiveEligible &&
      sameDevice &&
      !currentSourceIsDsd &&
      requestedEnabled
    ) {
      status = previous.copy(
        requested = true,
        mode = "exclusive_usb",
        deviceId = plan.device?.id ?: 0,
        deviceName = plan.device?.name ?: "",
        fallbackReason = UsbFallbackReason.NONE.wireValue,
        dsdSource = false,
        dsdSupported = false,
      )
      return
    }

    if (!plan.exclusiveEligible) {
      clearPreferredMixerAttributesLocked()
      status = UsbExclusiveStatus(
        requested = plan.requested,
        apiLevel = Build.VERSION.SDK_INT,
        mode = "android_mixer",
        exclusiveActive = false,
        bitPerfectMixer = false,
        deviceId = plan.device?.id ?: 0,
        deviceName = plan.device?.name ?: "",
        fallbackReason = if (plan.exclusiveEligible && currentSourceIsDsd) {
          UsbFallbackReason.DSD_SOURCE_UNSUPPORTED.wireValue
        } else {
          plan.fallbackReason.wireValue
        },
        dsdSource = currentSourceIsDsd,
        dsdSupported = false,
        volumeScale = previous.volumeScale,
      )
      return
    }

    if (currentSourceIsDsd) {
      clearPreferredMixerAttributesLocked()
      status = UsbExclusiveStatus(
        requested = true,
        apiLevel = Build.VERSION.SDK_INT,
        mode = "android_mixer",
        exclusiveActive = false,
        bitPerfectMixer = false,
        deviceId = plan.device?.id ?: 0,
        deviceName = plan.device?.name ?: "",
        fallbackReason = UsbFallbackReason.DSD_SOURCE_UNSUPPORTED.wireValue,
        dsdSource = true,
        dsdSupported = false,
        volumeScale = previous.volumeScale,
      )
      return
    }

    // The active device or request changed (or exclusive was not yet active):
    // release any mixer attributes pinned to the previous track/device before
    // rebuilding the plan, otherwise a stale pin can outlive the selection.
    clearPreferredMixerAttributesLocked()
    status = UsbExclusiveStatus(
      requested = true,
      apiLevel = Build.VERSION.SDK_INT,
      mode = "exclusive_usb",
      exclusiveActive = false,
      bitPerfectMixer = false,
      deviceId = plan.device?.id ?: 0,
      deviceName = plan.device?.name ?: "",
      fallbackReason = UsbFallbackReason.NONE.wireValue,
      dsdSource = false,
      dsdSupported = false,
      volumeScale = previous.volumeScale,
    )
  }

  private fun readDevicePairs(): List<Pair<AudioDeviceInfo, UsbAudioDevice>> {
    val devices = runCatching {
      audioManager?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)?.toList()
    }.getOrNull().orEmpty()
    return devices.map { info -> info to describeDevice(info) }
  }

  private fun describeDevice(info: AudioDeviceInfo): UsbAudioDevice {
    val kind = when (info.type) {
      AudioDeviceInfo.TYPE_USB_DEVICE -> UsbDeviceKind.USB_DEVICE
      AudioDeviceInfo.TYPE_USB_HEADSET -> UsbDeviceKind.USB_HEADSET
      else -> UsbDeviceKind.OTHER
    }
    val formats = if (kind != UsbDeviceKind.OTHER && Build.VERSION.SDK_INT >= 34) {
      supportedMixerFormats(info)
    } else {
      emptyList()
    }
    return UsbAudioDevice(
      id = info.id,
      name = info.productName?.toString()?.takeIf { it.isNotBlank() } ?: "USB DAC",
      kind = kind,
      sampleRates = runCatching { info.sampleRates?.toList() ?: emptyList() }.getOrDefault(emptyList()),
      mixerFormats = formats,
    )
  }

  @RequiresApi(34)
  private fun supportedMixerFormats(info: AudioDeviceInfo): List<MixerFormatSupport> =
    runCatching {
      audioManager?.getSupportedMixerAttributes(info)?.mapNotNull { attributes ->
        val format = attributes.format ?: return@mapNotNull null
        val encoding = pcmEncodingKind(format.encoding) ?: return@mapNotNull null
        val layout = channelLayout(format.channelMask) ?: return@mapNotNull null
        MixerFormatSupport(
          format = AudioPcmFormat(
            sampleRate = format.sampleRate,
            encoding = encoding,
            channels = layout,
          ),
          behavior = if (
            attributes.mixerBehavior == AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT
          ) {
            MixerBehavior.BIT_PERFECT
          } else {
            MixerBehavior.DEFAULT
          },
        )
      } ?: emptyList()
    }.getOrDefault(emptyList())

  private fun audioPcmFormat(config: AudioSink.AudioTrackConfig): AudioPcmFormat? {
    val encoding = pcmEncodingKind(config.encoding) ?: return null
    val layout = channelLayout(config.channelConfig) ?: return null
    if (config.sampleRate <= 0) return null
    return AudioPcmFormat(
      sampleRate = config.sampleRate,
      encoding = encoding,
      channels = layout,
    )
  }

  private fun pcmEncodingKind(encoding: Int): PcmEncodingKind? = when (encoding) {
    AudioFormat.ENCODING_PCM_8BIT -> PcmEncodingKind.PCM_8BIT
    AudioFormat.ENCODING_PCM_16BIT -> PcmEncodingKind.PCM_16BIT
    @Suppress("DEPRECATION")
    AudioFormat.ENCODING_PCM_FLOAT -> PcmEncodingKind.PCM_FLOAT
    AudioFormat.ENCODING_PCM_24BIT_PACKED -> PcmEncodingKind.PCM_24BIT_PACKED
    else -> PcmEncodingKind.OTHER
  }

  private fun channelLayout(channelMask: Int): ChannelLayout? = when (channelMask) {
    AudioFormat.CHANNEL_OUT_MONO -> ChannelLayout.MONO
    AudioFormat.CHANNEL_OUT_STEREO -> ChannelLayout.STEREO
    else -> ChannelLayout.OTHER
  }

  private fun encodingLabel(encoding: Int): String = when (encoding) {
    AudioFormat.ENCODING_PCM_8BIT -> "pcm_8bit"
    AudioFormat.ENCODING_PCM_16BIT -> "pcm_16bit"
    AudioFormat.ENCODING_PCM_FLOAT -> "pcm_float"
    AudioFormat.ENCODING_PCM_24BIT_PACKED -> "pcm_24bit_packed"
    else -> "unknown"
  }

  private fun createAudioTrack(
    config: AudioSink.AudioTrackConfig,
    audioAttributes: MediaAudioAttributes,
    audioSessionId: Int,
    context: Context?,
  ): AudioTrack {
    val plan: UsbExclusivePlan
    val device: AudioDeviceInfo?
    val isDsd: Boolean
    synchronized(lock) {
      plan = selectedPlan
      device = selectedInfo
      isDsd = currentSourceIsDsd
    }

    val format = audioPcmFormat(config)
    val decision = UsbExclusiveAudioPolicy.evaluateAudioTrack(
      plan = plan,
      format = format,
      isDsdSource = isDsd,
      tunnelingOrOffload = config.tunneling || config.offload,
    )

    if (!decision.useExclusive || device == null || Build.VERSION.SDK_INT < 34) {
      val reason = if (!decision.useExclusive) {
        decision.fallbackReason
      } else {
        UsbFallbackReason.REQUIRES_ANDROID_14
      }
      markFallback(reason, plan)
      return defaultAudioTrack(config, audioAttributes, audioSessionId, context)
    }

    val mixer = decision.mixer
    val platformAttrs = platformAttributesFor(audioAttributes)
    if (mixer == null) {
      markFallback(UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED, plan)
      return defaultAudioTrack(config, audioAttributes, audioSessionId, context)
    }

    val mixerAttributes = buildBitPerfectMixerAttributes(config)
    if (mixerAttributes == null) {
      markFallback(UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED, plan)
      return defaultAudioTrack(config, audioAttributes, audioSessionId, context)
    }

    val accepted = runCatching {
      clearActiveMixerIfNeededLocked(device, platformAttrs)
      audioManager?.setPreferredMixerAttributes(
        platformAttrs,
        device,
        mixerAttributes,
      ) == true
    }.getOrDefault(false)

    if (!accepted || !isPreferredBitPerfect(platformAttrs, device, config)) {
      if (accepted) {
        // The request was accepted but did not stick as bit-perfect; clear it
        // so the fallback track does not inherit an unverified pin.
        clearActiveMixerForDevice(device, platformAttrs)
      }
      markFallback(UsbFallbackReason.MIXER_ATTRIBUTES_REJECTED, plan)
      return defaultAudioTrack(config, audioAttributes, audioSessionId, context)
    }

    var track: AudioTrack? = null
    var failure = UsbFallbackReason.AUDIO_TRACK_FAILED
    try {
      val built = defaultAudioTrack(config, audioAttributes, audioSessionId, context)
      if (built.state != AudioTrack.STATE_INITIALIZED) {
        built.release()
        failure = UsbFallbackReason.AUDIO_TRACK_FAILED
      } else if (!built.setPreferredDevice(device)) {
        built.release()
        failure = UsbFallbackReason.PREFERRED_DEVICE_REJECTED
      } else if (built.sampleRate != config.sampleRate) {
        built.release()
        failure = UsbFallbackReason.SAMPLE_RATE_MISMATCH
      } else {
        track = built
      }
    } catch (error: Throwable) {
      Log.w(
        "UsbExclusiveAudio",
        "Exclusive AudioTrack failed (${error.javaClass.simpleName}); falling back",
      )
      failure = UsbFallbackReason.AUDIO_TRACK_FAILED
    }

    val activeTrack = track
    if (activeTrack == null) {
      clearActiveMixerForDevice(device, platformAttrs)
      markFallback(failure, plan)
      return defaultAudioTrack(config, audioAttributes, audioSessionId, context)
    }

    synchronized(lock) {
      if (released) {
        clearActiveMixerForDevice(device, platformAttrs)
        runCatching { activeTrack.release() }
        return defaultAudioTrack(config, audioAttributes, audioSessionId, context)
      }
      activeMixerDevice = device
      activePlatformAttributes = platformAttrs
      lastTrack = WeakReference(activeTrack)
      val previous = status
      status = UsbExclusiveStatus(
        requested = true,
        apiLevel = Build.VERSION.SDK_INT,
        mode = "exclusive_usb",
        exclusiveActive = true,
        bitPerfectMixer = true,
        deviceId = device.id,
        deviceName = describeDevice(device).name,
        fallbackReason = UsbFallbackReason.NONE.wireValue,
        sampleRate = activeTrack.sampleRate,
        encoding = encodingLabel(config.encoding),
        channels = activeTrack.channelCount,
        sampleRateMatched = activeTrack.sampleRate == config.sampleRate,
        dspBypassed = true,
        volumeScale = previous.volumeScale,
        dsdSource = false,
        dsdSupported = false,
        routedDeviceType = if (runCatching { activeTrack.routedDevice?.type }.getOrNull() in USB_TYPES) {
          "usb"
        } else {
          "unknown"
        },
      )
    }
    notifyChanged()
    return activeTrack
  }

  private fun defaultAudioTrack(
    config: AudioSink.AudioTrackConfig,
    audioAttributes: MediaAudioAttributes,
    audioSessionId: Int,
    context: Context?,
  ): AudioTrack {
    val track = DefaultAudioSink.AudioTrackProvider.DEFAULT.getAudioTrack(
      config,
      audioAttributes,
      audioSessionId,
      context,
    )
    // Keep the latest routed AudioTrack even on the normal Android mixer path
    // so diagnostics can identify Bluetooth/LDAC and other active outputs.
    synchronized(lock) {
      if (!released && !status.exclusiveActive) {
        lastTrack = WeakReference(track)
      }
    }
    return track
  }

  private fun routedDeviceTypeLabel(type: Int?): String = when (type) {
    AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET -> "usb"
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_BLE_HEADSET,
    AudioDeviceInfo.TYPE_BLE_SPEAKER,
    AudioDeviceInfo.TYPE_BLE_BROADCAST,
    AudioDeviceInfo.TYPE_HEARING_AID,
    -> "bluetooth"
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    null -> "unknown"
    else -> "other"
  }

  private fun markFallback(reason: UsbFallbackReason, plan: UsbExclusivePlan) {
    var changed = false
    synchronized(lock) {
      val previous = status
      val device = selectedPlan.device ?: plan.device
      clearPreferredMixerAttributesLocked()
      lastTrack = WeakReference(null)
      val next = UsbExclusiveStatus(
        requested = plan.requested,
        apiLevel = Build.VERSION.SDK_INT,
        mode = "android_mixer",
        exclusiveActive = false,
        bitPerfectMixer = false,
        deviceId = device?.id ?: previous.deviceId,
        deviceName = device?.name ?: previous.deviceName,
        fallbackReason = reason.wireValue,
        dsdSource = currentSourceIsDsd,
        dsdSupported = false,
        volumeScale = previous.volumeScale,
      )
      if (next != previous) {
        status = next
        changed = true
      }
    }
    if (changed) notifyChanged()
  }

  private fun platformAttributesFor(attributes: MediaAudioAttributes): AudioAttributes =
    runCatching { attributes.audioAttributesV21.audioAttributes }.getOrNull()
      ?: platformAudioAttributes

  @RequiresApi(34)
  private fun buildBitPerfectMixerAttributes(config: AudioSink.AudioTrackConfig): AudioMixerAttributes? =
    runCatching {
      val audioFormat = AudioFormat.Builder()
        .setEncoding(config.encoding)
        .setSampleRate(config.sampleRate)
        .setChannelMask(config.channelConfig)
        .build()
      AudioMixerAttributes.Builder(audioFormat)
        .setMixerBehavior(AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT)
        .build()
    }.getOrNull()

  @RequiresApi(34)
  private fun isPreferredBitPerfect(
    platformAttrs: AudioAttributes,
    device: AudioDeviceInfo,
    config: AudioSink.AudioTrackConfig,
  ): Boolean {
    val preferred = runCatching {
      audioManager?.getPreferredMixerAttributes(platformAttrs, device)
    }.getOrNull() ?: return false
    if (preferred.mixerBehavior != AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT) {
      return false
    }
    val format = preferred.format ?: return false
    return format.sampleRate == config.sampleRate &&
      format.encoding == config.encoding &&
      format.channelMask == config.channelConfig
  }

  private fun clearActiveMixerIfNeededLocked(
    nextDevice: AudioDeviceInfo,
    nextPlatformAttrs: AudioAttributes,
  ) {
    synchronized(lock) {
      val currentDevice = activeMixerDevice
      val currentAttrs = activePlatformAttributes ?: platformAudioAttributes
      if (currentDevice != null && (currentDevice.id != nextDevice.id || currentAttrs != nextPlatformAttrs)) {
        runCatching { audioManager?.clearPreferredMixerAttributes(currentAttrs, currentDevice) }
        activeMixerDevice = null
        activePlatformAttributes = null
      }
    }
  }

  private fun clearActiveMixerForDevice(
    device: AudioDeviceInfo,
    platformAttrs: AudioAttributes,
  ) {
    runCatching { audioManager?.clearPreferredMixerAttributes(platformAttrs, device) }
    synchronized(lock) {
      if (activeMixerDevice?.id == device.id) {
        activeMixerDevice = null
        activePlatformAttributes = null
      }
      if (status.exclusiveActive) {
        val previous = status
        status = previous.copy(
          mode = "android_mixer",
          exclusiveActive = false,
          bitPerfectMixer = false,
          dspBypassed = false,
          sampleRate = 0,
          encoding = "",
          channels = 0,
          sampleRateMatched = false,
          fallbackReason = UsbFallbackReason.MIXER_ATTRIBUTES_REJECTED.wireValue,
        )
      }
    }
  }

  private fun clearPreferredMixerAttributesLocked() {
    if (Build.VERSION.SDK_INT >= 34) {
      val device = activeMixerDevice
      val attrs = activePlatformAttributes ?: platformAudioAttributes
      if (device != null) {
        runCatching { audioManager?.clearPreferredMixerAttributes(attrs, device) }
      }
    }
    activeMixerDevice = null
    activePlatformAttributes = null
  }

  companion object {
    private val USB_TYPES = setOf(
      AudioDeviceInfo.TYPE_USB_DEVICE,
      AudioDeviceInfo.TYPE_USB_HEADSET,
    )

    fun isUsbAudioType(type: Int): Boolean = type in USB_TYPES
  }
}
