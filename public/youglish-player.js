// The provider's JavaScript runs only inside an opaque-origin document.
// A sandboxed srcdoc without allow-same-origin would also disable cookies
// inside the nested YouGlish player, which prevents it from starting.
(() => {
  function runPlayer() {
    window.addEventListener("message", function connect(event) {
      if (event.source !== parent || event.ports.length !== 1) return;
      window.removeEventListener("message", connect);
      const [port] = event.ports;
      const fail = () => port.postMessage({ type: "error" });
      // Older Android WebViews expose the legacy native bridge in every
      // frame. On those devices never start a remote script or subframe.
      if (window.androidBridge) return port.postMessage({ type: "error", reason: "legacy" });
      if (window.origin !== "null") return fail();
      let player;
      port.onmessage = ({ data }) => {
        try {
          if (data.type === "create") {
            const events = Object.fromEntries(data.events.map(name => [name, (value = {}) => {
              const fields = {};
              for (const key of data.fields) {
                if (typeof value?.[key] === "string" || typeof value?.[key] === "number") fields[key] = value[key];
              }
              port.postMessage({ type: "event", name, fields });
            }]));
            player = new window.YG.Widget("yg-widget-0", { ...data.options, events });
          } else if (data.type === "command") {
            player?.[data.method]?.(...data.args);
          }
        } catch { fail(); }
      };
      window.onYouglishAPIReady = () => port.postMessage({ type: "ready" });
      const script = document.createElement("script");
      script.src = "https://youglish.com/public/emb/widget.js";
      script.onerror = fail;
      document.head.append(script);
    });
  }

  window.loadYouglishPlayer = (ready, failed) => {
    const frame = document.createElement("iframe");
    frame.title = "YouGlish";
    frame.allow = "autoplay; fullscreen";
    frame.sandbox = "allow-scripts allow-same-origin allow-presentation";
    frame.style.aspectRatio = "16 / 9";
    // A data: URL has its own unique opaque origin, even with allow-same-origin.
    // Only fixed local code goes into it. No user text or URL parameters.
    frame.src = "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
      <style>body,iframe{margin:0;width:100%;border:0;display:block;overflow:hidden}</style>
      <body><div id="yg-widget-0"></div><script>(${runPlayer.toString()})()</script></body>`);
    const { port1, port2 } = new MessageChannel();
    // Opaque origins require "*". Transfer only an empty private channel,
    // once, directly to this frame. Never listen to global provider messages.
    frame.addEventListener("load", () => frame.contentWindow.postMessage(null, "*", [port2]), { once: true });
    const fields = ["video", "caption", "current_time", "id", "state", "totalResult", "trackNumber", "speed", "code"];
    const commands = ["fetch", "play", "pause", "previous", "next", "replay", "move", "setSpeed"];
    let callbacks;
    function Widget(id, { events, ...options }) {
      callbacks = events;
      port1.postMessage({ type: "create", events: Object.keys(events), options, fields });
      for (const method of commands) {
        this[method] = (...args) => port1.postMessage({ type: "command", method, args });
      }
    }
    const timer = setTimeout(fail, 15000);
    function fail(reason) {
      clearTimeout(timer);
      port1.close();
      frame.remove();
      failed(reason);
    }
    frame.onerror = fail;
    port1.onmessage = ({ data }) => {
      if (data?.type === "error") return fail(data.reason);
      if (data?.type === "ready" && !callbacks) {
        clearTimeout(timer);
        return ready({ Widget });
      }
      if (data?.type !== "event" || !callbacks || typeof data.name !== "string" || !Object.hasOwn(callbacks, data.name)) return;
      const payload = {};
      for (const key of fields) {
        const value = data.fields?.[key];
        if ((typeof value === "string" && value.length <= 16384) || Number.isFinite(value)) payload[key] = value;
      }
      callbacks[data.name](payload);
    };
    document.getElementById("yg-widget-0").append(frame);
  };
})();
