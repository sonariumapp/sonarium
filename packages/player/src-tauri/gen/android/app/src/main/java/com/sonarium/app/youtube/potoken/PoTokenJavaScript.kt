/*
 * Ported from Team NewPipe (NewPipe) app/src/main/java/org/schabi/newpipe/util/potoken/
 * JavaScriptUtil.kt.
 *
 * Copyright (C) Team NewPipe.
 * NewPipe is free software: you can redistribute it and/or modify it under the
 * terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See https://github.com/TeamNewPipe/NewPipe for the original source.
 *
 * This port replaces the nanojson/okio helpers with Android's org.json and
 * java.util.Base64 so it stays independent of the NewPipe app module.
 */

package com.sonarium.app.youtube.potoken

import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/** Parses Create endpoint output into an object embeddable in JavaScript. */
fun parseChallengeData(rawChallengeData: String): String {
  val scrambled = JSONArray(rawChallengeData)

  val challengeData =
    if (scrambled.length() > 1 && scrambled.opt(1) is String) {
      JSONArray(descramble(scrambled.getString(1)))
    } else {
      scrambled.getJSONArray(0)
    }

  val messageId = challengeData.getString(0)
  val interpreterHash = challengeData.getString(3)
  val program = challengeData.getString(4)
  val globalName = challengeData.getString(5)
  val clientExperimentsStateBlob = challengeData.getString(7)

  val interpreterJavascript =
    JSONObject()
      .put(
        "privateDoNotAccessOrElseSafeScriptWrappedValue",
        firstString(challengeData.optJSONArray(1)) ?: JSONObject.NULL,
      )
      .put(
        "privateDoNotAccessOrElseTrustedResourceUrlWrappedValue",
        firstString(challengeData.optJSONArray(2)) ?: JSONObject.NULL,
      )

  return JSONObject()
    .put("messageId", messageId)
    .put("interpreterJavascript", interpreterJavascript)
    .put("interpreterHash", interpreterHash)
    .put("program", program)
    .put("globalName", globalName)
    .put("clientExperimentsStateBlob", clientExperimentsStateBlob)
    .toString()
}

/**
 * Parses GenerateIT output into a JavaScript `Uint8Array` and the token
 * duration in seconds.
 */
fun parseIntegrityTokenData(rawIntegrityTokenData: String): Pair<String, Long> {
  val integrityTokenData = JSONArray(rawIntegrityTokenData)
  return base64ToU8(integrityTokenData.getString(0)) to integrityTokenData.getLong(1)
}

/** Converts a string identifier to a JavaScript `Uint8Array`. */
fun stringToU8(identifier: String): String {
  return newUint8Array(identifier.toByteArray(Charsets.UTF_8))
}

/**
 * Converts the comma separated byte output of the JavaScript `obtainPoToken()`
 * call into the URL-safe base64 representation used by poTokens.
 */
fun u8ToBase64(poToken: String): String {
  val bytes =
    poToken
      .split(",")
      .filter { it.isNotBlank() }
      .map { it.trim().toInt().toByte() }
      .toByteArray()
  return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}

private fun firstString(array: JSONArray?): String? {
  if (array == null) return null
  for (index in 0 until array.length()) {
    val value = array.opt(index)
    if (value is String) return value
  }
  return null
}

/** Decodes a scrambled challenge by base64 decoding and adding 97 to each byte. */
private fun descramble(scrambledChallenge: String): String {
  val decoded = base64ToByteString(scrambledChallenge)
  return decoded.map { (it + 97).toByte() }.toByteArray().decodeToString()
}

/** Decodes YouTube's URL-safe base64 and returns a JavaScript `Uint8Array`. */
private fun base64ToU8(base64: String): String {
  return newUint8Array(base64ToByteString(base64))
}

private fun newUint8Array(contents: ByteArray): String {
  return "new Uint8Array([" + contents.joinToString(separator = ",") { it.toUByte().toString() } + "])"
}

private fun base64ToByteString(base64: String): ByteArray {
  var normalized = base64.replace('-', '+').replace('_', '/').replace('.', '=')
  while (normalized.length % 4 != 0) {
    normalized += "="
  }
  return Base64.getDecoder().decode(normalized)
}
