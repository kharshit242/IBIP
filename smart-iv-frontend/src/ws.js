// simple wrapper to manage WS connection and event callbacks
export default class WSClient {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.onTelemetry = null;
    this.onOpen = null;
    this.onClose = null;
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.ws = new WebSocket(this.url);
    this.ws.addEventListener("open", () => { if (this.onOpen) this.onOpen(); });
    this.ws.addEventListener("close", () => { if (this.onClose) this.onClose(); setTimeout(()=>this.connect(), 1000); });
    this.ws.addEventListener("message", (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === "telemetry" && this.onTelemetry) this.onTelemetry(msg);
      } catch (e) { console.warn("WS parse error", e); }
    });
  }

  send(obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  subscribe(deviceId) {
    this.send({ type: "subscribe", deviceId });
  }

  register(deviceId) { // not normally used by UI
    this.send({ type: "register", deviceId });
  }
}
