import { bindMobilePracticeRequest } from "../../lib/vocabulary/review-request.ts";

// Neither the web bundle nor third-party players need the device session secret.
export function nativeFetch(api, base, original) {
  return async function mobileFetch(input, init) {
    const url = new URL(input instanceof Request ? input.url : input, base);
    if (url.protocol !== base.protocol || url.host !== base.host || !url.pathname.startsWith("/api/")) {
      return original(input, init);
    }
    const request = new Request(input instanceof Request ? input : url, init);
    const { method, signal } = request;
    checkAbort(signal);
    const body = request.body ? await request.text() : null;
    if (/^\/api\/(?:phrases|examples|practice-memory(?:\/(?:history|settings))?)$/.test(url.pathname)) {
      await bindMobilePracticeRequest(url, request.headers);
    }
    // The user may have cancelled while a large clip was being read.
    checkAbort(signal);
    const options = { path: url.pathname + url.search, method, body };
    if (method === "POST" && /^\/api\/ai\/chats\/[^/]+\/messages$/.test(url.pathname)
        && request.headers.get("Accept") === "text/event-stream") {
      return chatResponse(api, options, signal);
    }
    const response = await api.request(options);
    checkAbort(signal);
    return bufferedResponse(response);
  };
}

function bufferedResponse(response) {
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status, headers: { "Content-Type": response.contentType || "application/json" },
  });
}

// Older shells ignore streamId and return the full response. Never resend a POST
// to discover whether streaming is supported.
async function chatResponse(api, options, signal) {
  const streamId = crypto.randomUUID();
  const encoder = new TextEncoder();
  let receive;
  const listener = await api.addListener("chatChunk", event => {
    if (event.streamId === streamId) receive?.(event.line);
  });
  return new Promise((resolve, reject) => {
    let controller;
    const cleanup = () => {
      receive = null;
      signal.removeEventListener("abort", abort);
      void listener.remove().catch(() => {});
    };
    const fail = error => {
      if (!receive) return;
      cleanup();
      if (controller) controller.error(error);
      else reject(error);
    };
    const abort = () => fail(signal.reason || new DOMException("Aborted", "AbortError"));
    receive = line => {
      if (!controller) {
        const body = new ReadableStream({
          start(stream) { controller = stream; },
          cancel: cleanup,
        });
        resolve(new Response(body, { headers: { "Content-Type": "text/event-stream" } }));
      }
      // The chat endpoint emits one JSON data line per SSE event.
      controller.enqueue(encoder.encode(line + "\n\n"));
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    api.request({ ...options, streamId }).then(response => {
      if (!receive) return;
      if (controller) controller.close();
      else resolve(bufferedResponse(response));
      cleanup();
    }).catch(fail);
  });
}

function checkAbort(signal) {
  if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}
