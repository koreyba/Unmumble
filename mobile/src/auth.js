const key = "unmumble.pendingLogin";
const base64url = bytes => btoa(String.fromCodePoint(...bytes)).replaceAll("+", "-").replaceAll("/", "_").slice(0, 43);
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

async function loginProof() {
  const verifier = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export async function demoLogin(api, access, storage) {
  // Abandon an unfinished browser login before beginning a different sign-in.
  storage.removeItem(key);
  const { verifier, challenge } = await loginProof();
  const response = await api.request({ method: "POST", path: "/api/demo-access", body: JSON.stringify({ access, challenge }) });
  if (response.status !== 200) throw new Error("Demo sign-in failed");
  const { code } = JSON.parse(response.body);
  if (!/^[a-zA-Z0-9_-]{43}$/.test(code)) throw new Error("Missing sign-in code");
  await api.exchange({ verifier, code });
  storage.removeItem(key);
}

// Only a local, opaque draft reference can change the post-login destination.
function saveReturnPath(value) {
  return typeof value === "string" && /^\/(practice|videos)\?save=[a-f0-9-]{36}$/i.test(value) ? value : null;
}

export async function beginLogin(api, storage, returnTo, study = "en") {
  const { verifier, challenge } = await loginProof();
  const state = random();
  storage.setItem(key, JSON.stringify({ verifier, state, study, savePath: saveReturnPath(returnTo), expires: Date.now() + 10 * 60_000 }));
  await api.openLogin({ challenge, state, ...(study === "en" ? {} : { study }) });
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
  const savePath = saveReturnPath(pending.savePath);
  return savePath ? { savePath, study: pending.study ?? "en" } : { savePath: null };
}
