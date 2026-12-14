// Keep the resource cacheable across tools and learners. Only the tool result
// carries the phrase. The frame uses the same public trainer as the direct link.
export function practiceHtml(origin: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>[hidden]{display:none}body{margin:0;font:16px system-ui}iframe{display:block;width:100%;height:520px;border:0}
  a{display:block;padding:12px;color:inherit}</style>
  <a target="_blank" rel="noopener noreferrer" hidden>Open in Unmumble ↗</a>
  <iframe title="Unmumble listening practice" allow="autoplay; fullscreen" hidden></iframe>
  <script>
    const link = document.querySelector("a");
    const frame = document.querySelector("iframe");
    const send = message => parent.postMessage({jsonrpc:"2.0", ...message}, "*");
    addEventListener("message", event => {
      if (event.source !== parent || event.data?.jsonrpc !== "2.0") return;
      const {id, method, params, result} = event.data;
      if (id === 1 && result) {
        send({method:"ui/notifications/initialized", params:{}});
        send({method:"ui/notifications/size-changed", params:{height:568}});
      }
      if (method === "ui/notifications/tool-result") {
        const url = params?.structuredContent?.url;
        if (typeof url !== "string" || !url.startsWith(${JSON.stringify(origin + "/trainer?phrase=")})) return;
        link.href = frame.src = url;
        link.hidden = frame.hidden = false;
      }
      if (method === "ui/resource-teardown") {
        frame.remove();
        send({id, result:{}});
      }
    });
    link.onclick = event => {
      event.preventDefault();
      send({id:2, method:"ui/open-link", params:{url:link.href}});
    };
    send({id:1, method:"ui/initialize", params:{protocolVersion:"2026-01-26",
      appInfo:{name:"unmumble",version:"1.0.0"}, appCapabilities:{}}});
  </script></html>`;
}
