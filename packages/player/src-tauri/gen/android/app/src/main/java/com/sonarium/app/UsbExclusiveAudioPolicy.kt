package com.sonarium.app

/**
 * Pure USB exclusive-output policy. Kept free of Android types so the
 * eligibility, device selection and mixer-format decisions are unit testable
 * on the JVM. The Android glue lives in UsbExclusiveAudioController.
 */

enum class PcmEncodingKind {
  PCM_8BIT,
  PCM_16BIT,
  PCM_FLOAT,
  PCM_24BIT_PACKED,
  OTHER,
}

enum class ChannelLayout {
  MONO,
  STEREO,
  OTHER,
}

enum class MixerBehavior {
  DEFAULT,
  BIT_PERFECT,
}

enum class UsbDeviceKind {
  USB_DEVICE,
  USB_HEADSET,
  OTHER,
}

data class AudioPcmFormat(
  val sampleRate: Int,
  val encoding: PcmEncodingKind,
  val channels: ChannelLayout,
)

data class MixerFormatSupport(
  val format: AudioPcmFormat,
  val behavior: MixerBehavior,
)

data class UsbAudioDevice(
  val id: Int,
  val name: String,
  val kind: UsbDeviceKind,
  val sampleRates: List<Int> = emptyList(),
  val mixerFormats: List<MixerFormatSupport> = emptyList(),
)

enum class UsbFallbackReason(val wireValue: String) {
  NONE("none"),
  DISABLED("disabled"),
  NO_USB_DEVICE("no_usb_dac"),
  REQUIRES_ANDROID_14("requires_android_14"),
  MIXER_FORMAT_UNSUPPORTED("mixer_format_unsupported"),
  DSD_SOURCE_UNSUPPORTED("dsd_unsupported"),
  PASSTHROUGH_OR_OFFLOAD_UNSUPPORTED("passthrough_unsupported"),
  MIXER_ATTRIBUTES_REJECTED("mixer_attributes_rejected"),
  PREFERRED_DEVICE_REJECTED("preferred_device_rejected"),
  SAMPLE_RATE_MISMATCH("sample_rate_mismatch"),
  AUDIO_TRACK_FAILED("audio_track_failed"),
}

data class UsbExclusivePlan(
  val requested: Boolean,
  val exclusiveEligible: Boolean,
  val device: UsbAudioDevice?,
  val fallbackReason: UsbFallbackReason,
)

data class MixerAttributeChoice(
  val format: AudioPcmFormat,
  val synthesizeBitPerfect: Boolean,
)

data class UsbExclusiveTrackDecision(
  val useExclusive: Boolean,
  val device: UsbAudioDevice?,
  val mixer: MixerAttributeChoice?,
  val fallbackReason: UsbFallbackReason,
)

object UsbExclusiveAudioPolicy {
  const val BIT_PERFECT_MIN_API = 34
  const val DSD_SUPPORTED = false

  private val DSD_EXTENSIONS = listOf(".dsf", ".dff")

  fun isUsbDevice(kind: UsbDeviceKind): Boolean =
    kind == UsbDeviceKind.USB_DEVICE || kind == UsbDeviceKind.USB_HEADSET

  /**
   * Preferred device id wins when it is still a connected USB output,
   * otherwise the first connected USB DAC is used. Non-USB outputs are never
   * selected for exclusive routing.
   */
  fun selectUsbDevice(
    devices: List<UsbAudioDevice>,
    preferredDeviceId: Int,
  ): UsbAudioDevice? {
    val usbDevices = devices.filter { isUsbDevice(it.kind) }
    if (usbDevices.isEmpty()) return null
    return usbDevices.firstOrNull { it.id == preferredDeviceId } ?: usbDevices.first()
  }

  /** Detects .dsf/.dff URLs or paths without touching the query/fragment. */
  fun isDsdSource(url: String?): Boolean {
    val raw = url?.trim().orEmpty()
    if (raw.isEmpty()) return false
    val path = raw
      .substringBefore('#')
      .substringBefore('?')
      .lowercase()
    return DSD_EXTENSIONS.any { path.endsWith(it) }
  }

  fun evaluateRequest(
    enabled: Boolean,
    apiLevel: Int,
    devices: List<UsbAudioDevice>,
    preferredDeviceId: Int,
  ): UsbExclusivePlan {
    if (!enabled) {
      return UsbExclusivePlan(
        requested = false,
        exclusiveEligible = false,
        device = null,
        fallbackReason = UsbFallbackReason.DISABLED,
      )
    }
    val device = selectUsbDevice(devices, preferredDeviceId)
    if (device == null) {
      return UsbExclusivePlan(
        requested = true,
        exclusiveEligible = false,
        device = null,
        fallbackReason = UsbFallbackReason.NO_USB_DEVICE,
      )
    }
    if (apiLevel < BIT_PERFECT_MIN_API) {
      return UsbExclusivePlan(
        requested = true,
        exclusiveEligible = false,
        device = device,
        fallbackReason = UsbFallbackReason.REQUIRES_ANDROID_14,
      )
    }
    if (device.mixerFormats.none { it.format.sampleRate > 0 }) {
      return UsbExclusivePlan(
        requested = true,
        exclusiveEligible = false,
        device = device,
        fallbackReason = UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED,
      )
    }
    return UsbExclusivePlan(
      requested = true,
      exclusiveEligible = true,
      device = device,
      fallbackReason = UsbFallbackReason.NONE,
    )
  }

  /**
   * Selects a bit-perfect mixer format matching the exact decoded PCM rate,
   * encoding and channel layout. A supported BIT_PERFECT entry is preferred;
   * a matching DEFAULT entry is tried as a fallback because some devices only
   * report the default attribute even though the policy accepts the
   * BIT_PERFECT request. The controller verifies the result before claiming
   * bit-perfect.
   */
  fun chooseMixerAttributes(
    device: UsbAudioDevice,
    format: AudioPcmFormat,
  ): MixerAttributeChoice? {
    if (format.sampleRate <= 0 || format.encoding == PcmEncodingKind.OTHER) {
      return null
    }
    val matching = device.mixerFormats.filter { sameFormat(it.format, format) }
    if (matching.isEmpty()) return null
    val bitPerfect = matching.firstOrNull { it.behavior == MixerBehavior.BIT_PERFECT }
    if (bitPerfect != null) {
      return MixerAttributeChoice(format = format, synthesizeBitPerfect = false)
    }
    val default = matching.firstOrNull { it.behavior == MixerBehavior.DEFAULT } ?: return null
    return MixerAttributeChoice(format = default.format, synthesizeBitPerfect = true)
  }

  fun evaluateAudioTrack(
    plan: UsbExclusivePlan,
    format: AudioPcmFormat?,
    isDsdSource: Boolean,
    tunnelingOrOffload: Boolean,
  ): UsbExclusiveTrackDecision {
    if (!plan.requested) {
      return UsbExclusiveTrackDecision(
        useExclusive = false,
        device = null,
        mixer = null,
        fallbackReason = UsbFallbackReason.DISABLED,
      )
    }
    if (isDsdSource) {
      return UsbExclusiveTrackDecision(
        useExclusive = false,
        device = plan.device,
        mixer = null,
        fallbackReason = UsbFallbackReason.DSD_SOURCE_UNSUPPORTED,
      )
    }
    if (!plan.exclusiveEligible || plan.device == null) {
      return UsbExclusiveTrackDecision(
        useExclusive = false,
        device = plan.device,
        mixer = null,
        fallbackReason = plan.fallbackReason,
      )
    }
    if (tunnelingOrOffload) {
      return UsbExclusiveTrackDecision(
        useExclusive = false,
        device = plan.device,
        mixer = null,
        fallbackReason = UsbFallbackReason.PASSTHROUGH_OR_OFFLOAD_UNSUPPORTED,
      )
    }
    if (format == null || format.sampleRate <= 0) {
      return UsbExclusiveTrackDecision(
        useExclusive = false,
        device = plan.device,
        mixer = null,
        fallbackReason = UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED,
      )
    }
    val mixer = chooseMixerAttributes(plan.device, format)
    if (mixer == null) {
      return UsbExclusiveTrackDecision(
        useExclusive = false,
        device = plan.device,
        mixer = null,
        fallbackReason = UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED,
      )
    }
    return UsbExclusiveTrackDecision(
      useExclusive = true,
      device = plan.device,
      mixer = mixer,
      fallbackReason = UsbFallbackReason.NONE,
    )
  }

  private fun sameFormat(left: AudioPcmFormat, right: AudioPcmFormat): Boolean =
    left.sampleRate == right.sampleRate &&
      left.encoding == right.encoding &&
      left.channels == right.channels
}
