import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { privateJson, requireSameOrigin } from "../../practice-memory/shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const status = await getD1().prepare("SELECT practice_tour FROM users WHERE id = ?")
    .bind(user.subject).first<string>("practice_tour");
  return privateJson({ accountId: user.subject, status });
}

export async function PUT(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const body = await readBoundedJsonObject(request, 1024);
  if (!body.ok) return privateJson({ error: "Invalid request." }, body.error.status);
  const { status, accountId } = body.value;
  // A tab may still be showing a tour started before an account switch.
  if (accountId !== user.subject) return privateJson({ error: "Account changed." }, 409);
  if (status !== "skipped" && status !== "completed") return privateJson({ error: "Invalid result." }, 400);
  // Replaying the guide or skipping in another tab cannot undo completion.
  await getD1().prepare(`
    UPDATE users SET practice_tour = ?, updated_at = ?
    WHERE id = ? AND (practice_tour = 'pending' OR (practice_tour = 'skipped' AND ? = 'completed'))
  `).bind(status, new Date().toISOString(), user.subject, status).run();
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
}
