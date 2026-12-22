package com.cubebaby.studio

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.*
import android.media.midi.*
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean

class UsbMidiTransport(
    private val context: Context,
    private val onStatus: (connected: Boolean, label: String) -> Unit,
    private val onSysExFrame: (ByteArray) -> Unit,
    private val onLog: (String) -> Unit
) {
    companion object {
        const val ACTION_USB_PERMISSION = "com.cubebaby.studio.USB_PERMISSION"
        const val CUBE_VID = 0x301A
        const val CUBE_PID = 0x5555
        const val JIELI_VID = 0x4C4A
        const val JIELI_PID = 0x4155
    }

    private val usbManager = context.getSystemService(Context.USB_SERVICE) as UsbManager
    private val midiManager = context.getSystemService(Context.MIDI_SERVICE) as? MidiManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var usbConnection: UsbDeviceConnection? = null
    private var usbInterface: UsbInterface? = null
    private var epOut: UsbEndpoint? = null
    private var epIn: UsbEndpoint? = null
    private val reading = AtomicBoolean(false)
    private var readThread: Thread? = null

    private var midiDevice: MidiDevice? = null
    private var midiInPort: MidiInputPort? = null
    private var midiOutPort: MidiOutputPort? = null

    private val rxBuf = ByteArrayOutputStream()
    private var receiverRegistered = false

    private val permReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action == ACTION_USB_PERMISSION) {
                val dev = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                }
                val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                if (granted && dev != null) {
                    onLog("Permissão USB concedida para ${dev.deviceName}")
                    openDirectUsb(dev)
                } else {
                    onLog("Permissão USB negada. Tentando Android MidiManager...")
                    tryAndroidMidiFallback()
                }
            } else if (intent?.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) {
                onLog("Cabo USB OTG conectado! Tentando abrir...")
                connect()
            } else if (intent?.action == UsbManager.ACTION_USB_DEVICE_DETACHED) {
                disconnect()
                onStatus(false, "Cube Baby desconectada")
            }
        }
    }

    fun register() {
        if (receiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(ACTION_USB_PERMISSION)
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        if (Build.VERSION.SDK_INT >= 33) {
            context.registerReceiver(permReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(permReceiver, filter)
        }
        receiverRegistered = true
    }

    fun unregister() {
        disconnect()
        if (receiverRegistered) {
            try { context.unregisterReceiver(permReceiver) } catch (_: Exception) {}
            receiverRegistered = false
        }
    }

    fun connect() {
        disconnect()
        val devices = usbManager.deviceList.values.toList()
        onLog("USB OTG detectados: ${devices.size}")
        for (d in devices) {
            onLog(" • ${d.productName ?: d.deviceName} VID=${String.format("%04X", d.vendorId)} PID=${String.format("%04X", d.productId)} ifaces=${d.interfaceCount}")
        }

        val target = devices.firstOrNull { (it.vendorId == CUBE_VID && it.productId == CUBE_PID) || (it.vendorId == JIELI_VID && it.productId == JIELI_PID) }
            ?: devices.firstOrNull { it.vendorId == CUBE_VID || it.vendorId == JIELI_VID }
            ?: devices.firstOrNull { findMidiInterface(it) != null }

        if (target != null) {
            if (usbManager.hasPermission(target)) {
                openDirectUsb(target)
            } else {
                onLog("Solicitando permissão USB OTG...")
                val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                val permIntent = Intent(ACTION_USB_PERMISSION).setPackage(context.packageName)
                val pi = PendingIntent.getBroadcast(context, 0, permIntent, flags)
                usbManager.requestPermission(target, pi)
            }
        } else {
            onLog("Nenhum dispositivo USB-MIDI bruto encontrado. Tentando MidiManager...")
            tryAndroidMidiFallback()
        }
    }

    private fun findMidiInterface(dev: UsbDevice): UsbInterface? {
        // Prefer standard USB Audio/MIDIStreaming interface (class=1, subclass=3)
        for (i in 0 until dev.interfaceCount) {
            val iface = dev.getInterface(i)
            if (iface.interfaceClass == UsbConstants.USB_CLASS_AUDIO && iface.interfaceSubclass == 3) {
                return iface
            }
        }
        // Fallback: any interface with both Bulk OUT & Bulk IN endpoints
        for (i in 0 until dev.interfaceCount) {
            val iface = dev.getInterface(i)
            var hasOut = false
            var hasIn = false
            for (e in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(e)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                    if (ep.direction == UsbConstants.USB_DIR_OUT) hasOut = true
                    if (ep.direction == UsbConstants.USB_DIR_IN) hasIn = true
                }
            }
            if (hasOut && hasIn) return iface
        }
        return null
    }

    private fun openDirectUsb(dev: UsbDevice) {
        val iface = findMidiInterface(dev)
        if (iface == null) {
            onLog("Interface MIDI não encontrada no dispositivo USB. Tentando MidiManager...")
            tryAndroidMidiFallback()
            return
        }
        var outEp: UsbEndpoint? = null
        var inEp: UsbEndpoint? = null
        for (i in 0 until iface.endpointCount) {
            val ep = iface.getEndpoint(i)
            if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                if (ep.direction == UsbConstants.USB_DIR_OUT) outEp = ep
                if (ep.direction == UsbConstants.USB_DIR_IN) inEp = ep
            }
        }
        val conn = usbManager.openDevice(dev)
        if (conn == null || outEp == null || inEp == null || !conn.claimInterface(iface, true)) {
            conn?.close()
            onLog("Falha ao abrir interface USB direta. Tentando MidiManager...")
            tryAndroidMidiFallback()
            return
        }

        usbConnection = conn
        usbInterface = iface
        epOut = outEp
        epIn = inEp
        onLog("Conectado via USB-MIDI Direto! EP OUT=0x${Integer.toHexString(outEp.address)} IN=0x${Integer.toHexString(inEp.address)}")
        onStatus(true, "Cube Baby USB Direto (${dev.productName ?: "301A:5555"})")

        reading.set(true)
        readThread = Thread {
            val buf = ByteArray(maxOf(64, inEp.maxPacketSize))
            while (reading.get()) {
                val n = conn.bulkTransfer(inEp, buf, buf.size, 250)
                if (n > 0) {
                    val rawMidi = CubeBabySysEx.unwrapUsbMidiPackets(buf, n)
                    if (rawMidi.isNotEmpty()) feedMidiBytes(rawMidi)
                }
            }
        }.apply {
            isDaemon = true
            start()
        }
    }

    private fun tryAndroidMidiFallback() {
        val mgr = midiManager
        if (mgr == null) {
            onStatus(false, "USB OTG não encontrado")
            return
        }
        @Suppress("DEPRECATION")
        val infos = mgr.devices
        val target = infos.firstOrNull {
            val name = it.properties.getString(MidiDeviceInfo.PROPERTY_NAME)?.lowercase() ?: ""
            name.contains("cube") || name.contains("sinco") || name.contains("usb")
        } ?: infos.firstOrNull()

        if (target == null) {
            onStatus(false, "Plugue a Cube Baby via cabo OTG")
            onLog("MidiManager também não encontrou portas MIDI.")
            return
        }
        mgr.openDevice(target, { dev ->
            if (dev == null) {
                onStatus(false, "Erro ao abrir MidiDevice")
                return@openDevice
            }
            midiDevice = dev
            midiInPort = dev.openInputPort(0)
            midiOutPort = dev.openOutputPort(0)
            midiOutPort?.connect(object : MidiReceiver() {
                override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
                    feedMidiBytes(msg.sliceArray(offset until offset + count))
                }
            })
            val name = target.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "MIDI USB"
            onLog("Conectado via Android MidiManager: $name")
            onStatus(true, "Cube Baby MIDI ($name)")
        }, mainHandler)
    }

    private fun feedMidiBytes(bytes: ByteArray) {
        synchronized(rxBuf) {
            for (b in bytes) {
                val v = b.toInt() and 0xFF
                if (v == 0xF0) rxBuf.reset()
                if (rxBuf.size() > 0 || v == 0xF0) {
                    rxBuf.write(v)
                    if (v == 0xF7) {
                        val frame = rxBuf.toByteArray()
                        rxBuf.reset()
                        onLog("RX (${frame.size}B): ${CubeBabySysEx.toHex(frame)}")
                        mainHandler.post { onSysExFrame(frame) }
                    }
                }
            }
        }
    }

    private val txLock = Any()

    fun sendSysEx(frame: ByteArray): Boolean = synchronized(txLock) {
        onLog("TX (${frame.size}B): ${CubeBabySysEx.toHex(frame)}")
        val conn = usbConnection
        val out = epOut
        if (conn != null && out != null) {
            val usbPackets = CubeBabySysEx.wrapUsbMidiPackets(frame)
            val sent = conn.bulkTransfer(out, usbPackets, usbPackets.size, 600)
            if (sent < 0) onLog("Erro bulkTransfer OUT: $sent")
            return sent >= 0
        }
        val mIn = midiInPort
        if (mIn != null) {
            return try {
                mIn.send(frame, 0, frame.size)
                true
            } catch (e: Exception) {
                onLog("Erro MidiInputPort.send: ${e.message}")
                false
            }
        }
        onLog("Não conectado: frame não enviado.")
        return false
    }

    fun disconnect() {
        reading.set(false)
        try { readThread?.join(300) } catch (_: Exception) {}
        readThread = null
        try { usbInterface?.let { usbConnection?.releaseInterface(it) } } catch (_: Exception) {}
        try { usbConnection?.close() } catch (_: Exception) {}
        usbConnection = null
        usbInterface = null
        epOut = null
        epIn = null

        try { midiInPort?.close() } catch (_: Exception) {}
        try { midiOutPort?.close() } catch (_: Exception) {}
        try { midiDevice?.close() } catch (_: Exception) {}
        midiInPort = null
        midiOutPort = null
        midiDevice = null
    }
}
