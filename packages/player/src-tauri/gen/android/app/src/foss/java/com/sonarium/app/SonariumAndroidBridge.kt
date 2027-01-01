package com.sonarium.app

import android.Manifest
import android.util.Base64
import android.util.Log
import android.content.ContentUris
import android.content.pm.PackageManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.JavascriptInterface
import java.io.File
import org.json.JSONObject

/**
 * FOSS flavor bridge. Deliberately contains no APK self-update code and the
 * foss build declares no REQUEST_INSTALL_PACKAGES permission (F-Droid safe).
 */
class SonariumAndroidBridge(
  private val context: Context,
  private val onShakeConfig: (Boolean, String) -> Unit,
  private val onLightSystemBars: (Boolean) -> Unit,
) {
  @JavascriptInterface
  fun isPowerSaveMode(): Boolean {
    return try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      pm?.isPowerSaveMode ?: false
    } catch (_: Throwable) {
      false
    }
  }

  @JavascriptInterface
  fun getAudioOutputInfo(): String = AudioOutputDiagnostics.describe(context)

  @JavascriptInterface
  fun getUsbAudioDevices(): String = AudioOutputDiagnostics.usbDevices(context)

  @JavascriptInterface
  fun getManufacturer(): String = Build.MANUFACTURER ?: ""

  @JavascriptInterface
  fun getDeviceModel(): String = Build.MODEL ?: ""

  @JavascriptInterface
  fun getVendorInfo(): String = VendorSettingsLauncher.vendorInfoJson(context)

  @JavascriptInterface
  fun hasNotificationPermission(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
      PackageManager.PERMISSION_GRANTED

  @JavascriptInterface
  fun requestNotificationPermission(): Boolean {
    if (hasNotificationPermission()) return true
    return try {
      MainActivity.current?.requestNotificationPermission() ?: false
    } catch (_: Throwable) {
      false
    }
  }

  private fun localAudioPermission(): String =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      Manifest.permission.READ_MEDIA_AUDIO
    } else {
      Manifest.permission.READ_EXTERNAL_STORAGE
    }

  @JavascriptInterface
  fun hasLocalAudioPermission(): Boolean =
    context.checkSelfPermission(localAudioPermission()) ==
      PackageManager.PERMISSION_GRANTED

  @JavascriptInterface
  fun requestLocalAudioPermission(): Boolean {
    if (hasLocalAudioPermission()) return true
    return try {
      MainActivity.current?.requestLocalAudioPermission() ?: false
    } catch (_: Throwable) {
      false
    }
  }

  @JavascriptInterface
  fun openNotificationSettings(): Boolean =
    VendorSettingsLauncher.open(context, SettingsTargetKind.NOTIFICATION)

  @JavascriptInterface
  fun openAppSettings(): Boolean =
    VendorSettingsLauncher.open(context, SettingsTargetKind.APP_DETAILS)

  @JavascriptInterface
  fun openAutostartSettings(): Boolean =
    VendorSettingsLauncher.open(context, SettingsTargetKind.AUTOSTART)

  @JavascriptInterface
  fun openMiuiBatterySettings(): Boolean =
    VendorSettingsLauncher.open(context, SettingsTargetKind.BATTERY)

  @JavascriptInterface
  fun isLowRamDevice(): Boolean =
    (context.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager)
      ?.isLowRamDevice == true

  @JavascriptInterface
  fun isIgnoringBatteryOptimizations(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      pm?.isIgnoringBatteryOptimizations(context.packageName) ?: true
    } else {
      true
    }
  }

  @JavascriptInterface
  fun requestIgnoreBatteryOptimizations() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      try {
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
      } catch (_: Exception) {
        try {
          val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          context.startActivity(fallback)
        } catch (_: Exception) {}
      }
    }
  }

  @JavascriptInterface
  fun setShakeToSkip(enabled: Boolean, sensitivity: String) {
    onShakeConfig(enabled, sensitivity)
  }

  @JavascriptInterface
  fun setLightSystemBars(light: Boolean) {
    onLightSystemBars(light)
  }

  /** Current system bar/cutout insets, nav mode and display metrics in dp. */
  @JavascriptInterface
  fun getLayoutMetrics(): String {
    return try {
      MainActivity.current?.layoutMetricsJson() ?: "{}"
    } catch (_: Throwable) {
      "{}"
    }
  }

  /** Drops any persisted WebView pinch zoom before the UI rescales. */
  @JavascriptInterface
  fun resetWebViewZoom() {
    try {
      MainActivity.current?.resetWebViewZoom()
    } catch (_: Throwable) {
      // Activity unavailable.
    }
  }

  /** Opens the native Android Share Sheet for sharing a song or playlist link/text. */
  @JavascriptInterface
  fun shareText(title: String, text: String): String {
    return try {
      val shareIntent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        if (title.isNotBlank()) {
          putExtra(Intent.EXTRA_SUBJECT, title)
          putExtra(Intent.EXTRA_TITLE, title)
        }
        putExtra(Intent.EXTRA_TEXT, text)
      }
      val chooser = Intent.createChooser(
        shareIntent,
        title.ifBlank { "Share from Sonarium" },
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(chooser)
      "OK"
    } catch (e: Exception) {
      "ERROR:${e.message ?: e.toString()}"
    }
  }

  @JavascriptInterface
  fun updateMediaSession(
    title: String,
    artist: String,
    album: String,
    artworkUrl: String,
    isPlaying: Boolean,
    positionMs: Double,
    durationMs: Double,
    hasPrevious: Boolean,
    hasNext: Boolean,
    lyricsLrc: String,
    lyricsPlain: String,
    lyricsOffsetMs: Double,
  ) {
    SonariumMediaService.update(
      context,
      SonariumMediaService.NowPlaying(
        title = title.ifBlank { "Unknown track" },
        artist = artist,
        album = album,
        artworkUrl = artworkUrl,
        isPlaying = isPlaying,
        positionMs = positionMs.toLong().coerceAtLeast(0),
        durationMs = durationMs.toLong().coerceAtLeast(0),
        hasPrevious = hasPrevious,
        hasNext = hasNext,
        lyricsLrc = lyricsLrc,
        lyricsPlain = lyricsPlain,
        lyricsOffsetMs = lyricsOffsetMs.toLong(),
      ),
    )
  }

  /**
   * Lyrics usually arrive after the track metadata. Keep the session extras
   * current without re-sending the whole NowPlaying snapshot.
   */
  @JavascriptInterface
  fun updateMediaSessionLyrics(lrc: String, plain: String, offsetMs: Double) {
    SonariumMediaService.updateLyrics(lrc, plain, offsetMs.toLong())
  }

  @JavascriptInterface
  fun updateMediaSessionAlbumArtist(albumArtist: String) {
    SonariumMediaService.updateAlbumArtist(albumArtist)
  }

  @JavascriptInterface
  fun updateMediaSessionWithAlbumArtist(
    title: String,
    artist: String,
    album: String,
    albumArtist: String,
    artworkUrl: String,
    isPlaying: Boolean,
    positionMs: Double,
    durationMs: Double,
    hasPrevious: Boolean,
    hasNext: Boolean,
    lyricsLrc: String,
    lyricsPlain: String,
    lyricsOffsetMs: Double,
  ) {
    SonariumMediaService.update(
      context,
      SonariumMediaService.NowPlaying(
        title = title.ifBlank { "Unknown track" },
        artist = artist,
        album = album,
        artworkUrl = artworkUrl,
        isPlaying = isPlaying,
        positionMs = positionMs.toLong().coerceAtLeast(0),
        durationMs = durationMs.toLong().coerceAtLeast(0),
        hasPrevious = hasPrevious,
        hasNext = hasNext,
        lyricsLrc = lyricsLrc,
        lyricsPlain = lyricsPlain,
        lyricsOffsetMs = lyricsOffsetMs.toLong(),
        albumArtist = albumArtist,
      ),
    )
  }

  @JavascriptInterface
  fun refreshMediaShield() {
    try { SonariumMediaService.refreshPrivacyShield() } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetLibrary(itemsJson: String) {
    try { SonariumMediaService.setLibrary(itemsJson) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun openExternalUrl(url: String) {
    // Only allow web links out of the bridge; never intent schemes.
    val uri = Uri.parse(url)
    if (uri.scheme?.lowercase() !in setOf("http", "https")) return
    try {
      val intent = Intent(Intent.ACTION_VIEW, uri).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun exportBackup(contentBase64: String, displayName: String): String {
    return try {
      val bytes = Base64.decode(contentBase64, Base64.DEFAULT)
      val safeName = displayName
        .replace(Regex("[/\\\\:*?\"<>|]"), "_")
        .trim()
        .trim('.')
        .ifEmpty { "sonarium-backup.snb" }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
          put(MediaStore.Downloads.DISPLAY_NAME, safeName)
          put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream")
          put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Sonarium")
          put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: return "ERROR: MediaStore insert returned null"
        resolver.openOutputStream(uri)?.use { it.write(bytes) }
          ?: return "ERROR: failed to open MediaStore output stream"
        resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        "OK:$uri"
      } else {
        @Suppress("DEPRECATION")
        val pubDir = File(
          Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
          "Sonarium",
        )
        pubDir.mkdirs()
        val dest = File(pubDir, safeName)
        dest.writeBytes(bytes)
        "OK:${dest.absolutePath}"
      }
    } catch (e: Exception) {
      "ERROR:${e.message ?: e.toString()}"
    }
  }

  @JavascriptInterface
  fun clearMediaSession() {
    SonariumMediaService.stop(context)
  }

  // Native playback (Media3/ExoPlayer). The WebView stays the UI + queue owner;
  // audio itself is played by SonariumMediaService.
  @JavascriptInterface
  fun playbackSetSource(url: String, startPositionMs: Double) {
    try {
      SonariumMediaService.setSource(context, url, startPositionMs.toLong())
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetQueue(itemsJson: String, startIndex: Int) {
    try {
      SonariumMediaService.setQueue(context, itemsJson, startIndex)
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackClearQueue() {
    try { SonariumMediaService.clearQueue(context) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackPlay() {
    try { SonariumMediaService.play(context) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackPause() {
    try { SonariumMediaService.pause(context) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSeek(positionMs: Double) {
    try { SonariumMediaService.seekTo(context, positionMs.toLong()) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackIsPlaying(): Boolean = SonariumMediaService.isPlayingNow()

  @JavascriptInterface
  fun playbackGetState(): String = try {
    SonariumMediaService.snapshotJson()
  } catch (_: Throwable) {
    "null"
  }

  @JavascriptInterface
  fun playbackStop() {
    try { SonariumMediaService.stopNativePlayback(context) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetDsp(eqJson: String, bassDb: Double, loudnessDb: Double) {
    try {
      SonariumMediaService.setDsp(eqJson, bassDb.toFloat(), loudnessDb.toFloat())
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetReplayGain(gainLinear: Double) {
    try {
      SonariumMediaService.setReplayGain(gainLinear.toFloat())
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetLimiter(enabled: Boolean) {
    try { SonariumMediaService.setLimiter(enabled) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetVolume(volume: Double) {
    try { SonariumMediaService.setVolume(context, volume.toFloat()) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetSpeed(speed: Double, preservePitch: Boolean) {
    try {
      SonariumMediaService.setSpeed(context, speed.toFloat(), preservePitch)
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackSetPreamp(preampDb: Double) {
    try { SonariumMediaService.setPreamp(context, preampDb.toFloat()) } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackConfigureUsbExclusive(enabled: Boolean, preferredDeviceId: Int) {
    try {
      SonariumMediaService.configureUsbExclusive(context, enabled, preferredDeviceId)
    } catch (_: Throwable) {}
  }

  @JavascriptInterface
  fun playbackShowCastPicker(): Boolean = try {
    MainActivity.current?.showCastRoutePicker() ?: false
  } catch (_: Throwable) {
    false
  }

  @JavascriptInterface
  fun playbackGetCastState(): String = try {
    MainActivity.current?.getCastState() ?: "unavailable"
  } catch (_: Throwable) {
    "unavailable"
  }

  @JavascriptInterface
  fun playbackPosition(): Double = try {
    SonariumMediaService.positionMs().toDouble()
  } catch (_: Throwable) {
    0.0
  }

  @JavascriptInterface
  fun playbackDuration(): Double = try {
    SonariumMediaService.durationMs().toDouble()
  } catch (_: Throwable) {
    0.0
  }


  @JavascriptInterface
  fun isCrashMarkerEnabled(): Boolean =
    SonariumDiagnostics.isEnabled(context)

  @JavascriptInterface
  fun getCrashMarker(): String =
    SonariumDiagnostics.getMarkerJson(context)

  @JavascriptInterface
  fun clearCrashMarker(): String =
    SonariumDiagnostics.clearMarker(context)

  @JavascriptInterface
  fun setCrashMarkerEnabled(enabled: Boolean): String =
    SonariumDiagnostics.setEnabled(context, enabled)

  @JavascriptInterface
  fun savePublicLog(fileName: String, content: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return "ERROR: android 10 or newer is required for the public log folder"
    }
    return try {
      val safeFileName = fileName
        .substringAfterLast('/')
        .substringAfterLast('\\')
        .replace(Regex("[\\x00-\\x1f\\x7f/:*?\"<>|\\\\]"), "_")
        .trim()
        .trim('.')
        .take(128)
        .ifEmpty { "sonarium-logs.txt" }
      val relativePath = "${Environment.DIRECTORY_DOCUMENTS}/sonarium-logs/"
      val resolver = context.contentResolver
      val collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
      val projection = arrayOf(MediaStore.MediaColumns._ID)
      val selection =
        "${MediaStore.MediaColumns.RELATIVE_PATH}=? AND ${MediaStore.MediaColumns.DISPLAY_NAME}=?"
      val args = arrayOf(relativePath, safeFileName)
      val existing = resolver.query(collection, projection, selection, args, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          ContentUris.withAppendedId(collection, cursor.getLong(0))
        } else {
          null
        }
      }
      val bytes = content.toByteArray(Charsets.UTF_8)
      if (existing != null) {
        resolver.openOutputStream(existing, "wt")?.use { it.write(bytes) }
          ?: return "ERROR: cannot write log"
      } else {
        val values = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, safeFileName)
          put(MediaStore.MediaColumns.MIME_TYPE, "text/plain")
          put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath)
          put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(collection, values) ?: return "ERROR: cannot create log"
        try {
          resolver.openOutputStream(uri)?.use { it.write(bytes) }
            ?: return "ERROR: cannot write log"
          values.clear()
          values.put(MediaStore.MediaColumns.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
        } catch (e: Exception) {
          resolver.delete(uri, null, null)
          return "ERROR: ${e.message}"
        }
      }
      "OK"
    } catch (e: Exception) {
      "ERROR: ${e.message}"
    }
  }

  @JavascriptInterface
  fun openPublicLogsFolder(): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return "ERROR: android 10 or newer is required for the public log folder"
    }
    val docId = "primary:${Environment.DIRECTORY_DOCUMENTS}/sonarium-logs"
    val uri = DocumentsContract.buildDocumentUri(
      "com.android.externalstorage.documents",
      docId,
    )
    val folderIntents = listOf(
      Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR)
      },
      Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, "resource/folder") },
    )
    for (intent in folderIntents) {
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      try {
        context.startActivity(intent)
        return "OK"
      } catch (_: Exception) {
        // Try the next viewer.
      }
    }

    // Fall back to opening the log file itself, which many file managers do
    // support even when folder URIs are rejected.
    return try {
      val collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
      val projection = arrayOf(MediaStore.MediaColumns._ID)
      val selection =
        "${MediaStore.MediaColumns.RELATIVE_PATH}=? AND ${MediaStore.MediaColumns.DISPLAY_NAME}=?"
      val args = arrayOf(
        "${Environment.DIRECTORY_DOCUMENTS}/sonarium-logs/",
        "sonarium-logs.txt",
      )
      val fileUri = context.contentResolver.query(
        collection,
        projection,
        selection,
        args,
        null,
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          ContentUris.withAppendedId(collection, cursor.getLong(0))
        } else {
          null
        }
      }
      if (fileUri == null) {
        return "ERROR: no sonarium-logs folder yet"
      }
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(fileUri, "text/plain")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      context.startActivity(intent)
      "OK"
    } catch (e: Exception) {
      "ERROR: ${e.message}"
    }
  }

  @JavascriptInterface
  fun deletePublicLogs(): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return "OK"
    }
    return try {
      val relativePath = "${Environment.DIRECTORY_DOCUMENTS}/sonarium-logs/"
      val resolver = context.contentResolver
      val collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
      val selection = "${MediaStore.MediaColumns.RELATIVE_PATH}=?"
      resolver.delete(collection, selection, arrayOf(relativePath))
      // MediaStore tracks files, not folders. Remove the now-empty folder so
      // opting out leaves nothing behind on devices that allow it.
      try {
        @Suppress("DEPRECATION")
        val folder = File(
          Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
          "sonarium-logs",
        )
        if (folder.isDirectory && folder.list()?.isEmpty() == true) {
          folder.delete()
        }
      } catch (_: Exception) {
        // Scoped storage can refuse direct folder deletes; the empty folder is
        // harmless and the log file itself is gone.
      }
      "OK"
    } catch (e: Exception) {
      "ERROR: ${e.message}"
    }
  }


  @JavascriptInterface
  fun scanLocalMusic(): String {
    return try {
      val collection =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
        } else {
          @Suppress("DEPRECATION")
          MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        }
      val projection = arrayOf(
        MediaStore.Audio.Media._ID,
        MediaStore.Audio.Media.TITLE,
        MediaStore.Audio.Media.ARTIST,
        MediaStore.Audio.Media.ALBUM,
        MediaStore.Audio.Media.DURATION,
        MediaStore.Audio.Media.DISPLAY_NAME,
        MediaStore.Audio.Media.MIME_TYPE,
        MediaStore.Audio.Media.DATA,
      )
      val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0"
      val items = org.json.JSONArray()
      context.contentResolver.query(
        collection,
        projection,
        selection,
        null,
        "${MediaStore.Audio.Media.TITLE} COLLATE NOCASE ASC",
      )?.use { cursor ->
        val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
        val titleColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
        val artistColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
        val albumColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
        val durationColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
        val nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
        val mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
        @Suppress("DEPRECATION")
        val dataColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA)
        while (cursor.moveToNext()) {
          @Suppress("DEPRECATION")
          val path = cursor.getString(dataColumn) ?: continue
          val entry = org.json.JSONObject()
          entry.put("id", cursor.getLong(idColumn).toString())
          entry.put("path", path)
          entry.put("title", cursor.getString(titleColumn) ?: "")
          entry.put("artist", cursor.getString(artistColumn) ?: "")
          entry.put("album", cursor.getString(albumColumn) ?: "")
          entry.put("durationMs", cursor.getLong(durationColumn))
          entry.put("fileName", cursor.getString(nameColumn) ?: "")
          entry.put("mimeType", cursor.getString(mimeColumn) ?: "")
          items.put(entry)
        }
      }
      items.toString()
    } catch (e: Exception) {
      Log.w("SonariumBridge", "scanLocalMusic failed: ${e.message}")
      "[]"
    }
  }

  @JavascriptInterface
  fun getStorageInfo(): String {
    return try {
      JSONObject()
        .put("cacheDirBytes", CacheBudget.sizeBytes(context.cacheDir))
        .put("webViewCacheBytes", SonariumCacheManager.webViewCacheBytes(context))
        .put("localFilesBytes", localAudioSizeBytes())
        .toString()
    } catch (_: Throwable) {
      "{}"
    }
  }

  @JavascriptInterface
  fun clearCaches(): String {
    return try {
      MainActivity.current?.clearCachesNow()
      SonariumMediaService.trimMemory(context, 80)
      com.sonarium.app.youtube.YoutubeService.clearCaches()
      com.sonarium.app.monochrome.MonochromeService.clearCaches()
      SonariumWidgetProvider.clearArtworkCache()
      "OK"
    } catch (_: Throwable) {
      "ERROR"
    }
  }

  private fun localAudioSizeBytes(): Long {
    return try {
      val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
      } else {
        @Suppress("DEPRECATION")
        MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
      }
      var total = 0L
      context.contentResolver.query(
        collection,
        arrayOf(MediaStore.Audio.Media.SIZE),
        "${MediaStore.Audio.Media.IS_MUSIC} != 0",
        null,
        null,
      )?.use { cursor ->
        val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
        while (cursor.moveToNext()) {
          if (!cursor.isNull(sizeColumn)) {
            total += cursor.getLong(sizeColumn).coerceAtLeast(0L)
          }
        }
      }
      total
    } catch (_: Throwable) {
      -1L
    }
  }

  /** Short haptic tick. kind: "light" | "medium" | "heavy" */
  @JavascriptInterface
  fun haptic(kind: String) {
    try {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
      } else {
        @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
      }
      if (!vibrator.hasVibrator()) return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val effect = when (kind) {
          "heavy" -> VibrationEffect.EFFECT_HEAVY_CLICK
          "medium" -> VibrationEffect.EFFECT_CLICK
          else -> VibrationEffect.EFFECT_TICK
        }
        vibrator.vibrate(VibrationEffect.createPredefined(effect))
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val ms = when (kind) { "heavy" -> 30L; "medium" -> 18L; else -> 8L }
        vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
      } else {
        @Suppress("DEPRECATION") vibrator.vibrate(10L)
      }
    } catch (_: Exception) {
    }
  }

  @JavascriptInterface
  fun exportToPublicDownloads(sourcePath: String, displayName: String, mimeType: String): String {
    return try {
      val srcFile = try {
        File(sourcePath).canonicalFile
      } catch (_: Exception) {
        return "ERROR: invalid source file"
      }
      if (!srcFile.exists() || !srcFile.isFile) {
        return "ERROR: source file not found"
      }
      val appRoots = listOfNotNull(
        context.filesDir,
        // Tauri's appDataDir on Android is the package data dir, so downloads
        // live in <data>/downloads rather than under filesDir.
        context.filesDir.parentFile?.let { File(it, "downloads") },
        context.cacheDir,
        context.noBackupFilesDir,
        context.getExternalFilesDir(null),
      ).map { it.canonicalPath }
      if (appRoots.none { root ->
          srcFile.path == root || srcFile.path.startsWith(root + File.separator)
        }) {
        return "ERROR: source outside app storage"
      }
      val safeName = displayName
        .replace(Regex("[/\\\\:*?\"<>|]"), "_")
        .trim()
        .trim('.')
        .ifEmpty { srcFile.name }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
          put(MediaStore.Downloads.DISPLAY_NAME, safeName)
          put(MediaStore.Downloads.MIME_TYPE, mimeType)
          put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Sonarium")
          put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: return "ERROR: MediaStore insert returned null"
        resolver.openOutputStream(uri)?.use { out ->
          srcFile.inputStream().use { input ->
            input.copyTo(out)
          }
        } ?: return "ERROR: failed to open MediaStore output stream"
        val doneValues = ContentValues().apply {
          put(MediaStore.Downloads.IS_PENDING, 0)
        }
        resolver.update(uri, doneValues, null, null)
        "OK:$uri"
      } else {
        @Suppress("DEPRECATION")
        val pubDir = File(
          Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
          "Sonarium",
        )
        pubDir.mkdirs()
        val destFile = File(pubDir, safeName)
        srcFile.copyTo(destFile, overwrite = true)
        "OK:${destFile.absolutePath}"
      }
    } catch (e: Exception) {
      "ERROR:${e.message ?: e.toString()}"
    }
  }
}
