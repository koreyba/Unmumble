import { SAMPLE_RATE } from "./audio.ts";
import { DICTATION_PREFIX } from "./draft.ts";

// Use the last clip's receipt as the idempotency key of a voice-assisted
// message. A receipt can only be claimed by the account that recorded it.
export async function recordDictation(db: D1Database, user: string, samples: number, microUsdPerMinute: number) {
  const id = DICTATION_PREFIX + crypto.randomUUID();
  try {
    await db.prepare(`INSERT INTO dictation_usage (id, user_id, audio_month, samples, micro_usd_per_minute)
      VALUES (?, ?, ?, ?, ?)`).bind(id, user, new Date().toISOString().slice(0, 7), samples, microUsdPerMinute).run();
    return id;
  } catch {
    // Never lose a transcript or encourage a second inference over a metrics failure.
    console.warn("Could not record dictation usage.");
    return undefined;
  }
}

export function markDictationSent(db: D1Database, user: string, id: string, sentAt: string, content: string) {
  return db.prepare(`UPDATE dictation_usage SET sent_month = ?, sent_characters = ?
    WHERE id = ? AND user_id = ? AND sent_month IS NULL`)
    .bind(sentAt.slice(0, 7), Array.from(content).length, id, user);
}

type UsageRow = { clips: number; samples: number; pricedSamples: number; messages: number; characters: number };

function totals(row: UsageRow) {
  return {
    clips: row.clips,
    seconds: row.samples / SAMPLE_RATE,
    estimatedUsd: row.pricedSamples / (SAMPLE_RATE * 60 * 1_000_000),
    messages: row.messages,
    characters: row.characters,
  };
}

// Sum before rounding. A draft recorded just before midnight may be sent next month.
export async function accountDictationUsage(db: D1Database, user: string, now = Date.now()) {
  const row = await db.prepare(`
    SELECT COUNT(*) AS clips, TOTAL(samples) AS samples,
      TOTAL(samples * micro_usd_per_minute) AS pricedSamples,
      COUNT(sent_month) AS messages, TOTAL(sent_characters) AS characters,
      COUNT(*) FILTER (WHERE audio_month = ?2) AS monthClips,
      TOTAL(samples) FILTER (WHERE audio_month = ?2) AS monthSamples,
      TOTAL(samples * micro_usd_per_minute) FILTER (WHERE audio_month = ?2) AS monthPricedSamples,
      COUNT(*) FILTER (WHERE sent_month = ?2) AS monthMessages,
      TOTAL(sent_characters) FILTER (WHERE sent_month = ?2) AS monthCharacters
    FROM dictation_usage WHERE user_id = ?1`)
    .bind(user, new Date(now).toISOString().slice(0, 7)).first<UsageRow & {
      monthClips: number; monthSamples: number; monthPricedSamples: number; monthMessages: number; monthCharacters: number;
    }>();
  if (!row) throw new Error("Missing dictation totals");
  return {
    month: totals({ clips: row.monthClips, samples: row.monthSamples, pricedSamples: row.monthPricedSamples,
      messages: row.monthMessages, characters: row.monthCharacters }),
    history: totals(row),
  };
}

export type DictationUsage = Awaited<ReturnType<typeof accountDictationUsage>>;
