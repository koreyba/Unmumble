import { env } from "cloudflare:workers";
import { z } from "zod";
import { enforceWaitlistRateLimit } from "@/lib/feedback/rate-limit";
import { readFeedbackRateLimitBindings } from "@/lib/feedback/server-config";
import { hasJsonContentType, hasSameOrigin, readBoundedJsonObject } from "@/lib/http/request";
import { interfaceLocale } from "@/lib/interface-locale";

export const dynamic = "force-dynamic";

const address = z.string().trim().max(254).toLowerCase().pipe(z.email());

function reply(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) return reply(403);
  if (!hasJsonContentType(request)) return reply(415);
  const limit = await enforceWaitlistRateLimit(request, readFeedbackRateLimitBindings(env));
  if (!limit.ok) return reply(limit.status);

  try {
    const body = await readBoundedJsonObject(request, 1024);
    if (!body.ok) return reply(body.error.status);
    const email = address.safeParse(body.value.email);
    if (!email.success) return reply(400);

    // Keep the first signup and never reveal whether the address was already on the list.
    await env.DB.prepare(`
      INSERT INTO ios_waitlist (email, locale, created_at) VALUES (?, ?, ?)
      ON CONFLICT(email) DO NOTHING
    `).bind(email.data, interfaceLocale(request.headers).lang, new Date().toISOString()).run();
    return reply(204);
  } catch {
    return reply(503);
  }
}
