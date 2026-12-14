package com.cubebaby.studio

import android.content.Context
import android.media.midi.*
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.*
import androidx.appcompat.app.AppCompatActivity
import java.io.ByteArrayOutputStream

class MainActivity : AppCompatActivity() {
    private lateinit var midiManager: MidiManager
    private var midiDevice: MidiDevice? = null
    private var inputPort: MidiInputPort? = null
    private var outputPort: MidiOutputPort? = null

    private var currentSlot = 0
    private val slots = mutableListOf(CubeBabyPatch(), CubeBabyPatch(), CubeBabyPatch())
    private val rxBuf = ByteArrayOutputStream()

    private lateinit var txtStatus: TextView
    private lateinit var seekGain: SeekBar
    private lateinit var seekTone: SeekBar
    private lateinit var seekReverb: SeekBar
    private lateinit var seekVol: SeekBar

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        txtStatus = findViewById(R.id.txtStatus)
        seekGain = findViewById(R.id.seekGain)
        seekTone = findViewById(R.id.seekTone)
        seekReverb = findViewById(R.id.seekReverb)
        seekVol = findViewById(R.id.seekVol)

        midiManager = getSystemService(Context.MIDI_SERVICE) as MidiManager
        findViewById<Button>(R.id.btnConnect).setOnClickListener { connectCubeBaby() }
        findViewById<Button>(R.id.btnRead).setOnClickListener { sendFrame(CubeBabySysEx.buildReadAllPresetsRequest()) }
        findViewById<Button>(R.id.btnWrite).setOnClickListener { writeCurrentSlotToFlash() }
        findViewById<Button>(R.id.btnSlotA).setOnClickListener { selectSlot(0) }
        findViewById<Button>(R.id.btnSlotB).setOnClickListener { selectSlot(1) }
        findViewById<Button>(R.id.btnSlotC).setOnClickListener { selectSlot(2) }

        bindSeek(seekGain, 0x02, 15) { slots[currentSlot].gain = it }
        bindSeek(seekTone, 0x01, 7) { slots[currentSlot].tone = it }
        bindSeek(seekReverb, 0x03, 15) { slots[currentSlot].reverb = it }
        bindSeek(seekVol, 0x05, 127) { slots[currentSlot].volume = it }

        connectCubeBaby()
    }

    private fun bindSeek(bar: SeekBar, paramId: Int, maxHardware: Int, onUpdate: (Int) -> Unit) {
        bar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser) return
                onUpdate(progress)
                val hwVal = ((progress / 100.0) * maxHardware).toInt().coerceIn(0, maxHardware)
                sendFrame(CubeBabySysEx.buildLiveParamFrame(currentSlot, paramId, hwVal))
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
    }

    private fun selectSlot(idx: Int) {
        currentSlot = idx
        val p = slots[idx]
        seekGain.progress = p.gain
        seekTone.progress = p.tone
        seekReverb.progress = p.reverb
        seekVol.progress = p.volume
        txtStatus.text = "Slot ativo: ${'A' + idx} (TYPE ${p.typeSlot} • IR ${p.irCabSlot})"
    }

    private fun connectCubeBaby() {
        val infos = midiManager.devices
        val target = infos.firstOrNull {
            val name = it.properties.getString(MidiDeviceInfo.PROPERTY_NAME)?.lowercase() ?: ""
            name.contains("cube") || name.contains("sinco") || name.contains("usb")
        } ?: infos.firstOrNull()

        if (target == null) {
            txtStatus.text = "Conecte a Cube Baby via cabo USB-OTG e toque em Conectar."
            return
        }

        midiManager.openDevice(target, { dev ->
            midiDevice = dev
            inputPort = dev.openInputPort(0)
            outputPort = dev.openOutputPort(0)
            outputPort?.connect(object : MidiReceiver() {
                override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
                    handleMidiBytes(msg.sliceArray(offset until offset + count))
                }
            })
            runOnUiThread {
                txtStatus.text = "Conectado via OTG! Lendo presets A/B/C..."
                sendFrame(CubeBabySysEx.buildReadAllPresetsRequest())
            }
        }, Handler(Looper.getMainLooper()))
    }

    private fun handleMidiBytes(bytes: ByteArray) {
        for (b in bytes) {
            val v = b.toInt() and 0xFF
            if (v == 0xF0) rxBuf.reset()
            rxBuf.write(v)
            if (v == 0xF7) {
                val frame = rxBuf.toByteArray()
                rxBuf.reset()
                val parsed = CubeBabySysEx.parsePresetsResponse(frame)
                if (parsed != null && parsed.size == 3) {
                    runOnUiThread {
                        slots.clear()
                        slots.addAll(parsed)
                        selectSlot(currentSlot)
                        Toast.makeText(this, "Presets A/B/C carregados da Cube Baby!", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    private fun sendFrame(frame: ByteArray) {
        inputPort?.send(frame, 0, frame.size)
    }

    private fun writeCurrentSlotToFlash() {
        val block48 = ByteArray(48)
        for (i in 0..2) {
            val s16 = CubeBabySysEx.encodeSlot16(slots[i])
            System.arraycopy(s16, 0, block48, i * 16, 16)
        }
        sendFrame(CubeBabySysEx.buildWriteAllPresetsFrame(block48))
        Toast.makeText(this, "Banco A/B/C gravado na Flash!", Toast.LENGTH_SHORT).show()
    }
}
