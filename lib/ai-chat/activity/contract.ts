/** Only phases with their own visible cue cross the live stream. */
export const chatActivities = [
  "waiting", "thinking", "tool", "exercise", "checking", "writing",
] as const;

export type ChatActivity = typeof chatActivities[number];

// Keep the approved drawings and translations for quick actions out of the live rotation.
export type ActivityGroup = ChatActivity | "vocabulary" | "progress" | "finishing";

export function isChatActivity(value: unknown): value is ChatActivity {
  return (chatActivities as readonly unknown[]).includes(value);
}
