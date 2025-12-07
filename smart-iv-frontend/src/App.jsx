import React, { useEffect, useState, useRef } from "react";
import WSClient from "./ws";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:8080/ws";
const DEVICE_ID = "ivdrip-01";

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
    drops:0, volume_ml:0, dpm:0, pump_on:false, pump_speed_pwm:65, wifi_connected:false, ble_connected:false, safety_alarm:false, time:"--:--:--"
  });
  const [wsState, setWsState] = useState("disconnected");
  const wsRef = useRef(null);

  useEffect(()=> {
    const ws = new WSClient(WS_URL);
    wsRef.current = ws;
    ws.onTelemetry = (msg) => {
      setTelemetry(prev => ({...prev, ...msg}));
    };
    ws.onOpen = () => { setWsState("connected"); ws.subscribe(DEVICE_ID); };
    ws.onClose = () => { setWsState("disconnected"); };
    ws.connect();
    return ()=>{ /* no cleanup required */ };
  }, []);

  function sendCommand(cmd, value) {
    const payload = { type: "command", deviceId: DEVICE_ID, command: cmd };
    if (value !== undefined) payload.value = value;
    wsRef.current?.send(payload);
  }

  const pct = Math.round((telemetry.pump_speed_pwm/255)*100);

  return (
    <div className="min-h-screen p-6">
      <div className="max-w-4xl mx-auto">
        <header className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Smart IV Drip</h1>
          <div className="flex items-center gap-4 text-sm">
            <div className="text-gray-400">WS: <span className={wsState==="connected"?"text-green-400":"text-yellow-400"}>{wsState}</span></div>
            <IconWifi connected={telemetry.wifi_connected} />
            <IconBle connected={telemetry.ble_connected} />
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
              <div style={{width: `${Math.min(100, (telemetry.dpm/60)*100)}%`}} className="h-3 bg-emerald-400 rounded"></div>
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
              <button onClick={()=>sendCommand("start")} className="bg-emerald-400 text-black px-4 py-2 rounded font-bold">START</button>
              <button onClick={()=>sendCommand("stop")} className="bg-red-500 text-white px-4 py-2 rounded font-bold">STOP</button>
            </div>

            <div className="flex flex-col gap-2 w-full md:w-1/2">
              <label className="text-sm text-gray-300">Speed</label>
              <input type="range" min="40" max="255" value={telemetry.pump_speed_pwm} onChange={(e)=>sendCommand("speed", parseInt(e.target.value))} />
              <div className="text-xs text-gray-400">Use slider to adjust pump speed</div>
            </div>
          </div>
        </section>

        <footer className="text-xs text-gray-500 mt-6">Last update: {telemetry.time}</footer>
      </div>
    </div>
  );
}
