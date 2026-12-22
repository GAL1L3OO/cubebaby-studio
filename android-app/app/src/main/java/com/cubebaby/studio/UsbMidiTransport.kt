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
    private val connectLock = Any()
    @Volatile private var connectSessionId = 0
    @Volatile private var lastConnectMs = 0L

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
                val session = connectSessionId
                if (granted && dev != null) {
                    onLog("Permissão USB concedida para ${dev.deviceName}")
                    openDirectUsb(dev, session)
                } else {
                    onLog("Permissão USB negada. Tentando Android MidiManager...")
                    tryAndroidMidiFallback(session)
                }
            } else if (intent?.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) {
                onLog("Cabo USB OTG conectado! Tentando abrir...")
                connect(force = false)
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

    fun isTransportReady(): Boolean {
        return (usbConnection != null && epOut != null) || midiInPort != null
    }

    fun connect(force: Boolean = true) = synchronized(connectLock) {
        val now = System.currentTimeMillis()
        // Avoid duplicate connect() storms triggered simultaneously by onNewIntent + USB_DEVICE_ATTACHED
        if (!force && isTransportReady()) {
            onLog("USB-MIDI já está conectado e ativo.")
            return
        }
        if (!force && (now - lastConnectMs) < 1200L) {
            return
        }
        lastConnectMs = now
        disconnect()
        val session = ++connectSessionId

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
                openDirectUsb(target, session)
            } else {
                onLog("Solicitando permissão USB OTG...")
                val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                val permIntent = Intent(ACTION_USB_PERMISSION).setPackage(context.packageName)
                val pi = PendingIntent.getBroadcast(context, 0, permIntent, flags)
                usbManager.requestPermission(target, pi)
            }
        } else {
            onLog("Nenhum dispositivo USB-MIDI bruto encontrado. Tentando MidiManager...")
            tryAndroidMidiFallback(session)
        }
    }

    private fun extractBulkEndpoints(iface: UsbInterface): Pair<UsbEndpoint?, UsbEndpoint?> {
        var outEp: UsbEndpoint? = null
        var inEp: UsbEndpoint? = null
        for (e in 0 until iface.endpointCount) {
            val ep = iface.getEndpoint(e)
            if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                if (ep.direction == UsbConstants.USB_DIR_OUT && outEp == null) outEp = ep
                if (ep.direction == UsbConstants.USB_DIR_IN && inEp == null) inEp = ep
            }
        }
        return Pair(outEp, inEp)
    }

    private fun findMidiInterface(dev: UsbDevice): UsbInterface? {
        // 1. Prefer standard USB Audio/MIDIStreaming interface (class=1, subclass=3) that actually has Bulk OUT & IN endpoints
        for (i in 0 until dev.interfaceCount) {
            val iface = dev.getInterface(i)
            if (iface.interfaceClass == UsbConstants.USB_CLASS_AUDIO && iface.interfaceSubclass == 3) {
                val (outEp, inEp) = extractBulkEndpoints(iface)
                if (outEp != null && inEp != null) return iface
            }
        }
        // 2. Fallback: any interface with both Bulk OUT & Bulk IN endpoints
        for (i in 0 until dev.interfaceCount) {
            val iface = dev.getInterface(i)
            val (outEp, inEp) = extractBulkEndpoints(iface)
            if (outEp != null && inEp != null) return iface
        }
        return null
    }

    private fun openDirectUsb(dev: UsbDevice, session: Int) {
        if (session != connectSessionId) return
        val iface = findMidiInterface(dev)
        if (iface == null) {
            onLog("Interface USB-MIDI com Bulk IN/OUT não encontrada. Tentando MidiManager...")
            tryAndroidMidiFallback(session)
            return
        }
        val (outEp, inEp) = extractBulkEndpoints(iface)
        val conn = usbManager.openDevice(dev)
        if (conn == null) {
            onLog("Falha em usbManager.openDevice(). Tentando MidiManager...")
            tryAndroidMidiFallback(session)
            return
        }
        if (outEp == null || inEp == null) {
            conn.close()
            onLog("Endpoints Bulk ausentes (OUT=${outEp != null}, IN=${inEp != null}). Tentando MidiManager...")
            tryAndroidMidiFallback(session)
            return
        }
        if (!conn.claimInterface(iface, true)) {
            conn.close()
            onLog("Interface USB #${iface.id} ocupada pelo sistema (claimInterface=false). Tentando MidiManager...")
            tryAndroidMidiFallback(session)
            return
        }

        usbConnection = conn
        usbInterface = iface
        epOut = outEp
        epIn = inEp
        onLog("Conectado via USB-MIDI Direto! iface=#${iface.id} EP OUT=0x${Integer.toHexString(outEp.address)} IN=0x${Integer.toHexString(inEp.address)}")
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

    private fun tryAndroidMidiFallback(session: Int) {
        if (session != connectSessionId) return
        val mgr = midiManager
        if (mgr == null) {
            onStatus(false, "USB OTG não encontrado")
            return
        }
        @Suppress("DEPRECATION")
        val infos = mgr.devices
        val target = infos.firstOrNull {
            val name = it.properties.getString(MidiDeviceInfo.PROPERTY_NAME)?.lowercase() ?: ""
            name.contains("cube") || name.contains("sinco") || name.contains("smartlink") || name.contains("usb")
        } ?: infos.firstOrNull()

        if (target == null) {
            onStatus(false, "Plugue a Cube Baby via cabo OTG")
            onLog("MidiManager também não encontrou portas MIDI.")
            return
        }
        val inCount = target.inputPortCount
        val outCount = target.outputPortCount
        val devName = target.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "MIDI USB"
        onLog("Abrindo MidiManager: $devName (inPorts=$inCount, outPorts=$outCount)")

        mgr.openDevice(target, { dev ->
            synchronized(connectLock) {
                if (session != connectSessionId) {
                    try { dev?.close() } catch (_: Exception) {}
                    return@openDevice
                }
                if (dev == null) {
                    onLog("Erro: MidiManager retornou dispositivo nulo.")
                    onStatus(false, "Erro ao abrir MidiDevice")
                    return@openDevice
                }
                var openedIn: MidiInputPort? = null
                for (p in 0 until maxOf(1, inCount)) {
                    openedIn = dev.openInputPort(p)
                    if (openedIn != null) {
                        onLog("MidiInputPort #$p aberta para envio SysEx.")
                        break
                    }
                }
                var openedOut: MidiOutputPort? = null
                for (p in 0 until maxOf(1, outCount)) {
                    openedOut = dev.openOutputPort(p)
                    if (openedOut != null) {
                        onLog("MidiOutputPort #$p aberta para leitura SysEx.")
                        break
                    }
                }

                if (openedIn == null) {
                    onLog("Falha: nenhuma MidiInputPort pôde ser aberta (porta ocupada ou indisponível).")
                    try { openedOut?.close() } catch (_: Exception) {}
                    try { dev.close() } catch (_: Exception) {}
                    onStatus(false, "Porta MIDI ocupada — reconecte o cabo")
                    return@openDevice
                }

                midiDevice = dev
                midiInPort = openedIn
                midiOutPort = openedOut
                midiOutPort?.connect(object : MidiReceiver() {
                    override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
                        feedMidiBytes(msg.sliceArray(offset until offset + count))
                    }
                })
                onLog("Conectado via Android MidiManager: $devName")
                onStatus(true, "Cube Baby MIDI ($devName)")
            }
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
