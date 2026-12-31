import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { GOALS, type ProgressResponse } from "@/lib/progress/model";
import { legacySlots, milestone } from "@/lib/progress/milestones";
import { getProgress, type ProgressChange } from "@/lib/progress/store";
import { INVALID_TIME_ZONE_ERROR } from "@/lib/vocabulary/page-filters";
import { privateJson, readTimeZone } from "../practice-memory/shared";
import { readProgressWrite } from "./write";

export const dynamic = "force-dynamic";

function parseChange(body: Record<string, unknown>): ProgressChange | null {
  const keys = Object.keys(body).length;
  if (keys === 2 && body.joined === true && typeof body.shareName === "boolean") {
    return { joined: true, shareName: body.shareName };
  }
  if (keys !== 1) return null;
  if (body.claim === true) return { claim: true };
  if (typeof body.shareName === "boolean") return { shareName: body.shareName };
  if (typeof body.joined === "boolean") return { joined: body.joined };
  const goal = GOALS.find(value => value === body.goal);
  return goal === undefined ? null : { goal };
}

// Installed apps can still draw exactly three slots until their next OTA launch.
// Project the old labels only. The ledger, XP and weekly scores are always canonical.
function legacyView(result: ProgressResponse) {
  const { personal } = result;
  const badges = personal.badges.map(({ id, count, stars }) => {
    const slots = legacySlots(stars);
    const next = slots === 3 ? null : milestone(id, slots === 2 ? 4 : slots + 1);
    return { id, count, stars: slots, next };
  });
  return { ...result, personal: { ...personal, badges } };
}

async function progress(request: Request, userId: string, change?: ProgressChange) {
  const params = new URL(request.url).searchParams;
  const zones = params.getAll("timeZone");
  const zone = readTimeZone(zones[0]);
  if (zones.length > 1 || !zone.ok) return privateJson({ error: INVALID_TIME_ZONE_ERROR }, 400);
  try {
    const result = await getProgress(getD1(), userId, zone.value, new Date(), change);
    return privateJson(params.get("milestones") === "2" ? result : legacyView(result));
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
