import { hasJsonContentType, hasSameOrigin, readBoundedJsonObject } from "@/lib/http/request";

const headers = { "Cache-Control": "private, no-store" };
export const json = (data: unknown, status = 200) => Response.json(data, { headers, status });
export const reject = (status: number, error: string) => json({ error }, status);

export async function readSubscriptionPost(request: Request) {
  if (request.method !== "POST") return reject(405, "POST required.");
  if (!hasSameOrigin(request) || !hasJsonContentType(request)) {
    return reject(403, "Invalid origin or content type.");
  }
  const data = await readBoundedJsonObject(request, 4096);
  return data.ok ? data.value : reject(data.error.status, "Invalid request.");
}
