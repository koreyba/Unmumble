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
    // The user may have cancelled while a large clip was being read.
    checkAbort(signal);
    const response = await api.request({ path: url.pathname + url.search, method, body });
    checkAbort(signal);
    return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
      status: response.status, headers: { "Content-Type": response.contentType || "application/json" },
    });
  };
}

function checkAbort(signal) {
  if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}
