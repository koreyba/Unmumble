// The provider's JavaScript runs only inside an opaque-origin document.
// A sandboxed srcdoc without allow-same-origin would also disable cookies
// inside the nested YouGlish player, which prevents it from starting.
(() => {
  function runPlayer(parentOrigin) {
    const { port1: port, port2 } = new MessageChannel();
    parent.postMessage("unmumble:youglish:connect", parentOrigin, [port2]);
    const fail = () => port.postMessage({ type: "error" });
    let player;
    function sendEvent(name, keys, value) {
      const fields = {};
      for (const key of keys) {
        if (typeof value?.[key] === "string" || typeof value?.[key] === "number") fields[key] = value[key];
      }
      port.postMessage({ type: "event", name, fields });
    }
    function handleCommand({ data }) {
      try {
        if (data.type === "create") {
          const events = {};
          for (const name of data.events) events[name] = sendEvent.bind(null, name, data.fields);
          player = new window.YG.Widget("yg-widget-0", { ...data.options, events });
        } else if (data.type === "command") {
          player?.[data.method]?.(...data.args);
        }
      } catch { fail(); }
    }
    // Load external code only after the parent has accepted this channel.
    port.onmessage = ({ data }) => {
      if (data !== "start") return;
      port.onmessage = handleCommand;
      // Older Android WebViews expose the legacy native bridge in every
      // frame. On those devices never start a remote script or subframe.
      if (window.androidBridge) return port.postMessage({ type: "error", reason: "legacy" });
      if (window.origin !== "null") return fail();
      window.onYouglishAPIReady = () => port.postMessage({ type: "ready" });
      const script = document.createElement("script");
      script.src = "https://youglish.com/public/emb/widget.js";
      script.onerror = fail;
      document.head.append(script);
    };
  }

  window.loadYouglishPlayer = (ready, failed) => {
    const parentOrigin = location.origin;
    if (!parentOrigin || parentOrigin === "null") return failed();
    const frame = document.createElement("iframe");
    frame.title = "YouGlish";
    frame.allow = "autoplay; fullscreen";
    frame.sandbox = "allow-scripts allow-same-origin allow-presentation";
    frame.style.aspectRatio = "16 / 9";
    // A data: URL has its own unique opaque origin, even with allow-same-origin.
    // Embed only our own origin, never the URL's user text or parameters.
    const target = JSON.stringify(parentOrigin).replaceAll("<", "\\u003c");
    frame.src = "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
      <style>body,iframe{margin:0;width:100%;border:0;display:block;overflow:hidden}</style>
      <body><div id="yg-widget-0"></div><script>(${runPlayer.toString()})(${target})</script></body>`);
    const fields = ["video", "caption", "current_time", "id", "state", "totalResult", "trackNumber", "speed", "code"];
    const commands = ["fetch", "play", "pause", "previous", "next", "replay", "move", "setSpeed"];
    let port, callbacks;
    function Widget(id, { events, ...options }) {
      callbacks = events;
      port.postMessage({ type: "create", events: Object.keys(events), options, fields });
      for (const method of commands) {
        this[method] = (...args) => port.postMessage({ type: "command", method, args });
      }
    }
    function dispose() {
      window.removeEventListener("message", connect);
      frame.onerror = null;
      port?.close();
      frame.remove();
    }
    function fail(reason) {
      dispose();
      failed(reason);
    }
    frame.onerror = fail;
    function handleEvent({ data }) {
      if (!frame.isConnected) return;
      if (data?.type === "error") return fail(data.reason);
      if (data?.type === "ready" && !callbacks) {
        return ready({ Widget });
      }
      if (data?.type !== "event" || !callbacks || typeof data.name !== "string" || !Object.hasOwn(callbacks, data.name)) return;
      const payload = {};
      for (const key of fields) {
        const value = data.fields?.[key];
        if ((typeof value === "string" && value.length <= 16384) || Number.isFinite(value)) payload[key] = value;
      }
      callbacks[data.name](payload);
    }
    function connect(event) {
      // Other data: frames also have origin "null". Accept only our live
      // frame, one browser-delivered handshake and exactly one private port.
      if (event.origin !== "null" || !frame.isConnected || event.source !== frame.contentWindow) return;
      if (!event.isTrusted || event.data !== "unmumble:youglish:connect" || event.ports.length !== 1) return;
      window.removeEventListener("message", connect);
      [port] = event.ports;
      port.onmessage = handleEvent;
      port.postMessage("start");
    }
    window.addEventListener("message", connect);
    document.getElementById("yg-widget-0").append(frame);
    return dispose;
  };
})();
