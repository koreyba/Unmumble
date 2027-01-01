/** The entire public payload of a transient data-activity event. */
export const chatActivities = [
  "waiting", "thinking", "vocabulary", "progress", "tool",
  "exercise", "checking", "writing", "finishing",
] as const;

export type ChatActivity = typeof chatActivities[number];

export function isChatActivity(value: unknown): value is ChatActivity {
  return chatActivities.some(activity => activity === value);
}
