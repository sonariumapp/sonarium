package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UsbExclusiveAudioPolicyTest {
  private val stereo16 = AudioPcmFormat(
    sampleRate = 44_100,
    encoding = PcmEncodingKind.PCM_16BIT,
    channels = ChannelLayout.STEREO,
  )

  private fun dac(
    id: Int = 7,
    name: String = "Test DAC",
    kind: UsbDeviceKind = UsbDeviceKind.USB_DEVICE,
    formats: List<MixerFormatSupport> = listOf(
      MixerFormatSupport(stereo16, MixerBehavior.BIT_PERFECT),
    ),
  ) = UsbAudioDevice(
    id = id,
    name = name,
    kind = kind,
    sampleRates = listOf(44_100, 48_000, 96_000),
    mixerFormats = formats,
  )

  @Test
  fun selectsPreferredUsbDeviceAndIgnoresNonUsbOutputs() {
    val speaker = UsbAudioDevice(1, "Speaker", UsbDeviceKind.OTHER)
    val firstUsb = dac(id = 2, name = "First")
    val secondUsb = dac(id = 3, name = "Second", kind = UsbDeviceKind.USB_HEADSET)
    val devices = listOf(speaker, firstUsb, secondUsb)

    assertEquals(3, UsbExclusiveAudioPolicy.selectUsbDevice(devices, 3)?.id)
    assertEquals(2, UsbExclusiveAudioPolicy.selectUsbDevice(devices, 99)?.id)
    assertNull(UsbExclusiveAudioPolicy.selectUsbDevice(listOf(speaker), 1))
  }

  @Test
  fun disabledRequestIsNotExclusive() {
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = false,
      apiLevel = 35,
      devices = listOf(dac()),
      preferredDeviceId = 0,
    )

    assertFalse(plan.requested)
    assertFalse(plan.exclusiveEligible)
    assertEquals(UsbFallbackReason.DISABLED, plan.fallbackReason)
  }

  @Test
  fun fallsBackWhenNoUsbDacIsConnected() {
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = true,
      apiLevel = 35,
      devices = listOf(UsbAudioDevice(1, "Speaker", UsbDeviceKind.OTHER)),
      preferredDeviceId = 0,
    )

    assertTrue(plan.requested)
    assertFalse(plan.exclusiveEligible)
    assertEquals(UsbFallbackReason.NO_USB_DEVICE, plan.fallbackReason)
  }

  @Test
  fun requiresAndroid14ForBitPerfectMixerAttributes() {
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = true,
      apiLevel = 33,
      devices = listOf(dac()),
      preferredDeviceId = 7,
    )

    assertTrue(plan.requested)
    assertFalse(plan.exclusiveEligible)
    assertEquals(7, plan.device?.id)
    assertEquals(UsbFallbackReason.REQUIRES_ANDROID_14, plan.fallbackReason)
  }

  @Test
  fun fallsBackWhenDacAdvertisesNoMixerFormats() {
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = true,
      apiLevel = 34,
      devices = listOf(dac(formats = emptyList())),
      preferredDeviceId = 0,
    )

    assertTrue(plan.requested)
    assertFalse(plan.exclusiveEligible)
    assertEquals(UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED, plan.fallbackReason)
  }

  @Test
  fun eligibleRequestKeepsSelectedDevice() {
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = true,
      apiLevel = 34,
      devices = listOf(dac()),
      preferredDeviceId = 7,
    )

    assertTrue(plan.requested)
    assertTrue(plan.exclusiveEligible)
    assertEquals(7, plan.device?.id)
    assertEquals(UsbFallbackReason.NONE, plan.fallbackReason)
  }

  @Test
  fun choosesExactBitPerfectMixerFormat() {
    val device = dac(
      formats = listOf(
        MixerFormatSupport(stereo16, MixerBehavior.BIT_PERFECT),
        MixerFormatSupport(
          stereo16.copy(sampleRate = 48_000),
          MixerBehavior.DEFAULT,
        ),
      ),
    )

    val choice = UsbExclusiveAudioPolicy.chooseMixerAttributes(device, stereo16)

    assertTrue(choice != null)
    assertEquals(stereo16, choice?.format)
    assertFalse(choice?.synthesizeBitPerfect ?: true)
  }

  @Test
  fun synthesizesBitPerfectFromMatchingDefaultFormatWhenNeeded() {
    val device = dac(
      formats = listOf(
        MixerFormatSupport(stereo16, MixerBehavior.DEFAULT),
      ),
    )

    val choice = UsbExclusiveAudioPolicy.chooseMixerAttributes(device, stereo16)

    assertTrue(choice != null)
    assertEquals(stereo16, choice?.format)
    assertTrue(choice?.synthesizeBitPerfect == true)
  }

  @Test
  fun rejectsMismatchedSampleRateEncodingOrChannels() {
    val device = dac(
      formats = listOf(MixerFormatSupport(stereo16, MixerBehavior.BIT_PERFECT)),
    )

    assertNull(
      UsbExclusiveAudioPolicy.chooseMixerAttributes(
        device,
        stereo16.copy(sampleRate = 96_000),
      ),
    )
    assertNull(
      UsbExclusiveAudioPolicy.chooseMixerAttributes(
        device,
        stereo16.copy(encoding = PcmEncodingKind.PCM_FLOAT),
      ),
    )
    assertNull(
      UsbExclusiveAudioPolicy.chooseMixerAttributes(
        device,
        stereo16.copy(channels = ChannelLayout.MONO),
      ),
    )
  }

  @Test
  fun trackDecisionRequiresEligiblePlanAndMatchingFormat() {
    val device = dac()
    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = true,
      apiLevel = 34,
      devices = listOf(device),
      preferredDeviceId = 0,
    )

    val active = UsbExclusiveAudioPolicy.evaluateAudioTrack(
      plan = plan,
      format = stereo16,
      isDsdSource = false,
      tunnelingOrOffload = false,
    )
    assertTrue(active.useExclusive)
    assertEquals(UsbFallbackReason.NONE, active.fallbackReason)

    val mismatched = UsbExclusiveAudioPolicy.evaluateAudioTrack(
      plan = plan,
      format = stereo16.copy(sampleRate = 192_000),
      isDsdSource = false,
      tunnelingOrOffload = false,
    )
    assertFalse(mismatched.useExclusive)
    assertEquals(UsbFallbackReason.MIXER_FORMAT_UNSUPPORTED, mismatched.fallbackReason)

    val offload = UsbExclusiveAudioPolicy.evaluateAudioTrack(
      plan = plan,
      format = stereo16,
      isDsdSource = false,
      tunnelingOrOffload = true,
    )
    assertFalse(offload.useExclusive)
    assertEquals(
      UsbFallbackReason.PASSTHROUGH_OR_OFFLOAD_UNSUPPORTED,
      offload.fallbackReason,
    )
  }

  @Test
  fun dsdSourcesAreDetectedAndAlwaysFallBack() {
    assertTrue(UsbExclusiveAudioPolicy.isDsdSource("file:///music/track.dsf"))
    assertTrue(UsbExclusiveAudioPolicy.isDsdSource("https://example.com/a.DFF?token=1"))
    assertFalse(UsbExclusiveAudioPolicy.isDsdSource("file:///music/track.flac"))
    assertFalse(UsbExclusiveAudioPolicy.isDsdSource("file:///music/track.dsf.txt"))
    assertFalse(UsbExclusiveAudioPolicy.isDsdSource(null))

    val plan = UsbExclusiveAudioPolicy.evaluateRequest(
      enabled = true,
      apiLevel = 34,
      devices = listOf(dac()),
      preferredDeviceId = 0,
    )
    val dsd = UsbExclusiveAudioPolicy.evaluateAudioTrack(
      plan = plan,
      format = stereo16,
      isDsdSource = true,
      tunnelingOrOffload = false,
    )
    assertFalse(dsd.useExclusive)
    assertEquals(UsbFallbackReason.DSD_SOURCE_UNSUPPORTED, dsd.fallbackReason)
    assertFalse(UsbExclusiveAudioPolicy.DSD_SUPPORTED)
  }
}
