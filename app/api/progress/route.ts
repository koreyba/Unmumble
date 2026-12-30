import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { GOALS } from "@/lib/progress/model";
import { getProgress, type ProgressChange } from "@/lib/progress/store";
import { INVALID_TIME_ZONE_ERROR } from "@/lib/vocabulary/page-filters";
import { privateJson, readTimeZone } from "../practice-memory/shared";
import { readProgressWrite } from "./write";

export const dynamic = "force-dynamic";

function parseChange(body: Record<string, unknown>): ProgressChange | null {
  if (Object.keys(body).length !== 1) return null;
  if (body.claim === true) return { claim: true };
  if (typeof body.joined === "boolean") return { joined: body.joined };
  const goal = GOALS.find(value => value === body.goal);
  return goal === undefined ? null : { goal };
}

async function progress(request: Request, userId: string, change?: ProgressChange) {
  const zones = new URL(request.url).searchParams.getAll("timeZone");
  const zone = readTimeZone(zones[0]);
  if (zones.length > 1 || !zone.ok) return privateJson({ error: INVALID_TIME_ZONE_ERROR }, 400);
  try {
    return privateJson(await getProgress(getD1(), userId, zone.value, new Date(), change));
  } catch {
    return privateJson({ error: "Could not load progress." }, 500);
  }
}

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  return user ? progress(request, user.subject) : unauthorizedResponse();
}

export async function POST(request: Request) {
  const input = await readProgressWrite(request);
  if (input instanceof Response) return input;
  const change = parseChange(input.payload);
  if (!change) return privateJson({ error: "Provide a valid goal, league preference or award claim." }, 400);
  return progress(request, input.userId, change);
}
