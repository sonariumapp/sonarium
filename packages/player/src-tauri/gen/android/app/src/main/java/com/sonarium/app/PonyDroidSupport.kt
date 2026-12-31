package com.sonarium.app

/**
 * Pure PonyDroidOS / Kyocera KYF42 helpers. No Android framework calls so
 * unit tests can cover the detection and key mapping without a device.
 */
object PonyDroidSupport {
  enum class KeypadAction {
    DPAD_UP,
    DPAD_DOWN,
    DPAD_LEFT,
    DPAD_RIGHT,
    DPAD_UP_LEFT,
    DPAD_UP_RIGHT,
    DPAD_DOWN_LEFT,
    DPAD_DOWN_RIGHT,
    ACTIVATE,
    BACK,
    CLEAR,
    DIGIT,
    STAR,
    POUND,
    CALL,
    ENDCALL,
    F1,
    F2,
    F3,
    F4,
    SIDE_KEY_F12,
    MEDIA_PLAY_PAUSE,
    MEDIA_NEXT,
    MEDIA_PREVIOUS,
    MEDIA_STOP,
    VOLUME_UP,
    VOLUME_DOWN,
    VOLUME_MUTE,
    OTHER,
  }

  // Android KeyEvent constants, kept local so this file stays pure Kotlin.
  private const val KEYCODE_BACK = 4
  private const val KEYCODE_CALL = 5
  private const val KEYCODE_ENDCALL = 6
  private const val KEYCODE_0 = 7
  private const val KEYCODE_9 = 16
  private const val KEYCODE_STAR = 17
  private const val KEYCODE_POUND = 18
  private const val KEYCODE_DPAD_UP = 19
  private const val KEYCODE_DPAD_DOWN = 20
  private const val KEYCODE_DPAD_LEFT = 21
  private const val KEYCODE_DPAD_RIGHT = 22
  private const val KEYCODE_VOLUME_UP = 24
  private const val KEYCODE_VOLUME_DOWN = 25
  private const val KEYCODE_CLEAR = 28
  private const val KEYCODE_ENTER = 66
  private const val KEYCODE_DEL = 67
  private const val KEYCODE_HEADSETHOOK = 79
  private const val KEYCODE_MEDIA_PLAY_PAUSE = 85
  private const val KEYCODE_MEDIA_STOP = 86
  private const val KEYCODE_MEDIA_NEXT = 87
  private const val KEYCODE_MEDIA_PREVIOUS = 88
  private const val KEYCODE_MEDIA_PLAY = 126
  private const val KEYCODE_MEDIA_PAUSE = 127
  private const val KEYCODE_F1 = 131
  private const val KEYCODE_F4 = 134
  private const val KEYCODE_F12 = 142
  private const val KEYCODE_NUMPAD_ENTER = 160
  private const val KEYCODE_VOLUME_MUTE = 164
  private const val KEYCODE_DPAD_UP_LEFT = 268
  private const val KEYCODE_DPAD_DOWN_LEFT = 269
  private const val KEYCODE_DPAD_UP_RIGHT = 270
  private const val KEYCODE_DPAD_DOWN_RIGHT = 271
  private const val KEYCODE_DPAD_CENTER = 23

  fun isKyf42(
    manufacturer: String?,
    model: String?,
    device: String? = null,
    product: String? = null,
  ): Boolean {
    val m = model?.trim()?.lowercase().orEmpty()
    val d = device?.trim()?.lowercase().orEmpty()
    val p = product?.trim()?.lowercase().orEmpty()
    val maker = manufacturer?.trim()?.lowercase().orEmpty()
    if (m == "kyf42" || m.startsWith("kyf42") || d == "kyf42" || p.contains("kyf42")) {
      return true
    }
    return maker == "kyocera" && m.contains("kyf42")
  }

  fun isLowRam(activityManagerLowRam: Boolean, totalMemBytes: Long? = null): Boolean {
    if (activityManagerLowRam) return true
    // PonyDroidOS R runs the 1 GB Go config; allow a little headroom for the
    // kernel reserved carve-out that TotalMem reports lower.
    return totalMemBytes != null && totalMemBytes in 1..(1536L * 1024L * 1024L)
  }

  /** Linux key codes (the first column in a .kl file) used by our keylayout. */
  fun actionForLinuxKeyCode(linuxCode: Int): KeypadAction = when (linuxCode) {
    103 -> KeypadAction.DPAD_UP
    108 -> KeypadAction.DPAD_DOWN
    105 -> KeypadAction.DPAD_LEFT
    106 -> KeypadAction.DPAD_RIGHT
    28 -> KeypadAction.ACTIVATE
    59 -> KeypadAction.F1
    60 -> KeypadAction.F2
    61 -> KeypadAction.F3
    62 -> KeypadAction.F4
    169 -> KeypadAction.CALL
    355 -> KeypadAction.CLEAR
    in 512..521 -> KeypadAction.DIGIT
    522 -> KeypadAction.STAR
    523 -> KeypadAction.POUND
    622 -> KeypadAction.DPAD_UP_RIGHT
    623 -> KeypadAction.DPAD_DOWN_RIGHT
    624 -> KeypadAction.DPAD_UP_LEFT
    625 -> KeypadAction.DPAD_DOWN_LEFT
    else -> KeypadAction.OTHER
  }

  fun actionForKeyCode(keyCode: Int): KeypadAction = when (keyCode) {
    KEYCODE_DPAD_UP -> KeypadAction.DPAD_UP
    KEYCODE_DPAD_DOWN -> KeypadAction.DPAD_DOWN
    KEYCODE_DPAD_LEFT -> KeypadAction.DPAD_LEFT
    KEYCODE_DPAD_RIGHT -> KeypadAction.DPAD_RIGHT
    KEYCODE_DPAD_UP_LEFT -> KeypadAction.DPAD_UP_LEFT
    KEYCODE_DPAD_UP_RIGHT -> KeypadAction.DPAD_UP_RIGHT
    KEYCODE_DPAD_DOWN_LEFT -> KeypadAction.DPAD_DOWN_LEFT
    KEYCODE_DPAD_DOWN_RIGHT -> KeypadAction.DPAD_DOWN_RIGHT
    KEYCODE_DPAD_CENTER, KEYCODE_ENTER, KEYCODE_NUMPAD_ENTER -> KeypadAction.ACTIVATE
    KEYCODE_BACK -> KeypadAction.BACK
    KEYCODE_DEL, KEYCODE_CLEAR -> KeypadAction.CLEAR
    in KEYCODE_0..KEYCODE_9 -> KeypadAction.DIGIT
    KEYCODE_STAR -> KeypadAction.STAR
    KEYCODE_POUND -> KeypadAction.POUND
    KEYCODE_CALL -> KeypadAction.CALL
    KEYCODE_ENDCALL -> KeypadAction.ENDCALL
    KEYCODE_F1 -> KeypadAction.F1
    KEYCODE_F1 + 1 -> KeypadAction.F2
    KEYCODE_F1 + 2 -> KeypadAction.F3
    KEYCODE_F4 -> KeypadAction.F4
    KEYCODE_F12 -> KeypadAction.SIDE_KEY_F12
    KEYCODE_MEDIA_PLAY_PAUSE, KEYCODE_MEDIA_PLAY, KEYCODE_MEDIA_PAUSE,
    KEYCODE_HEADSETHOOK,
    -> KeypadAction.MEDIA_PLAY_PAUSE
    KEYCODE_MEDIA_NEXT -> KeypadAction.MEDIA_NEXT
    KEYCODE_MEDIA_PREVIOUS -> KeypadAction.MEDIA_PREVIOUS
    KEYCODE_MEDIA_STOP -> KeypadAction.MEDIA_STOP
    KEYCODE_VOLUME_UP -> KeypadAction.VOLUME_UP
    KEYCODE_VOLUME_DOWN -> KeypadAction.VOLUME_DOWN
    KEYCODE_VOLUME_MUTE -> KeypadAction.VOLUME_MUTE
    else -> KeypadAction.OTHER
  }

  /** JS KeyboardEvent.key value the WebView keypad handler listens for. */
  fun jsKeyForAction(action: KeypadAction): String? = when (action) {
    KeypadAction.DPAD_UP -> "ArrowUp"
    KeypadAction.DPAD_DOWN -> "ArrowDown"
    KeypadAction.DPAD_LEFT -> "ArrowLeft"
    KeypadAction.DPAD_RIGHT -> "ArrowRight"
    KeypadAction.DPAD_UP_LEFT -> "ArrowLeft"
    KeypadAction.DPAD_UP_RIGHT -> "ArrowRight"
    KeypadAction.DPAD_DOWN_LEFT -> "ArrowLeft"
    KeypadAction.DPAD_DOWN_RIGHT -> "ArrowRight"
    KeypadAction.ACTIVATE -> "Enter"
    KeypadAction.BACK -> "Escape"
    KeypadAction.CLEAR -> "Backspace"
    KeypadAction.STAR -> "*"
    KeypadAction.POUND -> "#"
    KeypadAction.F1 -> "F1"
    KeypadAction.F2 -> "F2"
    KeypadAction.F3 -> "F3"
    KeypadAction.F4 -> "F4"
    KeypadAction.SIDE_KEY_F12 -> "F12"
    KeypadAction.MEDIA_PLAY_PAUSE -> "MediaPlayPause"
    KeypadAction.MEDIA_NEXT -> "MediaTrackNext"
    KeypadAction.MEDIA_PREVIOUS -> "MediaTrackPrevious"
    KeypadAction.VOLUME_UP -> "AudioVolumeUp"
    KeypadAction.VOLUME_DOWN -> "AudioVolumeDown"
    KeypadAction.VOLUME_MUTE -> "AudioVolumeMute"
    else -> null
  }

  fun digitForKeyCode(keyCode: Int): Char? =
    if (keyCode in KEYCODE_0..KEYCODE_9) ('0' + (keyCode - KEYCODE_0)) else null
}
