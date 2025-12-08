import React, { useEffect, useState, useRef } from "react";
import WSClient from "./ws";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:8080/ws";
const DEVICE_ID = "ivdrip-01";

// ---------- BLE UUID constants ----------
const BLE_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_CMD_CHAR_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_PROV_CHAR_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_TELEM_CHAR_UUID = '6e400004-b5a3-f393-e0a9-e50e24dcca9e';

function IconWifi({connected}) {
  return (
    <div title={connected ? "Wi-Fi connected" : "Wi-Fi disconnected"}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
        <path d="M2 8.5c6-4.5 16-4.5 20 0" stroke={connected ? "#34D399":"#6B7280"} strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M5 12.5c3.5-2.4 10-2.4 13.5 0" stroke={connected ? "#34D399":"#6B7280"} strokeWidth="1.5" strokeLinecap="round"/>
        <circle cx="12" cy="18" r="1.6" fill={connected ? "#34D399":"#6B7280"} />
      </svg>
    </div>
  );
}
function IconBle({connected}) {
  return (
    <div title={connected ? "Bluetooth connected" : "Bluetooth disconnected"}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <path d="M6 6l12 12M6 18l12-12" stroke={connected ? "#60A5FA":"#6B7280"} strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
    </div>
  );
}

export default function App(){
  const [telemetry, setTelemetry] = useState({
    drops:0,
    volume_ml:0,
    dpm:0,
    pump_on:false,
    pump_speed_pwm:65,
    wifi_connected:false,
    ble_connected:false,
    safety_alarm:false,
    time:"--:--:--"
  });

  const [wsState, setWsState] = useState("disconnected");
  const wsRef = useRef(null);

  // BLE-related state & refs
  const [bleConnected, setBleConnected] = useState(false);
  const bleRef = useRef({
    device: null,
    server: null,
    service: null,
    cmdChar: null,
    provChar: null,
    telemChar: null
  });

  // UI input states
  const [manualSpeed, setManualSpeed] = useState(telemetry.pump_speed_pwm || 65);
  const [volumeLimit, setVolumeLimit] = useState(0); // ml
  const [ssid, setSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');

  // Keep manualSpeed in sync when telemetry updates
  useEffect(() => {
    setManualSpeed(prev => {
      // only update if telemetry changed and user isn't actively editing — simple heuristic:
      if (telemetry?.pump_speed_pwm !== undefined && telemetry.pump_speed_pwm !== prev) {
        return telemetry.pump_speed_pwm;
      }
      return prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telemetry.pump_speed_pwm]);

  // WebSocket setup
  useEffect(()=> {
    const ws = new WSClient(WS_URL);
    wsRef.current = ws;
    ws.onTelemetry = (msg) => {
      // msg assumed to be an object with telemetry fields
      setTelemetry(prev => ({...prev, ...msg}));
    };
    ws.onOpen = () => { setWsState("connected"); try { ws.subscribe(DEVICE_ID); } catch(e){console.warn(e);} };
    ws.onClose = () => { setWsState("disconnected"); };
    ws.connect();
    return ()=> {
      try { ws.close && ws.close(); } catch(e) {}
    };
  }, []);

  // ---------------- BLE connect function ----------------
  async function connectViaBLE() {
    if (!navigator.bluetooth) {
      alert("Web Bluetooth API not available in this browser.");
      return;
    }
    try {
      // Request device supporting our service UUID
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [BLE_SERVICE_UUID] }],
        optionalServices: [BLE_SERVICE_UUID]
      });

      device.addEventListener('gattserverdisconnected', onBleDisconnected);

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(BLE_SERVICE_UUID);

      const cmdChar = await service.getCharacteristic(BLE_CMD_CHAR_UUID);
      const provChar = await service.getCharacteristic(BLE_PROV_CHAR_UUID);
      // Telemetry characteristic may be optional depending on firmware
      let telemChar = null;
      try {
        telemChar = await service.getCharacteristic(BLE_TELEM_CHAR_UUID);
      } catch (e) {
        console.info("Telemetry characteristic not available on device:", e.message || e);
      }

      // save references
      bleRef.current = { device, server, service, cmdChar, provChar, telemChar };

      // subscribe telemetry notifications if available
      if (telemChar) {
        await telemChar.startNotifications();
        telemChar.addEventListener('characteristicvaluechanged', handleTelemNotification);
      }

      setBleConnected(true);
      setTelemetry(prev => ({ ...prev, ble_connected: true }));
      alert("BLE connected to device.");
    } catch (err) {
      console.error("BLE connect error", err);
      alert("BLE connect failed: " + (err?.message || err));
    }
  }

  function onBleDisconnected() {
    setBleConnected(false);
    setTelemetry(prev => ({ ...prev, ble_connected: false }));
    // remove stored refs
    bleRef.current = {};
    console.log("BLE disconnected");
  }

  // ---------------- handle telemetry notifications ----------------
  function handleTelemNotification(event) {
    try {
      const value = event.target.value; // DataView
      // In some implementations value.buffer is an ArrayBuffer; in others DataView directly exposes buffer
      let buffer;
      if (value && value.buffer) buffer = value.buffer;
      else if (value instanceof DataView) buffer = value;
      else buffer = value;

      const decoder = new TextDecoder('utf-8');
      // If value is DataView, decode its buffer; otherwise try decode directly
      const text = decoder.decode(buffer);
      const msg = JSON.parse(text);
      if (msg && msg.type === 'telemetry') {
        setTelemetry(prev => ({ ...prev, ...msg }));
      } else {
        // If device sends plain telemetry object (without type), merge it anyway
        if (msg && typeof msg === 'object') {
          setTelemetry(prev => ({ ...prev, ...msg }));
        }
      }
    } catch (e) {
      console.warn("Error parsing telemetry notification", e);
    }
  }

  // ---------------- write command over BLE ----------------
  // Small helper to write JSON payloads (no chunking)
  async function bleWriteCommandObj(obj) {
    try {
      const char = bleRef.current?.cmdChar;
      if (!char) throw new Error("BLE command characteristic not available");
      const str = JSON.stringify(obj);
      const data = new TextEncoder().encode(str);
      // Keep commands small to avoid hitting MTU limits
      await char.writeValue(data);
      return true;
    } catch (e) {
      console.error("bleWriteCommandObj failed", e);
      return false;
    }
  }

  // ---------------- updated sendCommand(): tries WebSocket, fallback to BLE ----------------
  async function sendCommand(cmd, value){
    const payload = { type: "command", deviceId: DEVICE_ID, command: cmd };
    if (value !== undefined) payload.value = value;

    // Try WebSocket first if it's connected
    try {
      const ws = wsRef.current;
      if (ws && ws.send && wsState === "connected") {
        // many WSClient.send implementations return void; attempt send and assume success if no throw
        ws.send(payload);
        return true;
      }
    } catch (e) {
      console.warn("WS send failed, will try BLE fallback", e);
    }

    // fallback to BLE if connected
    if (bleConnected && bleRef.current?.cmdChar) {
      const ok = await bleWriteCommandObj({ command: cmd, payload: (value === undefined ? null : value) });
      if (!ok) console.warn("BLE fallback write failed for", cmd);
      return ok;
    }

    console.warn("No transport available for command:", cmd);
    return false;
  }

  // ---------------- Wi-Fi provisioning ----------------
  async function provisionWifi() {
    const creds = { ssid: ssid || "", password: wifiPass || "" };
    // try BLE provisioning first (provChar)
    if (bleConnected && bleRef.current?.provChar) {
      try {
        const data = new TextEncoder().encode(JSON.stringify(creds));
        await bleRef.current.provChar.writeValue(data);
        alert("Wi-Fi credentials sent via BLE");
        return;
      } catch (e) {
        console.error("BLE provision failed", e);
        alert("BLE WiFi provision failed: " + (e?.message || e));
      }
    }

    // fallback: send via websocket to device (device must implement handling)
    await sendCommand("wifi", creds);
  }

  // ---------------- UI handlers ----------------
  async function setSpeedFromInput() {
    const val = Math.max(0, Math.min(255, parseInt(manualSpeed || 0)));
    await sendCommand("speed", val);
  }
  async function setVolumeLimitFromInput() {
    const v = Math.max(0, parseFloat(volumeLimit || 0));
    await sendCommand("set_volume_limit", v);
  }

  // cleanup on unmount: unsubscribe BLE notifications and disconnect
  useEffect(() => {
    return () => {
      try {
        const telemChar = bleRef.current?.telemChar;
        if (telemChar) {
          try { telemChar.removeEventListener('characteristicvaluechanged', handleTelemNotification); } catch(e) {}
          try { telemChar.stopNotifications(); } catch(e) {}
        }
      } catch (e) {
        console.warn("Error cleaning up BLE notifications", e);
      }
      try {
        const device = bleRef.current?.device;
        if (device && device.gatt && device.gatt.connected) {
          device.gatt.disconnect();
        }
        bleRef.current = {};
      } catch (e) {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pct = Math.round((telemetry.pump_speed_pwm/255)*100);

  return (
    <div className="min-h-screen p-6">
      <div className="max-w-4xl mx-auto">
        <header className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Smart IV Drip</h1>
          <div className="flex items-center gap-4 text-sm">
            <div className="text-gray-400">WS: <span className={wsState==="connected"?"text-green-400":"text-yellow-400"}>{wsState}</span></div>
            <IconWifi connected={telemetry.wifi_connected} />
            <IconBle connected={telemetry.ble_connected || bleConnected} />
          </div>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
          <div className="col-span-2 bg-slate-800 p-4 rounded-lg shadow">
            <div className="text-xs text-gray-400">Drops</div>
            <div className="text-4xl font-extrabold">{telemetry.drops}</div>
            <div className="text-xs text-gray-400 mt-2">Volume</div>
            <div className="text-2xl">{telemetry.volume_ml.toFixed(1)} ml</div>
          </div>

          <div className="bg-slate-800 p-4 rounded-lg shadow">
            <div className="text-xs text-gray-400">DPM</div>
            <div className="text-3xl font-bold">{telemetry.dpm}</div>
            <div className="h-3 bg-slate-700 rounded mt-3">
              <div style={{width: `${Math.min(100, (telemetry.dpm/60)*100)}%`}} className="h-3 bg-emerald-400 rounded" />
            </div>
          </div>

          <div className="bg-slate-800 p-4 rounded-lg shadow">
            <div className="text-xs text-gray-400">Pump</div>
            <div className="text-3xl font-bold">{telemetry.pump_on ? "ON" : "OFF"}</div>
            <div className="text-xs mt-2">Speed: {pct}% ({telemetry.pump_speed_pwm})</div>
          </div>
        </section>

        {telemetry.safety_alarm && (
          <div className="bg-yellow-500 text-black px-4 py-3 rounded mb-4 font-bold">!! WARNING: Leak detected !!</div>
        )}

        <section className="bg-slate-900 p-4 rounded-lg shadow">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex gap-3">
              <button onClick={()=>sendCommand("start")}
                className="bg-emerald-400 text-black px-4 py-2 rounded font-bold">START</button>
              <button onClick={()=>sendCommand("stop")}
                className="bg-red-500 text-white px-4 py-2 rounded font-bold">STOP</button>
              <button onClick={connectViaBLE}
                className={`bg-blue-500 text-white px-3 py-2 rounded font-medium ${bleConnected ? "opacity-90" : ""}`}>
                {bleConnected ? "BLE Connected" : "Connect via Bluetooth"}
              </button>
            </div>

            <div className="flex flex-col gap-2 w-full md:w-1/2 mt-4">
              <label className="text-sm text-gray-300">Speed (enter 0–255)</label>
              <div className="flex gap-2">
                <input type="number" min="0" max="255" value={manualSpeed}
                  onChange={(e)=>setManualSpeed(parseInt(e.target.value || 0))}
                  className="p-2 rounded bg-slate-700 text-white w-28"/>
                <button onClick={setSpeedFromInput}
                  className="bg-emerald-400 text-black px-3 py-2 rounded font-bold">
                  Set Speed
                </button>
              </div>

              <label className="text-sm text-gray-300 mt-3">Volume limit (ml)</label>
              <div className="flex gap-2">
                <input type="number" min="0" step="0.1" value={volumeLimit}
                  onChange={(e)=>setVolumeLimit(parseFloat(e.target.value||0))}
                  className="p-2 rounded bg-slate-700 text-white w-40"/>
                <button onClick={setVolumeLimitFromInput}
                  className="bg-yellow-500 text-black px-3 py-2 rounded font-bold">
                  Set Limit
                </button>
              </div>

              <div className="text-xs text-gray-400 mt-2">Use the inputs to enter exact values.</div>
            </div>
          </div>

          {/* Wi-Fi provisioning UI */}
          <div className="mt-4 bg-slate-800 p-3 rounded">
            <div className="text-sm text-gray-300">Wi-Fi Provisioning</div>
            <div className="flex gap-2 mt-2">
              <input placeholder="SSID" value={ssid} onChange={(e)=>setSsid(e.target.value)}
                className="p-2 rounded bg-slate-700 text-white"/>
              <input placeholder="Password" type="password" value={wifiPass} onChange={(e)=>setWifiPass(e.target.value)}
                className="p-2 rounded bg-slate-700 text-white"/>
              <button onClick={provisionWifi} className="bg-blue-600 text-white px-3 py-2 rounded">Provision Wi-Fi</button>
            </div>
          </div>
        </section>

        <footer className="text-xs text-gray-500 mt-6">Last update: {telemetry.time}</footer>
      </div>
    </div>
  );
}
