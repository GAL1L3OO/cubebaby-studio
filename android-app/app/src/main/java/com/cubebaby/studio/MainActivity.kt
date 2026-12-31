package com.cubebaby.studio

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.webkit.*
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {
    companion object {
        private const val APP_ASSETS_ORIGIN = "https://appassets.androidplatform.net"
        private const val REQ_RECORD_AUDIO = 101
    }

    private lateinit var webView: WebView
    private lateinit var transport: UsbMidiTransport

    @Volatile private var usbConnected = false
    @Volatile private var usbLabel = "Conecte a Cube Baby via cabo OTG"
    private val usbLogs = ArrayList<String>()

    private val slotsLock = Any()
    private val sysexLock = Any()
    @Volatile private var pendingLatch: CountDownLatch? = null
    @Volatile private var lastReadSlots: List<CubeBabyPatch>? = null
    @Volatile private var lastAckReceived = false
    private val cachedSlots = mutableListOf(CubeBabyPatch(), CubeBabyPatch(), CubeBabyPatch())
    private var pendingWebAudioPermission: PermissionRequest? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        transport = UsbMidiTransport(
            context = this,
            onStatus = { connected, label ->
                usbConnected = connected
                usbLabel = label
                runOnUiThread {
                    if (::webView.isInitialized) {
                        webView.evaluateJavascript("window.dispatchEvent(new Event('android-usb-changed'));", null)
                    }
                }
            },
            onSysExFrame = { frame ->
                val parsed = CubeBabySysEx.parsePresetsResponse(frame)
                if (parsed != null && parsed.size == 3) {
                    synchronized(slotsLock) {
                        lastReadSlots = parsed
                        cachedSlots.clear()
                        cachedSlots.addAll(parsed)
                    }
                    pendingLatch?.countDown()
                } else if (frame.size == 12 && (frame[10].toInt() and 0xFF) == 0x01) {
                    lastAckReceived = true
                    pendingLatch?.countDown()
                }
            },
            onLog = { line ->
                synchronized(usbLogs) {
                    usbLogs.add(line)
                    if (usbLogs.size > 30) usbLogs.removeAt(0)
                }
            }
        )
        transport.register()
        transport.connect()

        webView = findViewById(R.id.webView)
        webView.setBackgroundColor(android.graphics.Color.parseColor("#101113"))
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            useWideViewPort = true
            loadWithOverviewMode = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                // Mantém apenas assets internos no WebView; links externos abrem no navegador do sistema
                // para nunca expor @JavascriptInterface (AndroidCubeBaby) a origens externas.
                if (url.scheme == "https" && url.host == "appassets.androidplatform.net") {
                    return false
                }
                if (url.scheme == "https" || url.scheme == "http") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, url))
                    } catch (_: Exception) {}
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val originStr = request.origin?.toString() ?: ""
                    val isTrustedOrigin = originStr == APP_ASSETS_ORIGIN || originStr.startsWith("$APP_ASSETS_ORIGIN/")
                    val wantsAudioOnly = request.resources.all { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
                    if (!isTrustedOrigin || !wantsAudioOnly) {
                        request.deny()
                        return@runOnUiThread
                    }
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        pendingWebAudioPermission?.deny()
                        pendingWebAudioPermission = request
                        ActivityCompat.requestPermissions(this@MainActivity, arrayOf(Manifest.permission.RECORD_AUDIO), REQ_RECORD_AUDIO)
                    }
                }
            }
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidCubeBaby")
        webView.loadUrl("$APP_ASSETS_ORIGIN/assets/www/index.html")
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_RECORD_AUDIO) {
            val pending = pendingWebAudioPermission
            pendingWebAudioPermission = null
            if (pending != null) {
                val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
                if (granted) {
                    pending.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    pending.deny()
                }
            }
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        transport.connect(force = false)
    }

    override fun onDestroy() {
        transport.unregister()
        super.onDestroy()
    }

    private fun patchToJson(p: CubeBabyPatch): JSONObject = JSONObject().apply {
        put("type_slot", p.typeSlot)
        put("tone", p.tone)
        put("gain", p.gain)
        put("reverb", p.reverb)
        put("delay_mix", p.delayMix)
        put("volume", p.volume)
        put("delay_fb", p.delayFb)
        put("delay_time", p.delayTime)
        put("mod", p.mod)
        put("ir_cab_slot", p.irCabSlot)
        put("footswitch_c_preamp", p.swCPreamp)
        put("footswitch_b_mod_delay", p.swBModDelay)
        put("footswitch_a_reverb_ir", p.swAReverbIr)
    }

    private fun jsonToPatch(j: JSONObject): CubeBabyPatch = CubeBabyPatch(
        typeSlot = j.optInt("type_slot", 5),
        tone = j.optInt("tone", 55),
        gain = j.optInt("gain", 65),
        reverb = j.optInt("reverb", 35),
        delayMix = j.optInt("delay_mix", 25),
        volume = j.optInt("volume", 75),
        delayFb = j.optInt("delay_fb", 30),
        delayTime = j.optInt("delay_time", 45),
        mod = j.optInt("mod", 50),
        irCabSlot = j.optInt("ir_cab_slot", 3),
        swCPreamp = j.optBoolean("footswitch_c_preamp", true),
        swBModDelay = j.optBoolean("footswitch_b_mod_delay", true),
        swAReverbIr = j.optBoolean("footswitch_a_reverb_ir", true)
    )

    inner class AndroidBridge {
        @JavascriptInterface
        fun connectUsb() {
            runOnUiThread { transport.connect() }
        }

        @JavascriptInterface
        fun getUsbStatusJson(): String {
            val logsArr = JSONArray()
            synchronized(usbLogs) { usbLogs.forEach { logsArr.put(it) } }
            return JSONObject().apply {
                put("status", if (usbConnected) "connected" else "disconnected")
                put("platform", "Android USB-OTG")
                put("primary_device", JSONObject().apply {
                    put("name", usbLabel)
                    put("vid_pid", "301A:5555")
                    put("source", "Android UsbManager / MidiManager")
                })
                put("matched_devices", JSONArray())
                put("audio_interfaces", JSONArray().apply { put("Android USB Audio / Microfone") })
                put("midi_interfaces", JSONArray().apply { if (usbConnected) put(usbLabel) })
                put("troubleshooting", logsArr)
            }.toString()
        }

        @JavascriptInterface
        fun getMidiPortsJson(): String {
            val ins = JSONArray()
            val outs = JSONArray()
            if (usbConnected) {
                ins.put(JSONObject().apply { put("id", 0); put("name", usbLabel); put("is_cubebaby", true) })
                outs.put(JSONObject().apply { put("id", 0); put("name", usbLabel); put("is_cubebaby", true) })
            }
            return JSONObject().apply {
                put("inputs", ins)
                put("outputs", outs)
                put("recommended_in_id", if (usbConnected) 0 else JSONObject.NULL)
                put("recommended_out_id", if (usbConnected) 0 else JSONObject.NULL)
            }.toString()
        }

        @JavascriptInterface
        fun readPresetsJson(): String = synchronized(sysexLock) {
            if (!usbConnected) {
                transport.connect()
                return JSONObject().put("ok", false).put("error", "Cube Baby não conectada via cabo USB-OTG.").toString()
            }
            lastReadSlots = null
            val latch = CountDownLatch(1)
            pendingLatch = latch
            val sent = transport.sendSysEx(CubeBabySysEx.buildReadAllPresetsRequest())
            if (!sent) return JSONObject().put("ok", false).put("error", "Falha ao enviar leitura SysEx via OTG.").toString()
            latch.await(1500, TimeUnit.MILLISECONDS)
            val res = lastReadSlots ?: return JSONObject().put("ok", false).put("error", "Sem resposta SysEx da Cube Baby (confira o cabo OTG de dados).").toString()
            return JSONObject().apply {
                put("ok", true)
                put("presets", JSONObject().apply {
                    put("A", JSONObject().put("patch", patchToJson(res[0])))
                    put("B", JSONObject().put("patch", patchToJson(res[1])))
                    put("C", JSONObject().put("patch", patchToJson(res[2])))
                })
            }.toString()
        }

        @JavascriptInterface
        fun writeSinglePresetJson(slotLetter: String, patchJsonStr: String): String = synchronized(sysexLock) {
            if (!usbConnected) return JSONObject().put("ok", false).put("error", "Cube Baby não conectada via OTG.").toString()
            val idx = when (slotLetter.uppercase()) { "B" -> 1; "C" -> 2; else -> 0 }
            val block48 = ByteArray(48)
            synchronized(slotsLock) {
                cachedSlots[idx] = jsonToPatch(JSONObject(patchJsonStr))
                for (i in 0..2) System.arraycopy(CubeBabySysEx.encodeSlot16(cachedSlots[i]), 0, block48, i * 16, 16)
            }
            lastAckReceived = false
            val latch = CountDownLatch(1)
            pendingLatch = latch
            val ok = transport.sendSysEx(CubeBabySysEx.buildWriteAllPresetsFrame(block48))
            if (ok) latch.await(1000, TimeUnit.MILLISECONDS)
            return JSONObject().put("ok", ok).put("ack", lastAckReceived).toString()
        }

        @JavascriptInterface
        fun writeBankJson(slotsJsonStr: String): String = synchronized(sysexLock) {
            if (!usbConnected) return JSONObject().put("ok", false).put("error", "Cube Baby não conectada via OTG.").toString()
            val j = JSONObject(slotsJsonStr)
            val block48 = ByteArray(48)
            synchronized(slotsLock) {
                listOf("A", "B", "C").forEachIndexed { i, k ->
                    if (j.has(k)) cachedSlots[i] = jsonToPatch(j.getJSONObject(k))
                }
                for (i in 0..2) System.arraycopy(CubeBabySysEx.encodeSlot16(cachedSlots[i]), 0, block48, i * 16, 16)
            }
            val ok = transport.sendSysEx(CubeBabySysEx.buildWriteAllPresetsFrame(block48))
            return JSONObject().put("ok", ok).toString()
        }

        @JavascriptInterface
        fun sendLiveParamJson(slotLetter: String, knob: String, valueStr: String): String = synchronized(sysexLock) {
            if (!usbConnected) return JSONObject().put("ok", false).put("error", "USB OTG desconectada").toString()
            val slotIdx = when (slotLetter.uppercase()) { "B" -> 1; "C" -> 2; else -> 0 }
            val num = valueStr.toDoubleOrNull() ?: if (valueStr.equals("true", ignoreCase = true)) 1.0 else 0.0
            val pair: Pair<Int, Int>? = synchronized(slotsLock) {
                val p = cachedSlots[slotIdx]
                when (knob) {
                    "type_slot" -> { p.typeSlot = num.toInt().coerceIn(1, 9); 0x00 to (p.typeSlot - 1) }
                    "tone" -> { p.tone = num.roundToInt().coerceIn(0, 100); 0x01 to ((p.tone / 100.0) * 7).roundToInt().coerceIn(0, 7) }
                    "gain" -> { p.gain = num.roundToInt().coerceIn(0, 100); 0x02 to ((p.gain / 100.0) * 15).roundToInt().coerceIn(0, 15) }
                    "reverb" -> { p.reverb = num.roundToInt().coerceIn(0, 100); 0x03 to ((p.reverb / 100.0) * 15).roundToInt().coerceIn(0, 15) }
                    "delay_mix" -> { p.delayMix = num.roundToInt().coerceIn(0, 100); 0x04 to ((p.delayMix / 100.0) * 127).roundToInt().coerceIn(0, 127) }
                    "volume" -> { p.volume = num.roundToInt().coerceIn(0, 100); 0x05 to ((p.volume / 100.0) * 127).roundToInt().coerceIn(0, 127) }
                    "delay_fb" -> { p.delayFb = num.roundToInt().coerceIn(0, 100); 0x06 to ((p.delayFb / 100.0) * 31).roundToInt().coerceIn(0, 31) }
                    "delay_time" -> { p.delayTime = num.roundToInt().coerceIn(0, 100); 0x07 to ((p.delayTime / 100.0) * 127).roundToInt().coerceIn(0, 127) }
                    "mod" -> {
                        p.mod = num.roundToInt().coerceIn(0, 100)
                        0x08 to (if (p.mod in 44..56) 8 else ((p.mod / 100.0) * 15).roundToInt().coerceIn(0, 15))
                    }
                    "ir_cab_slot" -> { p.irCabSlot = num.toInt().coerceIn(1, 9); 0x09 to (p.irCabSlot - 1) }
                    "footswitch_a_reverb_ir" -> { p.swAReverbIr = num > 0.5; 0x0A to if (p.swAReverbIr) 1 else 0 }
                    "footswitch_b_mod_delay" -> { p.swBModDelay = num > 0.5; 0x0B to if (p.swBModDelay) 1 else 0 }
                    "footswitch_c_preamp" -> { p.swCPreamp = num > 0.5; 0x0C to if (p.swCPreamp) 1 else 0 }
                    else -> null
                }
            }
            if (pair == null) return JSONObject().put("ok", true).toString()
            val ok = transport.sendSysEx(CubeBabySysEx.buildLiveParamFrame(slotIdx, pair.first, pair.second))
            return JSONObject().put("ok", ok).toString()
        }

        @JavascriptInterface
        fun applyPatchLiveJson(slotLetter: String, patchJsonStr: String): String = synchronized(sysexLock) {
            if (!usbConnected) return JSONObject().put("ok", false).put("error", "USB OTG desconectada").toString()
            val slotIdx = when (slotLetter.uppercase()) { "B" -> 1; "C" -> 2; else -> 0 }
            val patch = jsonToPatch(JSONObject(patchJsonStr))
            synchronized(slotsLock) { cachedSlots[slotIdx] = patch }
            val raw16 = CubeBabySysEx.encodeSlot16(patch)
            var allOk = true
            for (pid in 0..0x0C) {
                val ok = transport.sendSysEx(CubeBabySysEx.buildLiveParamFrame(slotIdx, pid, raw16[pid].toInt() and 0xFF))
                if (!ok) allOk = false
                try { Thread.sleep(14) } catch (_: Exception) {}
            }
            return JSONObject().put("ok", allOk).toString()
        }

        @JavascriptInterface
        fun searchCommunityPresetsJson(query: String, sort: String, page: Int, limit: Int): String {
            return CommunityPresetsClient.searchJson(query, sort, page, limit)
        }

        @JavascriptInterface
        fun checkAppUpdateJson(): String {
            return AppUpdater.checkUpdateJson(this@MainActivity)
        }

        @JavascriptInterface
        fun installAppUpdateJson(assetUrl: String, assetName: String): String {
            return AppUpdater.downloadAndInstallApkJson(this@MainActivity, assetUrl, assetName)
        }
    }
}
