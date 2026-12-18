package com.sonarium.app

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioMixerAttributes
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * Shared bridge diagnostics for the current Android output route and the
 * optional exclusive USB path. Read-only; never touches playback state.
 */
object AudioOutputDiagnostics {
  fun describe(context: Context): String {
    return try {
      val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      val usbDevices = devices.filter { UsbExclusiveAudioController.isUsbAudioType(it.type) }
      val usb = usbDevices.firstOrNull()
      val active = usb ?: devices.firstOrNull()
      val status = SonariumMediaService.usbExclusiveStatus
      val exclusiveSupported = Build.VERSION.SDK_INT >= 34 &&
        usbDevices.any { hasAdvertisedBitPerfectMixer(am, it) }

      JSONObject()
        .put("deviceName", active?.productName?.toString() ?: "System output")
        .put("deviceType", deviceTypeLabel(active?.type))
        .put("isUsbDac", usb != null)
        .put("usbDeviceCount", usbDevices.size)
        .put("sampleRate", am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull() ?: 0)
        .put("framesPerBuffer", am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)?.toIntOrNull() ?: 0)
        .put("supportedSampleRates", active?.sampleRates?.joinToString(",") ?: "")
        .put("apiLevel", Build.VERSION.SDK_INT)
        .put("exclusiveUsbSupported", exclusiveSupported)
        .put("exclusiveRequested", status?.requested ?: false)
        .put("exclusiveMode", status?.mode ?: "android_mixer")
        .put("exclusiveActive", status?.exclusiveActive ?: false)
        .put("bitPerfectMixer", status?.bitPerfectMixer ?: false)
        .put("exclusiveDeviceId", status?.deviceId ?: 0)
        .put("exclusiveDeviceName", status?.deviceName ?: "")
        .put("exclusiveFallbackReason", status?.fallbackReason ?: UsbFallbackReason.DISABLED.wireValue)
        .put("exclusiveSampleRate", status?.sampleRate ?: 0)
        .put("exclusiveEncoding", status?.encoding ?: "")
        .put("exclusiveChannels", status?.channels ?: 0)
        .put("exclusiveSampleRateMatched", status?.sampleRateMatched ?: false)
        .put("exclusiveDspBypassed", status?.dspBypassed ?: false)
        .put("exclusiveVolumeScale", (status?.volumeScale ?: 1f).toDouble())
        .put("exclusiveRoutedDeviceType", status?.routedDeviceType ?: "unknown")
        .put("exclusiveDsdSource", status?.dsdSource ?: false)
        .put("dsdSupported", false)
        .toString()
    } catch (e: Exception) {
      JSONObject().put("error", e.message ?: "unavailable").toString()
    }
  }

  fun usbDevices(context: Context): String {
    return try {
      val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      val array = JSONArray()
      devices
        .filter { UsbExclusiveAudioController.isUsbAudioType(it.type) }
        .forEach { device ->
          val mixerFormats = if (Build.VERSION.SDK_INT >= 34) {
            supportedMixerFormats(am, device)
          } else {
            emptyList()
          }
          array.put(
            JSONObject()
              .put("id", device.id)
              .put("name", device.productName?.toString() ?: "USB DAC")
              .put(
                "type",
                if (device.type == AudioDeviceInfo.TYPE_USB_HEADSET) "usb_headset" else "usb",
              )
              .put("sampleRates", JSONArray(device.sampleRates?.toList() ?: emptyList<Int>()))
              .put(
                "bitPerfectMixerSupported",
                mixerFormats.any { (_, behavior) -> behavior == MixerBehavior.BIT_PERFECT },
              )
              .put(
                "mixerFormatCount",
                mixerFormats.size,
              ),
          )
        }
      array.toString()
    } catch (_: Exception) {
      "[]"
    }
  }

  /**
   * Reads the advertised mixer attributes for a USB output. Kept separate
   * from the policy so unit tests can exercise format selection without an
   * Android audio stack.
   */
  private fun supportedMixerFormats(
    am: AudioManager,
    device: AudioDeviceInfo,
  ): List<Pair<AudioPcmFormat, MixerBehavior>> {
    if (Build.VERSION.SDK_INT < 34) return emptyList()
    return runCatching {
      val attributes = am.getSupportedMixerAttributes(device) ?: emptyList()
      attributes.mapNotNull { entry ->
        val format = entry.format ?: return@mapNotNull null
        val encoding = when (format.encoding) {
          AudioFormat.ENCODING_PCM_8BIT -> PcmEncodingKind.PCM_8BIT
          AudioFormat.ENCODING_PCM_16BIT -> PcmEncodingKind.PCM_16BIT
          AudioFormat.ENCODING_PCM_FLOAT -> PcmEncodingKind.PCM_FLOAT
          AudioFormat.ENCODING_PCM_24BIT_PACKED -> PcmEncodingKind.PCM_24BIT_PACKED
          else -> PcmEncodingKind.OTHER
        }
        val channels = when (format.channelMask) {
          AudioFormat.CHANNEL_OUT_MONO -> ChannelLayout.MONO
          AudioFormat.CHANNEL_OUT_STEREO -> ChannelLayout.STEREO
          else -> ChannelLayout.OTHER
        }
        AudioPcmFormat(format.sampleRate, encoding, channels) to
          if (entry.mixerBehavior == AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT) {
            MixerBehavior.BIT_PERFECT
          } else {
            MixerBehavior.DEFAULT
          }
      }
    }.getOrDefault(emptyList())
  }

  private fun hasAdvertisedBitPerfectMixer(
    am: AudioManager,
    device: AudioDeviceInfo,
  ): Boolean =
    Build.VERSION.SDK_INT >= 34 &&
      supportedMixerFormats(am, device).any { it.second == MixerBehavior.BIT_PERFECT }

  private fun deviceTypeLabel(type: Int?): String = when (type) {
    AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET -> "usb"
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth"
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    else -> "system"
  }
}
