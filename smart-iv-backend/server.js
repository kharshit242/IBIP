// backend/server.js
const WebSocket = require('ws');

const PORT = 8080;
const PATH = '/ws';

const wss = new WebSocket.Server({ port: PORT, path: PATH }, () => {
  console.log(`WS broker listening on ws://0.0.0.0:${PORT}${PATH}`);
});

const devices = new Map();       // deviceId -> ws
const subscribers = new Map();   // deviceId -> Set(ws)

// helper to forward telemetry to subscribers
function forwardTelemetry(deviceId, json) {
  const subs = subscribers.get(deviceId);
  if (!subs) return;
  const str = JSON.stringify(json);
  for (const s of subs) {
    if (s.readyState === WebSocket.OPEN) s.send(str);
  }
}

wss.on('connection', (ws, req) => {
  console.log('New connection from', req.socket.remoteAddress);

  ws.on('message', (raw) => {
    let data;
    try { data = JSON.parse(raw.toString()); }
    catch (err) { console.warn('Invalid JSON from client:', raw.toString()); return; }

    // Device registration
    if (data.type === 'register' && data.deviceId) {
      ws._deviceId = data.deviceId;
      devices.set(data.deviceId, ws);
      console.log(`Device registered: ${data.deviceId}`);
      return;
    }

    // UI subscription
    if (data.type === 'subscribe' && data.deviceId) {
      const set = subscribers.get(data.deviceId) || new Set();
      set.add(ws);
      subscribers.set(data.deviceId, set);
      ws._subscribed = data.deviceId;
      console.log(`UI subscribed to device: ${data.deviceId}`);
      return;
    }

    // Telemetry from device -> forward to UIs
    if (data.type === 'telemetry' && data.deviceId) {
      forwardTelemetry(data.deviceId, data);
      return;
    }

    // Command from UI -> forward to device (with ack back to UI)
    if (data.type === 'command' && data.deviceId) {
      const dev = devices.get(data.deviceId);
      if (dev && dev.readyState === WebSocket.OPEN) {
        dev.send(JSON.stringify(data));
        console.log(`Forwarded command to ${data.deviceId}: ${data.command}`);
        // ack back to sender (success)
        try {
          ws.send(JSON.stringify({
            type: 'ack',
            ok: true,
            deviceId: data.deviceId,
            command: data.command
          }));
        } catch (err) {
          console.warn('Failed to send ack to UI:', err && err.message);
        }
      } else {
        console.warn(`Device not connected: ${data.deviceId}`);
        // tell UI device offline
        try {
          ws.send(JSON.stringify({
            type: 'ack',
            ok: false,
            error: 'DEVICE_OFFLINE',
            deviceId: data.deviceId
          }));
        } catch (err) {
          console.warn('Failed to send offline ack to UI:', err && err.message);
        }
      }
      return;
    }

    // unknown message
    console.log('Unhandled message:', data);
  });

  ws.on('close', () => {
    if (ws._deviceId) {
      devices.delete(ws._deviceId);
      console.log(`Device disconnected: ${ws._deviceId}`);
    }
    if (ws._subscribed) {
      const set = subscribers.get(ws._subscribed);
      if (set) {
        set.delete(ws);
        if (set.size === 0) subscribers.delete(ws._subscribed);
      }
      console.log(`Subscriber disconnected for ${ws._subscribed}`);
    }
  });

  ws.on('error', (err) => {
    console.warn('WS error:', err && err.message);
  });
});
