package com.sonarium.app

import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.sonarium.app.monochrome.MonochromeService
import com.sonarium.app.youtube.YoutubeService
import kotlin.math.sqrt
import org.json.JSONObject
import org.woheller69.freeDroidWarn.FreeDroidWarn

class MainActivity : TauriActivity() {
  companion object {
    // Monochrome's Cloudflare check needs a visible window; background
    // resolutions must fail fast instead of blocking the playback queue.
    @Volatile var isResumed: Boolean = false
    // Tauri's PluginManager keeps the activity from the first onCreate, so
    // native plugins need the current instance after an activity recreation.
    @Volatile var current: MainActivity? = null
  }

  private var appWebView: WebView? = null
  private var sensorManager: SensorManager? = null
  private var shakeEnabled = false
  private var shakeThresholdG = 2.6f
  private var lastShakeAtMs = 0L
  private var lastWindowInsets: WindowInsetsCompat? = null
  @Volatile private var latestLayoutMetricsJson: String = ""

  // Kept as fields so onDestroy can clear the service listeners only when
  // they still belong to this activity; a newer activity may own them.
  private val mediaActionListener: (String, Long) -> Unit = { action, positionMs ->
    runOnUiThread {
      appWebView?.evaluateJavascript(
        "window.__NUCLEAR_MEDIA_ACTION__ && window.__NUCLEAR_MEDIA_ACTION__('$action', $positionMs)",
        null,
      )
    }
  }
  private val mediaEventListener: (String) -> Unit = { json ->
    runOnUiThread {
      appWebView?.evaluateJavascript(
        "window.__NUCLEAR_NATIVE_PLAYBACK__ && window.__NUCLEAR_NATIVE_PLAYBACK__($json)",
        null,
      )
    }
  }

  private val storageLowReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_DEVICE_STORAGE_LOW) {
        SonariumCacheManager.trimIfNeeded(applicationContext, appWebView, "low-storage")
      }
    }
  }

  private var pendingIntentJson: String? = null

  private val powerSaveReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      applyRefreshRate()
      val saving = (getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode == true
      appWebView?.evaluateJavascript(
        "window.__SONARIUM_POWER_SAVE__ && window.__SONARIUM_POWER_SAVE__($saving)",
        null,
      )
    }
  }

  private fun applyRefreshRate() {
    try {
      val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        display
      } else {
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay
      }
      val saving = (getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode == true
      val modes = display.supportedModes
      val target = if (saving) {
        modes.filter { it.refreshRate <= 60f }.maxByOrNull { it.refreshRate } ?: modes.firstOrNull()
      } else {
        modes.maxByOrNull { it.refreshRate }
      } ?: return
      window.attributes = window.attributes.apply {
        preferredDisplayModeId = target.modeId
        preferredRefreshRate = target.refreshRate
      }
    } catch (_: Throwable) {
      // Some OEMs reject mode changes; the system default still applies.
    }
  }

  private val shakeListener = object : SensorEventListener {
    override fun onSensorChanged(event: SensorEvent) {
      if (!shakeEnabled || event.sensor.type != Sensor.TYPE_ACCELEROMETER) return
      val gx = event.values[0] / SensorManager.GRAVITY_EARTH
      val gy = event.values[1] / SensorManager.GRAVITY_EARTH
      val gz = event.values[2] / SensorManager.GRAVITY_EARTH
      val gForce = sqrt((gx * gx + gy * gy + gz * gz).toDouble()).toFloat()
      val now = SystemClock.elapsedRealtime()
      if (gForce > shakeThresholdG && now - lastShakeAtMs > 1400L) {
        lastShakeAtMs = now
        runOnUiThread {
          appWebView?.evaluateJavascript(
            "window.__NUCLEAR_SHAKE_SKIP__ && window.__NUCLEAR_SHAKE_SKIP__()",
            null,
          )
        }
      }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
  }

  private fun updateShakeSensor(enabled: Boolean, sensitivity: String) {
    shakeThresholdG = when (sensitivity) {
      "high" -> 2.1f
      "low" -> 3.3f
      else -> 2.6f
    }
    if (shakeEnabled == enabled) return
    shakeEnabled = enabled
    runOnUiThread {
      val sm = sensorManager ?: (getSystemService(Context.SENSOR_SERVICE) as? SensorManager).also {
        sensorManager = it
      }
      if (sm == null) return@runOnUiThread
      if (enabled) {
        val accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        if (accel != null) {
          sm.registerListener(shakeListener, accel, SensorManager.SENSOR_DELAY_UI)
        }
      } else {
        sm.unregisterListener(shakeListener)
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    dispatchIncomingIntent(intent)
  }

  private fun persistReadPermissionIfPossible(intent: Intent?) {
    if (intent == null) return
    val action = intent.action ?: return
    if (
      action != Intent.ACTION_VIEW &&
      action != Intent.ACTION_SEND &&
      action != Intent.ACTION_SEND_MULTIPLE
    ) {
      return
    }
    val uris = mutableListOf<android.net.Uri>()
    when (action) {
      Intent.ACTION_VIEW -> intent.data?.let { uris.add(it) }
      Intent.ACTION_SEND -> {
        val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(Intent.EXTRA_STREAM, android.net.Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        if (uri != null) uris.add(uri)
      }
      Intent.ACTION_SEND_MULTIPLE -> {
        val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, android.net.Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        }
        if (list != null) uris.addAll(list)
      }
    }
    for (uri in uris) {
      if (uri.scheme != "content") continue
      val hasRead = (intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0
      if (!hasRead) continue
      try {
        contentResolver.takePersistableUriPermission(
          uri,
          Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
      } catch (_: Throwable) {
        // not all providers grant persistable permissions; transient grant may still work
      }
    }
  }

  private fun dispatchIncomingIntent(intent: Intent?) {
    persistReadPermissionIfPossible(intent)
    val payload = intentPayload(intent) ?: return
    val webView = appWebView
    if (webView == null) {
      pendingIntentJson = payload
      return
    }
    runOnUiThread {
      webView.evaluateJavascript(
        "(function(){window.__SONARIUM_PENDING_INTENT__=$payload;if(window.__SONARIUM_INTENT__){window.__SONARIUM_INTENT__($payload);window.__SONARIUM_PENDING_INTENT__=null;}})()",
        null,
      )
    }
  }

  private fun flushPendingIntent() {
    val payload = pendingIntentJson ?: return
    val webView = appWebView ?: return
    pendingIntentJson = null
    runOnUiThread {
      webView.evaluateJavascript(
        "(function(){window.__SONARIUM_PENDING_INTENT__=$payload;if(window.__SONARIUM_INTENT__){window.__SONARIUM_INTENT__($payload);window.__SONARIUM_PENDING_INTENT__=null;}})()",
        null,
      )
    }
  }

  private fun intentPayload(intent: Intent?): String? {
    if (intent == null) return null
    val action = intent.action ?: return null
    return try {
      when (action) {
        Intent.ACTION_VIEW -> {
          val data = intent.data ?: return null
          val uri = data.toString()
          if (data.scheme == "sonarium") {
            return JSONObject()
              .put("type", "deeplink")
              .put("uri", uri)
              .toString()
          }
          val mime = intent.type
          JSONObject()
            .put("type", "view")
            .put("uri", uri)
            .put("mimeType", mime ?: "")
            .toString()
        }
        Intent.ACTION_SEND -> {
          val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, android.net.Uri::class.java)
          } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
          }?.toString() ?: return null
          JSONObject()
            .put("type", "send")
            .put("uris", org.json.JSONArray().put(uri))
            .put("mimeType", intent.type ?: "")
            .toString()
        }
        Intent.ACTION_SEND_MULTIPLE -> {
          val uris = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, android.net.Uri::class.java)
          } else {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
          } ?: return null
          val arr = org.json.JSONArray()
          for (u in uris) arr.put(u.toString())
          if (arr.length() == 0) return null
          JSONObject()
            .put("type", "send")
            .put("uris", arr)
            .put("mimeType", intent.type ?: "")
            .toString()
        }
        "android.media.action.MEDIA_PLAY_FROM_SEARCH" -> {
          val query = intent.getStringExtra(android.app.SearchManager.QUERY) ?: ""
          if (query.isBlank()) return null
          JSONObject()
            .put("type", "search")
            .put("query", query)
            .put("mimeType", intent.type ?: "")
            .toString()
        }
        else -> null
      }
    } catch (_: Throwable) {
      null
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    current = this
    // FOSS warning: Google will require developer identity verification for
    // apps on certified devices from 2026/2027. Show the upstream notice once
    // per version so users can read the alternatives instead of discovering
    // it after an install stops working.
    val installedVersionCode =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        packageManager.getPackageInfo(packageName, 0).longVersionCode.toInt()
      } else {
        @Suppress("DEPRECATION")
        packageManager.getPackageInfo(packageName, 0).versionCode
      }
    FreeDroidWarn.showWarningOnUpgrade(this, installedVersionCode)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      // Some OEMs paint an opaque gesture-nav scrim unless this is disabled;
      // the webview already owns the background and the safe-area padding.
      window.isStatusBarContrastEnforced = false
      window.isNavigationBarContrastEnforced = false
    }
    applyLightSystemBars(false)
    applyRefreshRate()
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
      lastWindowInsets = insets
      dispatchLayoutMetrics()
      insets
    }
    ContextCompat.registerReceiver(
      this,
      powerSaveReceiver,
      IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED),
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    ContextCompat.registerReceiver(
      this,
      storageLowReceiver,
      IntentFilter(Intent.ACTION_DEVICE_STORAGE_LOW),
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    // Android 8.1/9 still need write access for the legacy Downloads export.
    if (
      AndroidVersionSupport.needsLegacyWritePermission(Build.VERSION.SDK_INT) &&
      !hasPermission(AndroidVersionSupport.PERMISSION_WRITE_EXTERNAL_STORAGE)
    ) {
      requestPermissions(
        arrayOf(AndroidVersionSupport.PERMISSION_WRITE_EXTERNAL_STORAGE),
      ) { _ -> }
    }
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = appWebView
        if (wv == null) {
          moveTaskToBack(true)
          return
        }
        wv.evaluateJavascript(
          "(function(){ try { if (window.__NUCLEAR_BACK__) { return Boolean(window.__NUCLEAR_BACK__()); } if (window.history.length > 1) { window.history.back(); return true; } } catch(e) {} return false; })()"
        ) { result ->
          if (result != "true") {
            moveTaskToBack(true)
          }
        }
      }
    })
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
    val hadPending = pendingIntentJson != null
    flushPendingIntent()
    if (!hadPending) {
      dispatchIncomingIntent(intent)
    }
    webView.settings.apply {
      mediaPlaybackRequiresUserGesture = false
      allowFileAccess = false
      allowContentAccess = false
      javaScriptCanOpenWindowsAutomatically = false
      setSupportMultipleWindows(false)
      @Suppress("DEPRECATION")
      setAllowFileAccessFromFileURLs(false)
      @Suppress("DEPRECATION")
      setAllowUniversalAccessFromFileURLs(false)
      setGeolocationEnabled(false)
      databaseEnabled = false
      mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
      safeBrowsingEnabled = true
      setSupportZoom(false)
      builtInZoomControls = false
      displayZoomControls = false
    }
    if (!BuildConfig.DEBUG) {
      WebView.setWebContentsDebuggingEnabled(false)
    }
    webView.addJavascriptInterface(
      SonariumAndroidBridge(
        applicationContext,
        onShakeConfig = { enabled, sensitivity ->
          updateShakeSensor(enabled, sensitivity)
        },
        onLightSystemBars = { light -> applyLightSystemBars(light) },
      ),
      "SonariumAndroid",
    )
    SonariumCacheManager.trimIfNeeded(applicationContext, webView, "startup")
    SonariumMediaService.actionListener = mediaActionListener
    SonariumMediaService.eventListener = mediaEventListener
    webView.post { dispatchLayoutMetrics() }
  }

  private fun localAudioPermission(): String =
    AndroidVersionSupport.localAudioPermission(Build.VERSION.SDK_INT)

  private fun hasPermission(permission: String): Boolean =
    checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  /**
   * Android 13 asks for notification and media permissions separately. The
   * WebView triggers each one when it needs it, then refreshes its UI from
   * [dispatchPermissionResult] and the bridge permission checks.
   */
  fun requestNotificationPermission(): Boolean {
    if (!AndroidVersionSupport.needsNotificationPermission(Build.VERSION.SDK_INT)) return true
    if (hasPermission(AndroidVersionSupport.PERMISSION_POST_NOTIFICATIONS)) return true
    if (isFinishing || isDestroyed) return false
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      requestPermissions(
        arrayOf(AndroidVersionSupport.PERMISSION_POST_NOTIFICATIONS),
      ) { granted ->
        val allowed =
          granted == true &&
            hasPermission(AndroidVersionSupport.PERMISSION_POST_NOTIFICATIONS)
        dispatchPermissionResult("notifications", allowed)
      }
    }
    return true
  }

  fun requestLocalAudioPermission(): Boolean {
    val permission = localAudioPermission()
    if (hasPermission(permission)) return true
    if (isFinishing || isDestroyed) return false
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      requestPermissions(arrayOf(permission)) { granted ->
        val allowed = granted == true && hasPermission(permission)
        dispatchPermissionResult("media-audio", allowed)
      }
    }
    return true
  }

  fun showCastRoutePicker(): Boolean {
    return try {
      runOnUiThread {
        if (isFinishing || isDestroyed) return@runOnUiThread
        SonariumCast.showRoutePicker(this)
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun getCastState(): String = try {
    SonariumCast.stateName()
  } catch (_: Throwable) {
    "unavailable"
  }

  private fun dispatchPermissionResult(kind: String, granted: Boolean) {
    runOnUiThread {
      appWebView?.evaluateJavascript(
        "(function(){ try { if (window.__SONARIUM_PERMISSION_RESULT__) { window.__SONARIUM_PERMISSION_RESULT__(${JSONObject.quote(kind)}, $granted); } } catch(e) {} })()",
        null,
      )
    }
  }

  private fun applyLightSystemBars(light: Boolean) {
    runOnUiThread {
      WindowInsetsControllerCompat(window, window.decorView).apply {
        isAppearanceLightStatusBars = light
        isAppearanceLightNavigationBars = light
      }
    }
  }

  private fun dpFromPx(px: Int, density: Float): Double {
    val safeDensity = if (density > 0f) density.toDouble() else 1.0
    return px.toDouble() / safeDensity
  }

  private fun detectNavigationMode(
    navBottomDp: Double,
    tappableBottomDp: Double,
  ): String {
    val settingsMode = try {
      Settings.Secure.getInt(contentResolver, "navigation_mode", -1)
    } catch (_: Throwable) {
      -1
    }
    when (settingsMode) {
      0 -> return "three-button"
      1 -> return "two-button"
      2 -> return "gesture"
    }
    return when {
      navBottomDp <= 0.0 -> "none"
      tappableBottomDp > 0.5 -> "three-button"
      else -> "gesture"
    }
  }

  private fun buildLayoutMetricsJson(insets: WindowInsetsCompat?): String {
    return try {
      val metrics = resources.displayMetrics
      val density = metrics.density.takeIf { it > 0f } ?: 1f
      val systemBars = insets?.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      val nav = insets?.getInsets(WindowInsetsCompat.Type.navigationBars())
      val cutout = insets?.getInsets(WindowInsetsCompat.Type.displayCutout())
      val tappable = insets?.getInsets(WindowInsetsCompat.Type.tappableElement())
      val ime = insets?.getInsets(WindowInsetsCompat.Type.ime())
      val navBottom = dpFromPx(nav?.bottom ?: 0, density)
      val tappableBottom = dpFromPx(tappable?.bottom ?: 0, density)
      val widthDp = metrics.widthPixels.toDouble() / density
      val heightDp = metrics.heightPixels.toDouble() / density
      val orientation = when (resources.configuration.orientation) {
        Configuration.ORIENTATION_LANDSCAPE -> "landscape"
        Configuration.ORIENTATION_PORTRAIT -> "portrait"
        else -> if (widthDp > heightDp) "landscape" else "portrait"
      }
      JSONObject().apply {
        put("top", dpFromPx(systemBars?.top ?: 0, density))
        put("right", dpFromPx(systemBars?.right ?: 0, density))
        put("bottom", dpFromPx(systemBars?.bottom ?: 0, density))
        put("left", dpFromPx(systemBars?.left ?: 0, density))
        put("navBottom", navBottom)
        put("navRight", dpFromPx(nav?.right ?: 0, density))
        put("navLeft", dpFromPx(nav?.left ?: 0, density))
        put("cutoutTop", dpFromPx(cutout?.top ?: 0, density))
        put("cutoutRight", dpFromPx(cutout?.right ?: 0, density))
        put("cutoutBottom", dpFromPx(cutout?.bottom ?: 0, density))
        put("cutoutLeft", dpFromPx(cutout?.left ?: 0, density))
        put("imeBottom", dpFromPx(ime?.bottom ?: 0, density))
        put("navMode", detectNavigationMode(navBottom, tappableBottom))
        put("orientation", orientation)
        put("fontScale", resources.configuration.fontScale.toDouble())
        put("density", density.toDouble())
        put("width", widthDp)
        put("height", heightDp)
      }.toString()
    } catch (_: Throwable) {
      "{}"
    }
  }

  fun layoutMetricsJson(): String {
    val cached = latestLayoutMetricsJson
    if (cached.isNotEmpty()) {
      return cached
    }
    return buildLayoutMetricsJson(lastWindowInsets)
  }

  private fun dispatchLayoutMetrics() {
    val webView = appWebView
    val insets = lastWindowInsets ?: ViewCompat.getRootWindowInsets(window.decorView)
    if (insets != null) {
      lastWindowInsets = insets
    }
    val json = buildLayoutMetricsJson(insets)
    latestLayoutMetricsJson = json
    if (webView == null) {
      return
    }
    runOnUiThread {
      try {
        webView.evaluateJavascript(
          "(function(){ try { if (window.__SONARIUM_LAYOUT_METRICS__) { window.__SONARIUM_LAYOUT_METRICS__($json); } } catch(e) {} })()",
          null,
        )
      } catch (_: Throwable) {
        // WebView may be tearing down.
      }
    }
  }

  fun resetWebViewZoom() {
    runOnUiThread {
      val webView = appWebView ?: return@runOnUiThread
      try {
        webView.zoomOut()
        webView.settings.setSupportZoom(false)
        webView.settings.builtInZoomControls = false
        webView.settings.displayZoomControls = false
      } catch (_: Throwable) {
        // WebView may be tearing down.
      }
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    dispatchLayoutMetrics()
  }

  override fun onResume() {
    super.onResume()
    current = this
    isResumed = true
    appWebView?.onResume()
    appWebView?.resumeTimers()
    appWebView?.requestFocus()
    dispatchLayoutMetrics()
  }

  private fun ensureWebViewFocus() {
    val webView = appWebView ?: return
    if (!webView.hasFocus()) {
      webView.requestFocus()
    }
  }

  private fun dispatchMediaAction(action: String) {
    val webView = appWebView ?: return
    webView.evaluateJavascript(
      "(function(){ try { if (window.__NUCLEAR_MEDIA_ACTION__) { window.__NUCLEAR_MEDIA_ACTION__('$action', 0); return true; } } catch (e) {} return false; })()",
      null,
    )
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val keyCode = event.keyCode
    val mediaAction = PonyKeypadPolicy.mediaAction(keyCode)
    if (mediaAction != null && appWebView != null) {
      if (event.action == KeyEvent.ACTION_DOWN) {
        dispatchMediaAction(mediaAction)
      }
      return true
    }
    val webKey = PonyKeypadPolicy.webKeyName(keyCode)
    if (webKey != null) {
      if (event.action == KeyEvent.ACTION_DOWN) {
        val webView = appWebView
        if (webView != null) {
          ensureWebViewFocus()
          webView.evaluateJavascript(
            "(function(){ try { var e = new KeyboardEvent('keydown', { key: '$webKey', code: '$webKey', bubbles: true, cancelable: true }); (document.activeElement || window).dispatchEvent(e); } catch (e) {} })()",
            null,
          )
          return true
        }
      } else if (event.action == KeyEvent.ACTION_UP && appWebView != null) {
        return true
      }
    }
    if (PonyKeypadPolicy.isClearKey(keyCode)) {
      // CLEAR acts as backspace: edits text fields and blurs/closes otherwise.
      ensureWebViewFocus()
      return super.dispatchKeyEvent(
        KeyEvent(
          event.downTime,
          event.eventTime,
          event.action,
          KeyEvent.KEYCODE_DEL,
          event.repeatCount,
        ),
      )
    }
    if (event.action == KeyEvent.ACTION_DOWN && PonyKeypadPolicy.isWebViewNativeKey(keyCode)) {
      ensureWebViewFocus()
    }
    return super.dispatchKeyEvent(event)
  }

  override fun onPause() {
    super.onPause()
    if (current === this) {
      isResumed = false
    }
    // Keep JS timers alive for background audio and queue transitions. Do not
    // call WebView.onResume() here: resuming a stopped view confuses the input
    // dispatcher and has caused "no focused window" ANRs on OxygenOS.
    appWebView?.resumeTimers()
  }

  override fun onStop() {
    super.onStop()
    // Keep timers alive with the screen off. Never force the WebView window to
    // VISIBLE here; that makes the window visible to SurfaceFlinger but not
    // focusable to InputDispatcher.
    appWebView?.resumeTimers()
    SonariumCacheManager.trimIfNeeded(applicationContext, appWebView, "background")
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level < ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE) {
      return
    }
    SonariumMediaService.trimMemory(applicationContext, level)
    YoutubeService.clearCaches()
    MonochromeService.clearCaches()
    SonariumWidgetProvider.clearArtworkCache()
    try {
      appWebView?.evaluateJavascript(
        "window.__SONARIUM_TRIM_MEMORY__ && window.__SONARIUM_TRIM_MEMORY__($level)",
        null,
      )
    } catch (_: Throwable) {
      // WebView may be tearing down.
    }
    if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
      SonariumCacheManager.trimIfNeeded(
        applicationContext,
        appWebView,
        "trim-memory-$level",
      )
    }
  }

  fun clearCachesNow() {
    SonariumCacheManager.clearWebViewCaches(appWebView)
    CacheBudget.trimToBudget(applicationContext.cacheDir, 0L)
    SonariumMediaService.trimMemory(
      applicationContext,
      ComponentCallbacks2.TRIM_MEMORY_COMPLETE,
    )
    YoutubeService.clearCaches()
    MonochromeService.clearCaches()
    SonariumWidgetProvider.clearArtworkCache()
  }

  override fun onDestroy() {
    val wasCurrent = current === this
    if (wasCurrent) {
      current = null
      isResumed = false
    }
    try {
      unregisterReceiver(powerSaveReceiver)
    } catch (_: Throwable) {
      // Already unregistered.
    }
    try {
      unregisterReceiver(storageLowReceiver)
    } catch (_: Throwable) {
      // Already unregistered.
    }
    if (shakeEnabled) {
      sensorManager?.unregisterListener(shakeListener)
      shakeEnabled = false
    }
    if (SonariumMediaService.actionListener === mediaActionListener) {
      SonariumMediaService.actionListener = null
    }
    if (SonariumMediaService.eventListener === mediaEventListener) {
      SonariumMediaService.eventListener = null
    }
    val webView = appWebView
    appWebView = null
    sensorManager = null
    if (webView != null) {
      try {
        webView.removeJavascriptInterface("SonariumAndroid")
      } catch (_: Throwable) {
        // WebView may already be tearing down.
      }
    }
    // Only stop audio when the user actually leaves (task swiped away). If
    // Android reclaims the activity in the background, keep the foreground
    // service playing so music does not silently die after a long session.
    if (isFinishing) {
      SonariumMediaService.stop(applicationContext)
    }
    super.onDestroy()
  }
}
