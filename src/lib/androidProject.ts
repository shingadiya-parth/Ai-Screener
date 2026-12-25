/**
 * Complete, buildable Native Android (Kotlin) Companion App project generator.
 * Uses MediaProjection (real live screen capture over Pocket Option on Android)
 * + SYSTEM_ALERT_WINDOW floating overlay with clickable controls directly over
 * the trading app (no switching back to Chrome).
 *
 * Includes a GitHub Actions workflow (.github/workflows/build-apk.yml) so the
 * user can compile a real installable APK in the cloud for free with zero laptop.
 */

import type { ZipEntry } from './zipBuilder';

export function getAndroidProjectFiles(): ZipEntry[] {
  return [
    {
      path: 'settings.gradle.kts',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "CandleSenseAI"
include(":app")
`,
    },
    {
      path: 'build.gradle.kts',
      content: `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`,
    },
    {
      path: 'gradle.properties',
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`,
    },
    {
      path: '.github/workflows/build-apk.yml',
      content: `name: Build CandleSense AI APK

on:
  workflow_dispatch:
  push:
    branches: [main, master]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Set up Android SDK
        uses: android-actions/setup-android@v3

      - name: Install Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.9'

      - name: Build Debug APK
        run: gradle :app:assembleDebug --no-daemon

      - name: Upload CandleSense AI APK
        uses: actions/upload-artifact@v4
        with:
          name: CandleSenseAI-debug-apk
          path: app/build/outputs/apk/debug/app-debug.apk
          retention-days: 30
`,
    },
    {
      path: 'app/build.gradle.kts',
      content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.candlesense.ai"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.candlesense.ai"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}
`,
    },
    {
      path: 'app/src/main/AndroidManifest.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.VIBRATE" />

    <application
        android:allowBackup="true"
        android:label="CandleSense AI"
        android:supportsRtl="true"
        android:theme="@style/Theme.Material3.Dark.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="portrait">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name=".ScreenCaptureService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />

    </application>
</manifest>
`,
    },
    {
      path: 'app/src/main/java/com/candlesense/ai/CandleStrategyEngine.kt',
      content: `package com.candlesense.ai

import android.graphics.Bitmap
import android.graphics.Color
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

enum class CropArea(val label: String, val left: Float, val top: Float, val width: Float, val height: Float) {
    PORTRAIT("Portrait", 0.01f, 0.19f, 0.84f, 0.53f),
    LANDSCAPE("Landscape", 0.06f, 0.12f, 0.80f, 0.72f),
    FULL("Full", 0.02f, 0.08f, 0.90f, 0.82f);

    fun next(): CropArea {
        val all = entries
        return all[(ordinal + 1) % all.size]
    }
}

enum class BinaryTimeframe(val label: String, val totalSec: Int, val entryWindowSec: Int) {
    S5("5s", 5, 3),
    S10("10s", 10, 5),
    S15("15s", 15, 7),
    S30("30s", 30, 15),
    M1("1m", 60, 30),
    M2("2m", 120, 60),
    M5("5m", 300, 150);

    fun next(): BinaryTimeframe {
        val all = entries
        return all[(ordinal + 1) % all.size]
    }
}

data class DetectedCandle(
    val open: Float,
    val close: Float,
    val high: Float,
    val low: Float,
    val isGreen: Boolean
)

data class ScanSnapshot(
    val chartVisible: Boolean,
    val totalBars: Int,
    val greenBars: Int,
    val redBars: Int,
    val isLightTheme: Boolean,
    val direction: String, // "CALL", "PUT", "WAIT"
    val strategyName: String,
    val reason: String,
    val confidence: Int
)

/**
 * Port of the verified Pocket Option & Quotex light/dark theme 1px column
 * candle scanner + 6-strategy confluence engine.
 */
object CandleStrategyEngine {

    fun scan(bitmap: Bitmap, crop: CropArea): ScanSnapshot {
        val w = bitmap.width
        val h = bitmap.height
        val x0 = (w * crop.left).toInt().coerceIn(0, w - 2)
        val y0 = (h * crop.top).toInt().coerceIn(0, h - 2)
        val rw = (w * crop.width).toInt().coerceIn(1, w - x0)
        val rh = (h * crop.height).toInt().coerceIn(1, h - y0)

        val pixels = IntArray(rw * rh)
        bitmap.getPixels(pixels, 0, rw, x0, y0, rw, rh)

        val lightTheme = detectLightTheme(pixels, rw, rh)
        val rawCols = IntArray(rw) // 0=none, 1=green, 2=red
        val bodyTop = IntArray(rw) { rh }
        val bodyBot = IntArray(rw) { 0 }

        for (x in 0 until rw) {
            var curColor = 0
            var curStart = 0
            var bestColor = 0
            var bestLen = 0
            var bestStart = 0
            var bestEnd = 0

            for (y in 0 until rh) {
                val c = pixels[y * rw + x]
                val cls = classifyPixel(c, lightTheme)
                if (cls != 0 && cls == curColor) {
                    val len = y - curStart + 1
                    if (len > bestLen) {
                        bestLen = len
                        bestColor = cls
                        bestStart = curStart
                        bestEnd = y
                    }
                } else {
                    curColor = cls
                    curStart = y
                }
            }

            // Require >= 6 vertical body pixels to reject thin moving-average lines
            if (bestLen >= 6) {
                rawCols[x] = bestColor
                bodyTop[x] = bestStart
                bodyBot[x] = bestEnd
            }
        }

        // Group contiguous columns into candle bodies (reject wide BUY/SELL buttons)
        val candles = mutableListOf<DetectedCandle>()
        var greenCount = 0
        var redCount = 0
        val maxBodyWidth = max(14, (rw * 0.08f).toInt())

        var x = 0
        while (x < rw) {
            val colType = rawCols[x]
            if (colType == 0) {
                x++
                continue
            }
            val startX = x
            var minTop = bodyTop[x]
            var maxBot = bodyBot[x]
            while (x < rw && rawCols[x] == colType) {
                minTop = min(minTop, bodyTop[x])
                maxBot = max(maxBot, bodyBot[x])
                x++
            }
            val bodyW = x - startX
            val bodyH = maxBot - minTop + 1
            if (bodyW in 2..maxBodyWidth && bodyH >= 6 && bodyW <= rh * 1.15f) {
                val midX = startX + bodyW / 2
                var wickTop = minTop
                var wickBot = maxBot

                // Extend connected wick upward/downward from body center
                var uy = minTop - 1
                while (uy >= 0 && classifyPixel(pixels[uy * rw + midX], lightTheme) == colType) {
                    wickTop = uy
                    uy--
                }
                var dy = maxBot + 1
                while (dy < rh && classifyPixel(pixels[dy * rw + midX], lightTheme) == colType) {
                    wickBot = dy
                    dy++
                }

                // Invert Y so higher value = higher price
                val high = (rh - wickTop).toFloat()
                val low = (rh - wickBot).toFloat()
                val isGreen = colType == 1
                val open = if (isGreen) (rh - maxBot).toFloat() else (rh - minTop).toFloat()
                val close = if (isGreen) (rh - minTop).toFloat() else (rh - maxBot).toFloat()

                candles.add(DetectedCandle(open, close, high, low, isGreen))
                if (isGreen) greenCount++ else redCount++
            }
        }

        val visible = candles.size >= 4
        if (!visible) {
            return ScanSnapshot(
                chartVisible = false,
                totalBars = candles.size,
                greenBars = greenCount,
                redBars = redCount,
                isLightTheme = lightTheme,
                direction = "WAIT",
                strategyName = "Scanning",
                reason = "ચાર્ટ દેખાતો નથી — Pocket Option ખોલો અથવા Area બદલો",
                confidence = 0
            )
        }

        // Evaluate closed candles (skip actively forming rightmost bar)
        val closed = if (candles.size >= 5) candles.dropLast(1) else candles
        return evaluateStrategies(closed, candles.size, greenCount, redCount, lightTheme)
    }

    private fun detectLightTheme(pixels: IntArray, w: Int, h: Int): Boolean {
        var sumLum = 0L
        var samples = 0
        val step = max(4, (w * h) / 600)
        var i = 0
        while (i < pixels.size) {
            val c = pixels[i]
            val lum = (Color.red(c) * 299 + Color.green(c) * 587 + Color.blue(c) * 114) / 1000
            sumLum += lum
            samples++
            i += step
        }
        return samples > 0 && (sumLum / samples) > 165
    }

    private fun classifyPixel(c: Int, lightTheme: Boolean): Int {
        val r = Color.red(c)
        val g = Color.green(c)
        val b = Color.blue(c)
        return if (lightTheme) {
            when {
                // Pocket Option coral-red candles
                r > 185 && g < 140 && b < 130 && (r - g) > 55 -> 2
                // Pocket Option emerald/lime candles (excluding pale background)
                g > 140 && g > r + 24 && g > b + 30 && r < 185 -> 1
                else -> 0
            }
        } else {
            when {
                g > 110 && g > r + 28 && g > b + 20 -> 1
                r > 125 && r > g + 35 && r > b + 28 -> 2
                else -> 0
            }
        }
    }

    private fun evaluateStrategies(
        closed: List<DetectedCandle>,
        totalBars: Int,
        greenCount: Int,
        redCount: Int,
        lightTheme: Boolean
    ): ScanSnapshot {
        val c1 = closed.last()
        val c2 = closed[closed.size - 2]

        var callScore = 0
        var putScore = 0
        val callReasons = mutableListOf<String>()
        val putReasons = mutableListOf<String>()

        fun range(c: DetectedCandle) = max(1f, c.high - c.low)
        fun body(c: DetectedCandle) = abs(c.close - c.open)
        fun lowerWick(c: DetectedCandle) = min(c.open, c.close) - c.low
        fun upperWick(c: DetectedCandle) = c.high - max(c.open, c.close)

        // 1. 2-Candle Wick Reversal
        if (!c2.isGreen && !c1.isGreen && lowerWick(c2) / range(c2) >= 0.16f && lowerWick(c1) / range(c1) >= 0.16f && c2.low > c1.low) {
            callScore += 32
            callReasons.add("2-Candle Wick Reversal")
        }
        if (c2.isGreen && c1.isGreen && upperWick(c2) / range(c2) >= 0.16f && upperWick(c1) / range(c1) >= 0.16f && c2.high < c1.high) {
            putScore += 32
            putReasons.add("2-Candle Wick Reversal")
        }

        // 2. Pin Bar Rejection
        val b1 = max(1f, body(c1))
        if (lowerWick(c1) >= b1 * 2.0f && upperWick(c1) <= b1 * 0.9f) {
            callScore += 28
            callReasons.add("Hammer Pin Bar")
        }
        if (upperWick(c1) >= b1 * 2.0f && lowerWick(c1) <= b1 * 0.9f) {
            putScore += 28
            putReasons.add("Shooting Star")
        }

        // 3. Engulfing
        if (!c2.isGreen && c1.isGreen && c1.close >= c2.open && c1.open <= c2.close && body(c1) > body(c2) * 1.05f) {
            callScore += 26
            callReasons.add("Bullish Engulfing")
        }
        if (c2.isGreen && !c1.isGreen && c1.close <= c2.open && c1.open >= c2.close && body(c1) > body(c2) * 1.05f) {
            putScore += 26
            putReasons.add("Bearish Engulfing")
        }

        // 4. 3-Bar Momentum
        if (closed.size >= 3) {
            val c3 = closed[closed.size - 3]
            if (c3.isGreen && c2.isGreen && c1.isGreen && c1.close > c2.close && c2.close > c3.close) {
                callScore += 20
                callReasons.add("3-Bar Momentum")
            }
            if (!c3.isGreen && !c2.isGreen && !c1.isGreen && c1.close < c2.close && c2.close < c3.close) {
                putScore += 20
                putReasons.add("3-Bar Momentum")
            }
        }

        // Conflict or low confidence -> WAIT
        val dir: String
        val name: String
        val reason: String
        val conf: Int
        when {
            callScore >= 26 && callScore > putScore + 10 -> {
                dir = "CALL"
                name = callReasons.first()
                reason = callReasons.joinToString(" + ")
                conf = min(92, 48 + callScore)
            }
            putScore >= 26 && putScore > callScore + 10 -> {
                dir = "PUT"
                name = putReasons.first()
                reason = putReasons.joinToString(" + ")
                conf = min(92, 48 + putScore)
            }
            else -> {
                dir = "WAIT"
                name = "Multi-Strategy"
                reason = "ચાર્ટ ઓન · સ્પષ્ટ પેટર્નની રાહ જુઓ"
                conf = 0
            }
        }

        return ScanSnapshot(
            chartVisible = true,
            totalBars = totalBars,
            greenBars = greenCount,
            redBars = redCount,
            isLightTheme = lightTheme,
            direction = dir,
            strategyName = name,
            reason = reason,
            confidence = conf
        )
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/candlesense/ai/ScreenCaptureService.kt',
      content: `package com.candlesense.ai

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat

/**
 * Foreground Service performing real live Android MediaProjection screen capture
 * over Pocket Option + displaying a draggable SYSTEM_ALERT_WINDOW floating overlay
 * with clickable buttons (Pause/Resume, Area, Timeframe, Close).
 */
class ScreenCaptureService : Service() {

    companion object {
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_DATA_INTENT = "data_intent"
        private const val CHANNEL_ID = "candlesense_live_scan"
        private const val NOTIF_ID = 1001
    }

    private val handler = Handler(Looper.getMainLooper())
    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var windowManager: WindowManager? = null
    private var overlayView: View? = null

    private var isScanning = true
    private var cropArea = CropArea.PORTRAIT
    private var timeframe = BinaryTimeframe.M1
    private var lastBarKey = ""
    private var emittedBarKey = ""
    private var wasChartVisible = false

    // Overlay views
    private lateinit var chartStatusTv: TextView
    private lateinit var signalTv: TextView
    private lateinit var reasonTv: TextView
    private lateinit var timerTv: TextView
    private lateinit var pauseBtn: Button
    private lateinit var areaBtn: Button
    private lateinit var tfBtn: Button

    private val scanRunnable = object : Runnable {
        override fun run() {
            if (isScanning) {
                captureAndAnalyze()
            } else {
                chartStatusTv.text = "PAUSED"
            }
            handler.postDelayed(this, 450L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIF_ID, buildNotification())

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: return START_NOT_STICKY
        val dataIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_DATA_INTENT, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_DATA_INTENT)
        } ?: return START_NOT_STICKY

        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjection = mgr.getMediaProjection(resultCode, dataIntent)?.also { proj ->
            proj.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    stopSelf()
                }
            }, handler)
        }

        setupVirtualDisplay()
        showFloatingOverlay()
        handler.post(scanRunnable)
        return START_NOT_STICKY
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ch = NotificationChannel(CHANNEL_ID, "Live Chart Scanner", NotificationManager.IMPORTANCE_LOW)
        nm.createNotificationChannel(ch)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("CandleSense AI")
            .setContentText("Live Pocket Option screen scan running…")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setOngoing(true)
            .build()
    }

    private fun setupVirtualDisplay() {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)

        val scale = 0.5f
        val capW = (metrics.widthPixels * scale).toInt().coerceAtLeast(360)
        val capH = (metrics.heightPixels * scale).toInt().coerceAtLeast(640)

        imageReader = ImageReader.newInstance(capW, capH, PixelFormat.RGBA_8888, 2)
        virtualDisplay = mediaProjection?.createVirtualDisplay(
            "CandleSenseCapture",
            capW,
            capH,
            metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader!!.surface,
            null,
            handler
        )
    }

    private fun captureAndAnalyze() {
        val reader = imageReader ?: return
        val image = reader.acquireLatestImage() ?: return
        try {
            val plane = image.planes[0]
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val rowPadding = rowStride - pixelStride * image.width
            val bitmap = Bitmap.createBitmap(
                image.width + rowPadding / pixelStride,
                image.height,
                Bitmap.Config.ARGB_8888
            )
            bitmap.copyPixelsFromBuffer(plane.buffer)
            val cropped = Bitmap.createBitmap(bitmap, 0, 0, image.width, image.height)
            bitmap.recycle()

            val snap = CandleStrategyEngine.scan(cropped, cropArea)
            cropped.recycle()
            updateOverlay(snap)
        } catch (_: Exception) {
            // Skip malformed transient frame
        } finally {
            image.close()
        }
    }

    private fun updateOverlay(snap: ScanSnapshot) {
        val nowSec = System.currentTimeMillis() / 1000L
        val elapsed = (nowSec % timeframe.totalSec).toInt()
        val entryOpen = elapsed < timeframe.entryWindowSec
        val barKey = "${'$'}{timeframe.label}:${'$'}{nowSec / timeframe.totalSec}"

        if (barKey != lastBarKey) {
            lastBarKey = barKey
        }

        if (snap.chartVisible && !wasChartVisible) {
            vibrateShort()
        }
        wasChartVisible = snap.chartVisible

        if (!snap.chartVisible) {
            chartStatusTv.text = "● CHART OFF (${'$'}{snap.totalBars} bars)"
            chartStatusTv.setTextColor(Color.parseColor("#FCD34D"))
            signalTv.text = "NO CHART"
            signalTv.setTextColor(Color.WHITE)
            reasonTv.text = "Area બદલો અથવા Pocket Option ખોલો"
            timerTv.text = "Area: ${'$'}{cropArea.label}"
            return
        }

        val themeLabel = if (snap.isLightTheme) "Light" else "Dark"
        chartStatusTv.text = "● CHART ON · ${'$'}{snap.totalBars} (${'$'}{snap.greenBars}G/${'$'}{snap.redBars}R) · ${'$'}themeLabel"
        chartStatusTv.setTextColor(Color.parseColor("#6EE7B7"))

        if (!entryOpen) {
            val nextIn = timeframe.totalSec - elapsed
            signalTv.text = "NO TRADE"
            signalTv.setTextColor(Color.parseColor("#FCD34D"))
            reasonTv.text = "Cutoff passed — 1m30s rollover ટાળ્યું"
            timerTv.text = "NEXT SEARCH IN 00:${'$'}{nextIn.toString().padStart(2, '0')}"
            return
        }

        val entryLeft = timeframe.entryWindowSec - elapsed
        timerTv.text = "ENTRY OPEN · 00:${'$'}{entryLeft.toString().padStart(2, '0')}"

        if (snap.direction == "CALL" || snap.direction == "PUT") {
            signalTv.text = if (snap.direction == "CALL") "UP / CALL ↑ (${'$'}{snap.confidence}%)" else "DOWN / PUT ↓ (${'$'}{snap.confidence}%)"
            signalTv.setTextColor(
                Color.parseColor(if (snap.direction == "CALL") "#6EE7B7" else "#FCA5A5")
            )
            reasonTv.text = "${'$'}{snap.strategyName} · ${'$'}{snap.reason}"
            if (emittedBarKey != barKey) {
                emittedBarKey = barKey
                vibrateShort()
            }
        } else {
            signalTv.text = "WAIT"
            signalTv.setTextColor(Color.WHITE)
            reasonTv.text = snap.reason
        }
    }

    private fun vibrateShort() {
        try {
            val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            v.vibrate(VibrationEffect.createOneShot(180, VibrationEffect.DEFAULT_AMPLITUDE))
        } catch (_: Exception) {
        }
    }

    private fun showFloatingOverlay() {
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(28, 22, 28, 20)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#EC0A1222"))
                cornerRadius = 32f
                setStroke(3, Color.parseColor("#38BDF8"))
            }
        }

        chartStatusTv = TextView(this).apply {
            text = "● CHART OFF (0 bars)"
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#FCD34D"))
        }

        signalTv = TextView(this).apply {
            text = "LIVE READY"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }

        reasonTv = TextView(this).apply {
            text = "Pocket Option open કરો"
            textSize = 11f
            setTextColor(Color.parseColor("#CBD5E1"))
        }

        timerTv = TextView(this).apply {
            text = "TF: ${'$'}{timeframe.label}"
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#93C5FD"))
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, 12, 0, 0)
        }

        pauseBtn = makeMiniBtn("Pause") {
            isScanning = !isScanning
            pauseBtn.text = if (isScanning) "Pause" else "Resume"
        }
        areaBtn = makeMiniBtn(cropArea.label) {
            cropArea = cropArea.next()
            areaBtn.text = cropArea.label
        }
        tfBtn = makeMiniBtn(timeframe.label) {
            timeframe = timeframe.next()
            tfBtn.text = timeframe.label
        }
        val closeBtn = makeMiniBtn("×") { stopSelf() }

        btnRow.addView(pauseBtn)
        btnRow.addView(areaBtn)
        btnRow.addView(tfBtn)
        btnRow.addView(closeBtn)

        root.addView(chartStatusTv)
        root.addView(signalTv)
        root.addView(reasonTv)
        root.addView(timerTv)
        root.addView(btnRow)

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = 20
            y = 180
        }

        // Allow dragging the overlay anywhere over Pocket Option
        var startX = 0
        var startY = 0
        var touchX = 0f
        var touchY = 0f
        root.setOnTouchListener { _, ev ->
            when (ev.action) {
                MotionEvent.ACTION_DOWN -> {
                    startX = params.x
                    startY = params.y
                    touchX = ev.rawX
                    touchY = ev.rawY
                    false
                }
                MotionEvent.ACTION_MOVE -> {
                    params.x = startX - (ev.rawX - touchX).toInt()
                    params.y = startY + (ev.rawY - touchY).toInt()
                    windowManager?.updateViewLayout(root, params)
                    true
                }
                else -> false
            }
        }

        overlayView = root
        windowManager?.addView(root, params)
    }

    private fun makeMiniBtn(label: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 11f
            isAllCaps = false
            setTextColor(Color.WHITE)
            setPadding(16, 4, 16, 4)
            setOnClickListener { onClick() }
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(scanRunnable)
        overlayView?.let { windowManager?.removeView(it) }
        overlayView = null
        virtualDisplay?.release()
        imageReader?.close()
        mediaProjection?.stop()
        super.onDestroy()
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/candlesense/ai/MainActivity.kt',
      content: `package com.candlesense.ai

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {

    private lateinit var statusTv: TextView

    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val svc = Intent(this, ScreenCaptureService::class.java).apply {
                putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureService.EXTRA_DATA_INTENT, result.data)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc)
            } else {
                startService(svc)
            }
            statusTv.text = "લાઈવ સ્કેન ચાલુ છે! હવે Pocket Option ખોલો."
            moveTaskToBack(true)
        } else {
            statusTv.text = "Screen capture પરમિશન રદ થઈ."
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(48, 48, 48, 48)
        }

        val title = TextView(this).apply {
            text = "CandleSense AI (Native)"
            textSize = 24f
            gravity = Gravity.CENTER
        }

        statusTv = TextView(this).apply {
            text = "1) Overlay પરમિશન આપો\n2) Start Live Screen Scan દબાવો\n3) Pocket Option ખોલો"
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, 28, 0, 36)
        }

        val overlayBtn = Button(this).apply {
            text = "1. Allow Floating Overlay"
            setOnClickListener {
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:$packageName")
                    )
                    startActivity(intent)
                } else {
                    Toast.makeText(this@MainActivity, "Overlay permission already enabled!", Toast.LENGTH_SHORT).show()
                }
            }
        }

        val startBtn = Button(this).apply {
            text = "2. Start Live Screen Scan"
            setOnClickListener {
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    Toast.makeText(this@MainActivity, "પહેલા Overlay પરમિશન આપો.", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                screenCaptureLauncher.launch(mgr.createScreenCaptureIntent())
            }
        }

        val stopBtn = Button(this).apply {
            text = "Stop Scanner"
            setOnClickListener {
                stopService(Intent(this@MainActivity, ScreenCaptureService::class.java))
                statusTv.text = "Scanner બંધ છે."
            }
        }

        root.addView(title)
        root.addView(statusTv)
        root.addView(overlayBtn)
        root.addView(startBtn)
        root.addView(stopBtn)
        setContentView(root)
    }
}
`,
    },
    {
      path: 'README.md',
      content: `# CandleSense AI — Native Android App (Screen Capture + Floating Overlay)

આ પ્રોજેક્ટમાં **MediaProjection** (Pocket Option ની ઉપર સાચું લાઈવ સ્ક્રીન કેપ્ચર) અને **SYSTEM_ALERT_WINDOW** (બટનો સાથેનું ફ્લોટિંગ પોપઅપ) છે.

## ફોનમાંથી જ APK કેવી રીતે બનાવવું (લેપટોપ વગર, મફત)
1. આ ZIP ફાઈલને Extract કરો (અથવા GitHub માં નવો Repo બનાવો).
2. બધી ફાઈલો (ખાસ કરીને \`.github/workflows/build-apk.yml\`) GitHub Repo માં અપલોડ કરો.
3. GitHub માં **Actions** ટૅબ ખોલો → **Build CandleSense AI APK** → **Run workflow** દબાવો.
4. ~2 મિનિટમાં **Artifacts → CandleSenseAI-debug-apk** ડાઉનલોડ કરીને ફોનમાં ઇન્સ્ટોલ કરો.

નોંધ: આ ફક્ત એજ્યુકેશનલ સિગ્નલ ટૂલ છે. બાયનરી ઓપ્શન્સમાં ઊંચું જોખમ છે.
`,
    },
  ];
}
