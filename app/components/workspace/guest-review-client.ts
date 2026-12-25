import type { BrowserStorage } from "@/lib/browser-storage";
import type { GuestReview } from "@/lib/guest-review";

let review: GuestReview | null = null;

function browserStorage(): BrowserStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Loaded on demand, so signed-in learners never download the scheduler. */
export async function openGuestReview(): Promise<GuestReview> {
  if (!review) {
    const { createGuestReview } = await import("@/lib/guest-review");
    review ??= createGuestReview(browserStorage());
  }
  return review;
}
