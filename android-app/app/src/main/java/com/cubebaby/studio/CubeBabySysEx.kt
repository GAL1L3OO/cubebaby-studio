package com.cubebaby.studio

import java.math.BigInteger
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
    val PREAMP_NAMES = listOf(
        "1. US Clean (Fender Twin)",
        "2. US Crunch (Fender Tweed)",
        "3. UK Clean (Vox AC30)",
        "4. UK Crunch (Marshall JCM)",
        "5. Coral OD (Marshall Plexi/OD)",
        "6. US High Gain (Mesa Recto)",
        "7. UK High Gain (Marshall JVM)",
        "8. 5150 Metal (Peavey 5150)",
        "9. Lead Solo (Soldano/Bogner)"
    )

    val IR_CAB_NAMES = listOf(
        "1. IR OFF (Direct / Bypass)",
        "2. Fender 1x12 Twin",
        "3. Marshall 1960AV 4x12",
        "4. Mesa Boogie 4x12 Recto",
        "5. Vox 2x12 Alnico",
        "6. Bogner 4x12 V30",
        "7. Orange 4x12 PPC",
        "8. Engl 4x12 Pro",
        "9. Custom Slot 9"
    )

    val PARAM_RANGES = mapOf(
        0x00 to 8,
        0x01 to 7,
        0x02 to 15,
        0x03 to 15,
        0x04 to 127,
        0x05 to 127,
        0x06 to 31,
        0x07 to 127,
        0x08 to 15,
        0x09 to 8,
        0x0A to 1,
        0x0B to 1,
        0x0C to 1
    )

    fun onesComplementChecksum(payload: ByteArray): Int {
        var sum = 0
        for (b in payload) sum += (b.toInt() and 0xFF)
        return (sum.inv()) and 0xFF
    }

    /** Bit-exact port of cubebaby_sysex.py:pack_sysex(raw, tag=1) */
    fun packSysEx(raw: ByteArray, tag: Int = 1): ByteArray {
        var value = BigInteger.valueOf((tag and 0x03).toLong())
        for (i in raw.indices) {
            val b = BigInteger.valueOf((raw[i].toInt() and 0xFF).toLong())
            value = value.or(b.shiftLeft(2 + 8 * i))
        }
        val totalBits = 2 + 8 * raw.size
        val n7 = (totalBits + 6) / 7
        val mask7 = BigInteger.valueOf(0x7F)
        val out = ByteArray(3 + n7 + 1)
        out[0] = 0xF0.toByte()
        out[1] = 0x00
        out[2] = 0x32
        for (i in 0 until n7) {
            out[3 + i] = value.shiftRight(7 * i).and(mask7).toInt().toByte()
        }
        out[out.size - 1] = 0xF7.toByte()
        return out
    }

    /** Bit-exact port of cubebaby_sysex.py:unpack_sysex(frame) */
    fun unpackSysEx(frame: ByteArray): Pair<Int, ByteArray>? {
        if (frame.size < 5) return null
        if ((frame[0].toInt() and 0xFF) != 0xF0 ||
            (frame[1].toInt() and 0xFF) != 0x00 ||
            (frame[2].toInt() and 0xFF) != 0x32 ||
            (frame.last().toInt() and 0xFF) != 0xF7
        ) return null

        val b7Len = frame.size - 4
        var value = BigInteger.ZERO
        for (i in 0 until b7Len) {
            val x = BigInteger.valueOf((frame[3 + i].toInt() and 0x7F).toLong())
            value = value.or(x.shiftLeft(7 * i))
        }
        val tag = value.and(BigInteger.valueOf(3)).toInt()
        value = value.shiftRight(2)
        val nbytes = (b7Len * 7 - 2) / 8
        val mask8 = BigInteger.valueOf(0xFF)
        val raw = ByteArray(nbytes)
        for (i in 0 until nbytes) {
            raw[i] = value.shiftRight(8 * i).and(mask8).toInt().toByte()
        }
        return Pair(tag, raw)
    }

    /** 20-byte frame to read all 3 slots (48 bytes) from Cube Baby Flash */
    fun buildReadAllPresetsRequest(): ByteArray {
        val body = byteArrayOf(0x05, 0x00, 0x00, 0x00, 0x00, 0x30, 0x00, 0x00)
        val header = byteArrayOf(0x23, body.size.toByte(), 0x00, 0x00)
        val raw = header + body + byteArrayOf(onesComplementChecksum(body).toByte())
        return packSysEx(raw, tag = 1)
    }

    /** 74-byte frame to save all 3 slots (48 bytes) into Cube Baby Flash */
    fun buildWriteAllPresetsFrame(block48: ByteArray): ByteArray {
        require(block48.size == 48) { "Block must be 48 bytes" }
        val body = byteArrayOf(0x05, 0x00, 0x00, 0x00, 0x00, 0x30, 0x00, 0x00) + block48
        val header = byteArrayOf(0x22, body.size.toByte(), 0x00, 0x00)
        val raw = header + body + byteArrayOf(onesComplementChecksum(body).toByte())
        return packSysEx(raw, tag = 1)
    }

    /** 21-byte frame for live RAM parameter change */
    fun buildLiveParamFrame(slotIndex: Int, paramId: Int, rawValue: Int): ByteArray {
        val slot = slotIndex.coerceIn(0, 2)
        val pid = paramId.coerceIn(0, 15)
        val maxVal = PARAM_RANGES[pid] ?: 127
        val valClamped = rawValue.coerceIn(0, maxVal)
        val addrLo = ((slot * 16) + pid) and 0xFF
        val body = byteArrayOf(
            0x05, addrLo.toByte(), 0x00, 0x00,
            0x80.toByte(), 0x01, 0x00, 0x00,
            valClamped.toByte()
        )
        val header = byteArrayOf(0x22, body.size.toByte(), 0x00, 0x00)
        val raw = header + body + byteArrayOf(onesComplementChecksum(body).toByte())
        return packSysEx(raw, tag = 1)
    }

    private fun scalePctToHw(pct: Int, maxHw: Int): Int =
        ((pct.coerceIn(0, 100) / 100.0) * maxHw).roundToInt().coerceIn(0, maxHw)

    private fun scaleHwToPct(hwVal: Int, maxHw: Int): Int =
        if (maxHw <= 0) 0 else ((hwVal.coerceIn(0, maxHw) / maxHw.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)

    fun encodeSlot16(p: CubeBabyPatch): ByteArray {
        val b = ByteArray(16)
        val modHw = if (p.mod in 44..56) 8 else scalePctToHw(p.mod, 15)
        b[0x00] = (p.typeSlot - 1).coerceIn(0, 8).toByte()
        b[0x01] = scalePctToHw(p.tone, 7).toByte()
        b[0x02] = scalePctToHw(p.gain, 15).toByte()
        b[0x03] = scalePctToHw(p.reverb, 15).toByte()
        b[0x04] = scalePctToHw(p.delayMix, 127).toByte()
        b[0x05] = scalePctToHw(p.volume, 127).toByte()
        b[0x06] = scalePctToHw(p.delayFb, 31).toByte()
        b[0x07] = scalePctToHw(p.delayTime, 127).toByte()
        b[0x08] = modHw.toByte()
        b[0x09] = (p.irCabSlot - 1).coerceIn(0, 8).toByte()
        b[0x0A] = if (p.swCPreamp) 1 else 0
        b[0x0B] = if (p.swBModDelay) 1 else 0
        b[0x0C] = if (p.swAReverbIr) 1 else 0
        return b
    }

    fun decodeSlot16(b: ByteArray, offset: Int): CubeBabyPatch {
        fun u(idx: Int) = b[offset + idx].toInt() and 0xFF
        val modHw = u(0x08)
        val modPct = if (modHw == 7 || modHw == 8) 50 else scaleHwToPct(modHw, 15)
        return CubeBabyPatch(
            typeSlot = (u(0x00) + 1).coerceIn(1, 9),
            tone = scaleHwToPct(u(0x01), 7),
            gain = scaleHwToPct(u(0x02), 15),
            reverb = scaleHwToPct(u(0x03), 15),
            delayMix = scaleHwToPct(u(0x04), 127),
            volume = scaleHwToPct(u(0x05), 127),
            delayFb = scaleHwToPct(u(0x06), 31),
            delayTime = scaleHwToPct(u(0x07), 127),
            mod = modPct,
            irCabSlot = (u(0x09) + 1).coerceIn(1, 9),
            swCPreamp = u(0x0A) != 0,
            swBModDelay = u(0x0B) != 0,
            swAReverbIr = u(0x0C) != 0
        )
    }

    fun parsePresetsResponse(frame: ByteArray): List<CubeBabyPatch>? {
        val unpacked = unpackSysEx(frame) ?: return null
        val raw = unpacked.second
        if (raw.size != 61) return null
        val cmd = raw[0].toInt() and 0xFF
        if (cmd != 0x22 && cmd != 0x23) return null
        val body = raw.sliceArray(4 until raw.size - 1)
        val expectedChk = onesComplementChecksum(body)
        if ((raw.last().toInt() and 0xFF) != expectedChk) return null
        val block48 = raw.sliceArray(12 until 60)
        return listOf(decodeSlot16(block48, 0), decodeSlot16(block48, 16), decodeSlot16(block48, 32))
    }

    /** Wrap a raw MIDI SysEx frame (F0..F7) into USB-MIDI 4-byte Event Packets (CIN 4/5/6/7) */
    fun wrapUsbMidiPackets(sysex: ByteArray): ByteArray {
        val out = ArrayList<Byte>(((sysex.size + 2) / 3) * 4)
        var i = 0
        while (i < sysex.size) {
            val rem = sysex.size - i
            when {
                rem > 3 -> {
                    out.add(0x04) // SysEx starts or continues (3 bytes)
                    out.add(sysex[i])
                    out.add(sysex[i + 1])
                    out.add(sysex[i + 2])
                    i += 3
                }
                rem == 3 -> {
                    out.add(0x07) // SysEx ends with 3 bytes
                    out.add(sysex[i])
                    out.add(sysex[i + 1])
                    out.add(sysex[i + 2])
                    i += 3
                }
                rem == 2 -> {
                    out.add(0x06) // SysEx ends with 2 bytes
                    out.add(sysex[i])
                    out.add(sysex[i + 1])
                    out.add(0x00)
                    i += 2
                }
                else -> {
                    out.add(0x05) // SysEx ends with 1 byte
                    out.add(sysex[i])
                    out.add(0x00)
                    out.add(0x00)
                    i += 1
                }
            }
        }
        return out.toByteArray()
    }

    /** Extract raw MIDI bytes from USB-MIDI 4-byte Event Packets */
    fun unwrapUsbMidiPackets(usbData: ByteArray, length: Int): ByteArray {
        val out = ArrayList<Byte>(length)
        var i = 0
        while (i + 3 < length) {
            val cin = usbData[i].toInt() and 0x0F
            when (cin) {
                0x04, 0x07 -> {
                    out.add(usbData[i + 1])
                    out.add(usbData[i + 2])
                    out.add(usbData[i + 3])
                }
                0x06 -> {
                    out.add(usbData[i + 1])
                    out.add(usbData[i + 2])
                }
                0x05 -> {
                    out.add(usbData[i + 1])
                }
            }
            i += 4
        }
        return out.toByteArray()
    }

    fun toHex(bytes: ByteArray, maxLen: Int = 24): String {
        val lim = minOf(bytes.size, maxLen)
        val sb = StringBuilder()
        for (i in 0 until lim) {
            sb.append(String.format("%02X ", bytes[i].toInt() and 0xFF))
        }
        if (bytes.size > maxLen) sb.append("...")
        return sb.toString().trim()
    }
}
