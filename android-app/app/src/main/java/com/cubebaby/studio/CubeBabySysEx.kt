package com.cubebaby.studio

import kotlin.math.roundToInt

data class CubeBabyPatch(
    var typeSlot: Int = 5,
    var tone: Int = 55,
    var gain: Int = 65,
    var reverb: Int = 35,
    var delayMix: Int = 25,
    var volume: Int = 75,
    var delayFb: Int = 30,
    var delayTime: Int = 45,
    var mod: Int = 50,
    var irCabSlot: Int = 3,
    var swCPreamp: Boolean = true,
    var swBModDelay: Boolean = true,
    var swAReverbIr: Boolean = true
)

object CubeBabySysEx {
    private val HEADER = byteArrayOf(0x00, 0x32, 0x01, 0x08, 0x00, 0x00, 0x00, 0x00, 0x7F, 0x00)
    private val PRESET_BLOCK_ADDR = byteArrayOf(0x05, 0x00, 0x00, 0x00, 0x00, 0x30, 0x00, 0x00)

    fun pack7Bit(raw: ByteArray): ByteArray {
        val out = ArrayList<Byte>(raw.size + (raw.size / 6) + 2)
        var i = 0
        while (i < raw.size) {
            val chunkEnd = minOf(i + 6, raw.size)
            val chunkLen = chunkEnd - i
            var msbs = 0
            val lowBytes = ByteArray(chunkLen)
            for (j in 0 until chunkLen) {
                val b = raw[i + j].toInt() and 0xFF
                if ((b and 0x80) != 0) msbs = msbs or (1 shl j)
                lowBytes[j] = (b and 0x7F).toByte()
            }
            val headerByte = (0x01 or ((msbs shl 2) and 0x7C)) and 0x7F
            out.add(headerByte.toByte())
            lowBytes.forEach { out.add(it) }
            i += 6
        }
        return out.toByteArray()
    }

    fun unpack7Bit(packed: ByteArray): ByteArray {
        val out = ArrayList<Byte>(packed.size)
        var i = 0
        while (i < packed.size) {
            val hdr = packed[i].toInt() and 0x7F
            val msbs = (hdr shr 2) and 0x3F
            i++
            var j = 0
            while (j < 6 && i < packed.size) {
                var v = packed[i].toInt() and 0x7F
                if (((msbs shr j) and 1) != 0) v = v or 0x80
                out.add(v.toByte())
                i++
                j++
            }
        }
        return out.toByteArray()
    }

    private fun wrapFrame(rawBody: ByteArray): ByteArray {
        val sum = rawBody.sumOf { it.toInt() and 0xFF }
        val checksum = (sum.inv()) and 0xFF
        val withChk = rawBody + checksum.toByte()
        val packed = pack7Bit(withChk)
        return byteArrayOf(0xF0.toByte()) + HEADER + packed + byteArrayOf(0xF7.toByte())
    }

    fun buildReadAllPresetsRequest(): ByteArray = wrapFrame(PRESET_BLOCK_ADDR)

    fun buildWriteAllPresetsFrame(block48: ByteArray): ByteArray {
        require(block48.size == 48) { "Block must be 48 bytes" }
        return wrapFrame(PRESET_BLOCK_ADDR + block48)
    }

    fun buildLiveParamFrame(slotIndex: Int, paramId: Int, rawValue: Int): ByteArray {
        val addrByte = ((slotIndex * 16) + paramId) and 0xFF
        val body = byteArrayOf(
            0x05, addrByte.toByte(), 0x00, 0x00,
            0x80.toByte(), 0x01, 0x00, 0x00,
            (rawValue and 0xFF).toByte()
        )
        return wrapFrame(body)
    }

    fun encodeSlot16(p: CubeBabyPatch): ByteArray {
        val b = ByteArray(16)
        b[0] = (p.typeSlot - 1).coerceIn(0, 8).toByte()
        b[1] = ((p.tone / 100.0) * 7).roundToInt().coerceIn(0, 7).toByte()
        b[2] = ((p.gain / 100.0) * 15).roundToInt().coerceIn(0, 15).toByte()
        b[3] = ((p.reverb / 100.0) * 15).roundToInt().coerceIn(0, 15).toByte()
        b[4] = ((p.delayMix / 100.0) * 127).roundToInt().coerceIn(0, 127).toByte()
        b[5] = ((p.volume / 100.0) * 127).roundToInt().coerceIn(0, 127).toByte()
        b[6] = ((p.delayFb / 100.0) * 31).roundToInt().coerceIn(0, 31).toByte()
        b[7] = ((p.delayTime / 100.0) * 127).roundToInt().coerceIn(0, 127).toByte()
        b[8] = ((p.mod / 100.0) * 15).roundToInt().coerceIn(0, 15).toByte()
        b[9] = (p.irCabSlot - 1).coerceIn(0, 8).toByte()
        b[10] = if (p.swCPreamp) 1 else 0
        b[11] = if (p.swBModDelay) 1 else 0
        b[12] = if (p.swAReverbIr) 1 else 0
        return b
    }

    fun decodeSlot16(b: ByteArray, offset: Int): CubeBabyPatch {
        fun u(idx: Int) = b[offset + idx].toInt() and 0xFF
        return CubeBabyPatch(
            typeSlot = (u(0) + 1).coerceIn(1, 9),
            tone = ((u(1) / 7.0) * 100).roundToInt().coerceIn(0, 100),
            gain = ((u(2) / 15.0) * 100).roundToInt().coerceIn(0, 100),
            reverb = ((u(3) / 15.0) * 100).roundToInt().coerceIn(0, 100),
            delayMix = ((u(4) / 127.0) * 100).roundToInt().coerceIn(0, 100),
            volume = ((u(5) / 127.0) * 100).roundToInt().coerceIn(0, 100),
            delayFb = ((u(6) / 31.0) * 100).roundToInt().coerceIn(0, 100),
            delayTime = ((u(7) / 127.0) * 100).roundToInt().coerceIn(0, 100),
            mod = ((u(8) / 15.0) * 100).roundToInt().coerceIn(0, 100),
            irCabSlot = (u(9) + 1).coerceIn(1, 9),
            swCPreamp = u(10) != 0,
            swBModDelay = u(11) != 0,
            swAReverbIr = u(12) != 0
        )
    }

    fun parsePresetsResponse(frame: ByteArray): List<CubeBabyPatch>? {
        if (frame.size < 65) return null
        val payload = frame.sliceArray(11 until frame.size - 1)
        val unpacked = unpack7Bit(payload)
        if (unpacked.size < 56) return null
        val block48 = unpacked.sliceArray(8 until 56)
        return listOf(decodeSlot16(block48, 0), decodeSlot16(block48, 16), decodeSlot16(block48, 32))
    }
}
