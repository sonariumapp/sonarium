/*
 * Ported from Team NewPipe (NewPipe) app/src/main/java/org/schabi/newpipe/util/potoken/
 * PoTokenGenerator.kt.
 *
 * Copyright (C) Team NewPipe.
 * NewPipe is free software: you can redistribute it and/or modify it under the
 * terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See https://github.com/TeamNewPipe/NewPipe for the original source.
 */

package com.sonarium.app.youtube.potoken

import android.content.Context
import io.reactivex.rxjava3.core.Single
import java.io.Closeable

interface PoTokenGenerator : Closeable {
  fun generatePoToken(identifier: String): Single<String>

  fun isExpired(): Boolean

  interface Factory {
    fun newPoTokenGenerator(context: Context): Single<PoTokenGenerator>
  }
}
