/*
 * Ported from Team NewPipe (NewPipe) app/src/main/java/org/schabi/newpipe/util/potoken/
 * PoTokenException.kt.
 *
 * Copyright (C) Team NewPipe.
 * NewPipe is free software: you can redistribute it and/or modify it under the
 * terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See https://github.com/TeamNewPipe/NewPipe for the original source.
 */

package com.sonarium.app.youtube.potoken

class PoTokenException(message: String) : Exception(message)

/** Thrown when the system WebView is broken or too old to run BotGuard. */
class BadWebViewException(message: String) : Exception(message)

fun buildExceptionForJsError(error: String): Exception {
  return if (error.contains("SyntaxError")) {
    BadWebViewException(error)
  } else {
    PoTokenException(error)
  }
}
