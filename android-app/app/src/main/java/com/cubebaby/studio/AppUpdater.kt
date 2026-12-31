package com.cubebaby.studio

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Verificador e instalador in-app de atualizações via GitHub Releases (GAL1L3OO/cubebaby-studio).
 * Baixa o APK para o cache privado e abre o instalador nativo do Android via FileProvider,
 * atualizando o app por cima sem apagar os presets salvos.
 */
object AppUpdater {
    private const val GITHUB_REPO = "GAL1L3OO/cubebaby-studio"
    private const val LATEST_RELEASE_URL = "https://api.github.com/repos/$GITHUB_REPO/releases/latest"
    private const val MAX_APK_BYTES = 150 * 1024 * 1024L
    private const val TIMEOUT_MS = 12_000

    private val ALLOWED_HOSTS = setOf(
        "github.com",
        "api.github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github-releases.githubusercontent.com"
    )

    private fun parseVersion(raw: String): List<Int> {
        val cleaned = raw.trim().removePrefix("v").removePrefix("V")
        val nums = Regex("\\d+").findAll(cleaned).map { it.value.toIntOrNull() ?: 0 }.take(4).toList()
        return if (nums.isEmpty()) listOf(0) else nums
    }

    private fun isNewer(latest: String, current: String): Boolean {
        val l = parseVersion(latest)
        val c = parseVersion(current)
        val maxLen = maxOf(l.size, c.size)
        for (i in 0 until maxLen) {
            val lv = l.getOrElse(i) { 0 }
            val cv = c.getOrElse(i) { 0 }
            if (lv != cv) return lv > cv
        }
        return false
    }

    private fun getInstalledVersion(context: Context): String {
        return try {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            info.versionName ?: "2.1.0"
        } catch (_: Exception) {
            "2.1.0"
        }
    }

    private fun isAllowedDownloadUrl(rawUrl: String): Boolean {
        val u = try { URL(rawUrl) } catch (_: Exception) { return false }
        if (!u.protocol.equals("https", ignoreCase = true)) return false
        val host = (u.host ?: "").lowercase()
        return host in ALLOWED_HOSTS || host.endsWith(".githubusercontent.com")
    }

    fun checkUpdateJson(context: Context): String {
        val currentVersion = getInstalledVersion(context)
        return try {
            val conn = (URL(LATEST_RELEASE_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "CubeBaby-Studio-Android/$currentVersion")
            }
            val code = conn.responseCode
            if (code == 404) {
                return JSONObject().apply {
                    put("ok", true)
                    put("current_version", currentVersion)
                    put("latest_version", currentVersion)
                    put("update_available", false)
                    put("message", "Nenhuma release publicada ainda.")
                }.toString()
            }
            if (code !in 200..299) {
                return JSONObject().apply {
                    put("ok", false)
                    put("current_version", currentVersion)
                    put("error", "GitHub retornou HTTP $code.")
                }.toString()
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()

            val json = JSONObject(body)
            val tagName = json.optString("tag_name", "").trim()
            val latest = tagName.removePrefix("v").removePrefix("V").ifBlank { currentVersion }
            val releaseUrl = json.optString("html_url", "https://github.com/$GITHUB_REPO/releases")
            val releaseNotes = json.optString("body", "").trim().take(2500)

            var bestApk: JSONObject? = null
            val assets = json.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.optJSONObject(i) ?: continue
                    val name = a.optString("name", "")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        if (bestApk == null || (!name.contains("debug", ignoreCase = true) && bestApk.optString("name").contains("debug", ignoreCase = true))) {
                            bestApk = a
                        }
                    }
                }
            }

            JSONObject().apply {
                put("ok", true)
                put("current_version", currentVersion)
                put("latest_version", latest)
                put("tag_name", tagName.ifBlank { "v$latest" })
                put("update_available", isNewer(latest, currentVersion))
                put("release_url", releaseUrl)
                put("release_notes", releaseNotes)
                put("asset_name", bestApk?.optString("name", "") ?: "")
                put("asset_url", bestApk?.optString("browser_download_url", "") ?: "")
                put("asset_size", bestApk?.optLong("size", 0L) ?: 0L)
            }.toString()
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("current_version", currentVersion)
                put("error", "Erro ao verificar atualizações: ${e.message ?: "sem conexão"}")
            }.toString()
        }
    }

    fun downloadAndInstallApkJson(context: Context, assetUrl: String, assetName: String): String {
        return try {
            if (!isAllowedDownloadUrl(assetUrl)) {
                return JSONObject().put("ok", false).put("error", "URL de APK não autorizada.").toString()
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(permIntent)
                return JSONObject().apply {
                    put("ok", true)
                    put("needs_permission", true)
                    put("message", "Ative 'Permitir desta fonte' nas configurações do Android e toque em Atualizar novamente.")
                }.toString()
            }

            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            // Limpa APKs antigos do cache antes de baixar o novo
            updatesDir.listFiles()?.forEach { old ->
                if (old.isFile && old.name.endsWith(".apk", ignoreCase = true)) {
                    try { old.delete() } catch (_: Exception) {}
                }
            }

            val safeName = assetName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "CubeBabyStudio-update.apk" }
            val outFile = File(updatesDir, if (safeName.endsWith(".apk", ignoreCase = true)) safeName else "$safeName.apk")

            // Segue redirecionamento do GitHub validando cada host
            var currentUrl = assetUrl
            var conn: HttpURLConnection? = null
            var redirects = 0
            while (redirects < 5) {
                if (!isAllowedDownloadUrl(currentUrl)) {
                    return JSONObject().put("ok", false).put("error", "Redirecionamento para host não autorizado.").toString()
                }
                val c = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 60_000
                    setRequestProperty("User-Agent", "CubeBaby-Studio-Android/${getInstalledVersion(context)}")
                }
                val code = c.responseCode
                if (code in listOf(301, 302, 303, 307, 308)) {
                    val loc = c.getHeaderField("Location") ?: break
                    c.disconnect()
                    currentUrl = URL(URL(currentUrl), loc).toString()
                    redirects++
                } else {
                    conn = c
                    break
                }
            }

            val activeConn = conn ?: return JSONObject().put("ok", false).put("error", "Muitos redirecionamentos no download.").toString()
            if (activeConn.responseCode !in 200..299) {
                val rc = activeConn.responseCode
                activeConn.disconnect()
                return JSONObject().put("ok", false).put("error", "Falha no download do APK (HTTP $rc).").toString()
            }

            var totalBytes = 0L
            activeConn.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(32_768)
                    var firstChunk = true
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        if (firstChunk) {
                            firstChunk = false
                            // APK é um arquivo ZIP: deve iniciar com PK\x03\x04
                            if (read < 4 || buf[0] != 0x50.toByte() || buf[1] != 0x4B.toByte()) {
                                outFile.delete()
                                return JSONObject().put("ok", false).put("error", "O arquivo baixado não é um APK válido.").toString()
                            }
                        }
                        totalBytes += read
                        if (totalBytes > MAX_APK_BYTES) {
                            outFile.delete()
                            return JSONObject().put("ok", false).put("error", "APK excedeu o limite máximo (150 MB).").toString()
                        }
                        output.write(buf, 0, read)
                    }
                }
            }
            activeConn.disconnect()

            val apkUri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", outFile)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(installIntent)

            JSONObject().apply {
                put("ok", true)
                put("installing", true)
                put("bytes_downloaded", totalBytes)
                put("message", "APK baixado! Confirme 'Atualizar' na tela do Android.")
            }.toString()
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("error", "Erro ao baixar/instalar atualização: ${e.message ?: "desconhecido"}")
            }.toString()
        }
    }
}
