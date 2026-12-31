package com.cubebaby.studio

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Cliente nativo Android para a biblioteca pública de presets da comunidade
 * (https://cube-baby-presets.vercel.app/pt/presets).
 *
 * Executa via HttpURLConnection fora do WebView (evita bloqueios de CORS) e
 * converte os valores físicos dos knobs para o formato CubeBabyPatch (0..100 / slots 1..9).
 */
object CommunityPresetsClient {
    private const val COMMUNITY_SITE_URL = "https://cube-baby-presets.vercel.app/pt/presets"
    private const val COMMUNITY_ORIGIN = "https://cube-baby-presets.vercel.app"
    private const val USER_AGENT = "CubeBabyStudio-Android/2.1.0"
    private const val MAX_RESPONSE_BYTES = 2 * 1024 * 1024

    private val cacheLock = Any()
    @Volatile private var cachedBackend: Pair<String, String>? = null

    private val scriptRegex = Regex("""<script[^>]+src="([^"]+\.js)"""")
    private val supabaseRegex = Regex(""""(https://[a-z0-9-]+\.supabase\.co)"\s*,\s*"(eyJ[A-Za-z0-9_.-]+)""")

    private val preampNames = arrayOf(
        "Power-Zone Clean",
        "US Gold 100 Clean",
        "Two Stone Coral OD",
        "Doctor3 B",
        "Cali JP A",
        "Day Tripper OD",
        "Shittcow Dist",
        "Wo Stone Coral OD",
        "Mr Smith Dist",
    )

    private val irNames = arrayOf(
        "IR OFF",
        "Line 6 Vetta (1x12)",
        "Marshall 1960AV (4x12)",
        "Marshall 1960A T75 (4x12)",
        "VHT Deliverance (2x12)",
        "Soldano (2x12)",
        "Peavey 5150 + Mesa OS (4x12)",
        "JSX KT77 + Stiletto (4x12)",
        "Diezel V30 SM57 (4x12)",
    )

    private fun clamp(v: Int, lo: Int, hi: Int): Int = v.coerceIn(lo, hi)

    private fun scale(raw: Double, maxRaw: Int): Int {
        if (raw <= 0.0 || maxRaw <= 0) return 0
        return clamp(((raw / maxRaw.toDouble()) * 100.0).roundToInt(), 0, 100)
    }

    private fun readLimited(conn: HttpURLConnection): String {
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        if (stream == null) return ""
        stream.use { input ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(8192)
            var total = 0
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                total += n
                if (total > MAX_RESPONSE_BYTES) {
                    throw IllegalStateException("Resposta remota excedeu o limite de 2 MB.")
                }
                out.write(buf, 0, n)
            }
            return out.toString(Charsets.UTF_8.name())
        }
    }

    private fun httpGet(urlStr: String, headers: Map<String, String> = emptyMap()): Pair<String, String?> {
        val url = URL(urlStr)
        require(url.protocol.equals("https", ignoreCase = true)) { "Apenas HTTPS é permitido." }
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10000
            readTimeout = 12000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", USER_AGENT)
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        try {
            val code = conn.responseCode
            val body = readLimited(conn)
            if (code !in 200..299) {
                throw IllegalStateException("Servidor respondeu HTTP $code")
            }
            return body to conn.getHeaderField("Content-Range")
        } finally {
            conn.disconnect()
        }
    }

    private fun discoverBackend(): Pair<String, String> {
        cachedBackend?.let { return it }
        synchronized(cacheLock) {
            cachedBackend?.let { return it }
            val (html, _) = httpGet(COMMUNITY_SITE_URL)
            val scripts = scriptRegex.findAll(html).map { it.groupValues[1] }.toList()
            for (sc in scripts) {
                if (!sc.contains("/chunks/")) continue
                val fullUrl = if (sc.startsWith("https://")) sc else "$COMMUNITY_ORIGIN$sc"
                val jsText = try {
                    httpGet(fullUrl).first
                } catch (_: Exception) {
                    continue
                }
                val m = supabaseRegex.find(jsText)
                if (m != null) {
                    val pair = m.groupValues[1] to m.groupValues[2]
                    cachedBackend = pair
                    return pair
                }
            }
            throw IllegalStateException(
                "Não foi possível localizar o catálogo público em cube-baby-presets.vercel.app. Verifique sua conexão."
            )
        }
    }

    private fun convertSiteKnobsToPatch(knobs: JSONObject?): JSONObject {
        val k = knobs ?: JSONObject()
        val rawType = k.optInt("type", 0)
        val rawIr = k.optInt("ir_cab", 0)
        val rawMod = if (k.has("mod") && !k.isNull("mod")) k.optInt("mod", 7) else 7

        val typeSlot = clamp(rawType + 1, 1, 9)
        val irCabSlot = clamp(rawIr + 1, 1, 9)
        val modPct = if (rawMod == 7) 50 else scale(rawMod.toDouble(), 15)

        val gainPct = scale(k.optDouble("gain", 0.0), 7)
        val tonePct = scale(k.optDouble("tone", 7.0), 15)
        val reverbPct = scale(k.optDouble("reverb", 0.0), 15)
        val delayTimePct = scale(k.optDouble("time", 0.0), 31)
        val delayFbPct = scale(k.optDouble("fb", 0.0), 127)
        val delayMixPct = scale(k.optDouble("mix", 0.0), 127)
        val volumePct = scale(k.optDouble("volume", 85.0), 127)

        return JSONObject().apply {
            put("type_slot", typeSlot)
            put("gain", gainPct)
            put("tone", tonePct)
            put("mod", modPct)
            put("delay_time", delayTimePct)
            put("delay_fb", delayFbPct)
            put("delay_mix", delayMixPct)
            put("reverb", reverbPct)
            put("ir_cab_slot", irCabSlot)
            put("volume", volumePct)
            put("footswitch_a_reverb_ir", true)
            put("footswitch_b_mod_delay", delayMixPct > 5 || abs(modPct - 50) > 6)
            put("footswitch_c_preamp", true)
        }
    }

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    fun searchJson(query: String, sort: String, page: Int, limit: Int): String {
        return try {
            val (baseUrl, anonKey) = discoverBackend()
            val safePage = page.coerceAtLeast(1)
            val safeLimit = limit.coerceIn(1, 40)
            val offset = (safePage - 1) * safeLimit

            val params = mutableListOf(
                "select" to "id,created_at,name,description,knobs_values,model_id,custom_ir,vote_up_count,vote_down_count,vote_score,user:user_id(username)",
                "limit" to safeLimit.toString(),
                "offset" to offset.toString(),
                "model_id" to "eq.cube-baby",
            )

            val cleanQ = query.trim()
            if (cleanQ.isNotEmpty()) {
                val safeQ = cleanQ.replace(",", " ").replace("(", " ").replace(")", " ").replace("*", " ").trim()
                if (safeQ.isNotEmpty()) {
                    params.add("or" to "(name.ilike.*$safeQ*,description.ilike.*$safeQ*)")
                }
            }

            if (sort == "recent") {
                params.add("order" to "created_at.desc")
            } else {
                params.add("order" to "vote_score.desc,created_at.desc")
            }

            val qs = params.joinToString("&") { (k, v) -> "${enc(k)}=${enc(v)}" }
            val url = "$baseUrl/rest/v1/presets?$qs"
            val (rawBody, contentRange) = httpGet(
                url,
                mapOf(
                    "apikey" to anonKey,
                    "Authorization" to "Bearer $anonKey",
                    "Accept" to "application/json",
                    "Prefer" to "count=exact",
                )
            )

            val rows = JSONArray(rawBody)
            var total = rows.length()
            if (contentRange != null && contentRange.contains("/")) {
                contentRange.substringAfterLast("/").toIntOrNull()?.let { total = it }
            }

            val presetsOut = JSONArray()
            for (i in 0 until rows.length()) {
                val row = rows.optJSONObject(i) ?: continue
                val patch = convertSiteKnobsToPatch(row.optJSONObject("knobs_values"))
                val userAny = row.opt("user")
                val userObj = when (userAny) {
                    is JSONObject -> userAny
                    is JSONArray -> userAny.optJSONObject(0)
                    else -> null
                }
                val author = userObj?.optString("username")?.takeIf { it.isNotBlank() } ?: "Comunidade"
                val name = row.optString("name", "").trim().ifEmpty { "Preset #${row.opt("id")}" }
                val desc = row.optString("description", "").trim()
                val typeSlot = patch.optInt("type_slot", 1)
                val irSlot = patch.optInt("ir_cab_slot", 1)
                val preampLabel = "%02d %s".format(typeSlot, preampNames.getOrElse(typeSlot - 1) { "Slot $typeSlot" })
                val irLabel = "%02d %s".format(irSlot, irNames.getOrElse(irSlot - 1) { "Slot $irSlot" })

                presetsOut.put(JSONObject().apply {
                    put("id", row.opt("id"))
                    put("name", name)
                    put("description", desc)
                    put("author", author)
                    put("vote_score", row.optInt("vote_score", 0))
                    put("mapped_preamp", preampLabel)
                    put("mapped_ir", irLabel)
                    put("patch", patch)
                    put("source_url", COMMUNITY_SITE_URL)
                })
            }

            JSONObject().apply {
                put("ok", true)
                put("source", COMMUNITY_SITE_URL)
                put("query", cleanQ)
                put("sort", sort)
                put("page", safePage)
                put("limit", safeLimit)
                put("total", total)
                put("presets", presetsOut)
            }.toString()
        } catch (exc: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("error", exc.message ?: "Falha ao carregar biblioteca da comunidade.")
                put("presets", JSONArray())
                put("total", 0)
            }.toString()
        }
    }
}
