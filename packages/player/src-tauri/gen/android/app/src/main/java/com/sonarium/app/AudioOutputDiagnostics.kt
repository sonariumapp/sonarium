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
      val bluetoothDevices = devices.filter { AudioRoutePolicy.isBluetoothType(it.type) }
      val (active, routeSource) =
        chooseActiveDevice(am, devices, usbDevices, bluetoothDevices)
      val activeIsBluetooth = active != null && AudioRoutePolicy.isBluetoothType(active.type)
      val activeIsUsb = active != null && UsbExclusiveAudioController.isUsbAudioType(active.type)
      val status = SonariumMediaService.usbExclusiveStatus
      val exclusiveSupported = Build.VERSION.SDK_INT >= 34 &&
        usbDevices.any { hasAdvertisedBitPerfectMixer(am, it) }
      val bluetoothSampleRates = active
        ?.takeIf { activeIsBluetooth }
        ?.sampleRates
        ?.toList()
        .orEmpty()
      val bluetoothMaxSampleRate = bluetoothSampleRates.maxOrNull() ?: 0

      JSONObject()
        .put("deviceId", active?.id ?: 0)
        .put("deviceName", active?.productName?.toString() ?: "System output")
        .put("deviceType", AudioRoutePolicy.deviceTypeLabel(active?.type))
        .put("routeSource", routeSource)
        .put("isRemoteOutput", active?.let { AudioRoutePolicy.isRemoteType(it.type) } ?: false)
        .put("isBluetoothOutput", activeIsBluetooth)
        .put("bluetoothDeviceCount", bluetoothDevices.size)
        .put("bluetoothDeviceName", active?.takeIf { activeIsBluetooth }?.productName?.toString() ?: "")
        .put("bluetoothProfile", if (activeIsBluetooth) AudioRoutePolicy.bluetoothProfileLabel(active?.type) else "")
        .put("bluetoothMaxSampleRate", bluetoothMaxSampleRate)
        .put("bluetoothSampleRates", bluetoothSampleRates.joinToString(","))
        .put("isUsbDac", activeIsUsb)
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

  private fun chooseActiveDevice(
    am: AudioManager,
    devices: Array<AudioDeviceInfo>,
    usbDevices: List<AudioDeviceInfo>,
    bluetoothDevices: List<AudioDeviceInfo>,
  ): Pair<AudioDeviceInfo?, String> {
    // The live AudioTrack route is the most reliable source when the native
    // player owns output.
    runCatching { SonariumMediaService.routedOutputDevice() }.getOrNull()?.let {
      return it to "audiotrack"
    }
    // Android 13+ reports the device media attributes route to, including LE
    // Audio / hearing aids that the legacy Bluetooth flags miss.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val attributesRoute = runCatching {
        am.getAudioDevicesForAttributes(mediaAttributes()).firstOrNull()
      }.getOrNull()
      if (attributesRoute != null) {
        return attributesRoute to "attributes"
      }
    }
    if (am.isBluetoothA2dpOn) {
      bluetoothDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }?.let {
        return it to "bluetooth_flag"
      }
      bluetoothDevices.firstOrNull()?.let { return it to "bluetooth_flag" }
    }
    if (am.isBluetoothScoOn) {
      bluetoothDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }?.let {
        return it to "bluetooth_flag"
      }
      bluetoothDevices.firstOrNull()?.let { return it to "bluetooth_flag" }
    }
    usbDevices.firstOrNull()?.let { return it to "device_list" }
    bluetoothDevices.firstOrNull()?.let { return it to "device_list" }
    return devices.firstOrNull() to if (devices.isNotEmpty()) "device_list" else "none"
  }

  private fun mediaAttributes(): android.media.AudioAttributes =
    android.media.AudioAttributes.Builder()
      .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
      .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
      .apply {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
          setAllowedCapturePolicy(android.media.AudioAttributes.ALLOW_CAPTURE_BY_NONE)
        }
      }
      .build()
}
