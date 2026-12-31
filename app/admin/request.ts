export class AdminConflict extends Error {}

export async function requestAdmin<T>(resource: "subscriptions" | "badges", payload: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/admin/" + resource, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal,
  });
  if (response.status === 409) throw new AdminConflict();
  if (!response.ok) throw new Error("Could not load or update this account");
  return await response.json() as T;
}
