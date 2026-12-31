import { useMemo, useState } from "react";
import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import { selectReviewList, visibleUpcoming, type PendingMove, type ReviewFilter } from "./review-list";

const UNPRACTICED_PAGE_SIZE = 10;

export function useReviewList(board: ReviewBoard | null, searchQuery: string) {
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [dueOpen, setDueOpen] = useState(true);
  // Struggling words are what that filter is for, so its Upcoming starts open.
  const [upcomingOpen, setUpcomingOpen] = useState({ all: false, struggling: true });
  const [unpracticedOpen, setUnpracticedOpen] = useState(true);
  const [unpracticedLimit, setUnpracticedLimit] = useState(UNPRACTICED_PAGE_SIZE);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const list = useMemo(() => selectReviewList(board, normalizedQuery, pendingMove),
    [board, normalizedQuery, pendingMove]);
  const { allDueToday, allUpcoming, allUnpracticed } = list;
  const expanded = upcomingOpen[filter];
  const upcoming = useMemo(() => visibleUpcoming(allUpcoming, filter, expanded), [allUpcoming, filter, expanded]);
  const dueToday = filter === "struggling" ? allDueToday.filter((item) => item.problematic) : allDueToday;
  const unpracticed = filter === "struggling" ? [] : allUnpracticed.slice(0, unpracticedLimit);
  const unpracticedLeft = allUnpracticed.length - unpracticed.length;

  return {
    ...list, filter, setFilter, pendingMove, setPendingMove, normalizedQuery, dueToday, upcoming,
    unpracticed, unpracticedLeft, dueOpen, upcomingOpen, unpracticedOpen,
    toggleDue: () => setDueOpen(open => !open),
    toggleUnpracticed: () => setUnpracticedOpen(open => !open),
    toggleUpcoming: () => setUpcomingOpen(open => ({ ...open, [filter]: !open[filter] })),
    showMore: () => setUnpracticedLimit(current => current + UNPRACTICED_PAGE_SIZE),
  };
}
