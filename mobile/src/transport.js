// Neither the web bundle nor third-party players need the device session secret.
export function nativeFetch(api, base, original) {
  return async function mobileFetch(input, init) {
    const url = new URL(input instanceof Request ? input.url : input, base);
    if (url.protocol !== base.protocol || url.host !== base.host || !url.pathname.startsWith("/api/")) {
      return original(input, init);
    }
    const request = new Request(input instanceof Request ? input : url, init);
    const { method, signal } = request;
    signal.throwIfAborted?.();
    const response = await api.request({
      path: url.pathname + url.search, method,
      body: request.body ? await request.text() : null,
    });
    signal.throwIfAborted?.();
    return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
      status: response.status, headers: { "Content-Type": response.contentType || "application/json" },
    });
  };
}
