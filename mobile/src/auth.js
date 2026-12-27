const key = "unmumble.pendingLogin";
const base64url = bytes => btoa(String.fromCodePoint(...bytes)).replaceAll("+", "-").replaceAll("/", "_").slice(0, 43);
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export async function beginLogin(api, storage) {
  const verifier = random();
  const state = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  storage.setItem(key, JSON.stringify({ verifier, state, expires: Date.now() + 10 * 60_000 }));
  await api.openLogin({ challenge, state });
}

export async function finishLogin(api, storage, url, scheme) {
  if (!url?.startsWith(scheme + "://login?")) return;
  const { searchParams } = new URL(url);
  const pending = JSON.parse(storage.getItem(key) || "null");
  const code = searchParams.get("code");
  if (!pending || pending.expires < Date.now() || pending.state !== searchParams.get("state")
      || !code || !/^[a-zA-Z0-9_-]{43}$/.test(code)) return;
  storage.removeItem(key);
  await api.exchange({ verifier: pending.verifier, code });
  return true;
}
