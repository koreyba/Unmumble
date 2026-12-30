import type { PersonalProgress } from "@/lib/progress/model";

export function Spark({ filled = true }: { filled?: boolean }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
      <path d="m12 2 3.1 6.4 7 1-5.1 5 1.3 7-6.3-3.3-6.3 3.3 1.3-7-5.1-5 7-1Z"
        fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  );
}

export function Flame() {
  return (
    <svg className="progress-flame" aria-hidden="true" viewBox="0 0 72 80" width="64" height="72">
      <defs>
        <linearGradient id="ember" x2="0.35" y2="1">
          <stop stopColor="#ffba32"/><stop offset="1" stopColor="#f43628"/>
        </linearGradient>
      </defs>
      <path fill="url(#ember)" d="M37 3C39 22 9 29 9 51a27 27 0 0 0 54 0c0-11-3-18-9-24 0 7-3 10-6 12 3-10 2-25-11-36Z"/>
      <path fill="#ffce49" d="M37 34c2 11-16 17-13 30 3 14 24 13 25-2 0-10-4-21-12-28Z"/>
      <path fill="#fff3ba" d="M35 55c0 3-6 8-5 12 1 7 12 7 12-1 0-3-3-8-7-11Z"/>
      <path fill="#ff9d23" d="m14 15 2 6 6 2-6 2-2 6-2-6-6-2 6-2zm46-8 1.4 4.5L66 13l-4.6 1.5L60 19l-1.5-4.5L54 13l4.5-1.5Z"/>
    </svg>
  );
}

const emblems = {
  saved: <><path d="m10 30 14 7 14-7M10 24l14 7 14-7"/><path d="M10 17 24 24l14-7-14-7Z" fill="currentColor" /></>,
  reviews: <><path d="M36 21a12 12 0 0 0-21-5l-3 4m0-8v8h8M12 27a12 12 0 0 0 21 5l3-4m0 8v-8h-8"/><path d="m20 24 3 3 5-6" /></>,
  learned: <><path d="M16 12h16v6q0 11-8 11t-8-11ZM16 15h-6q0 10 8 10m14-10h6q0 10-8 10M24 29v7m-6 0h12"/><path d="m21 19 2 2 4-4"/></>,
  listened: <><path d="M11 27v-3a13 13 0 0 1 26 0v3M22 22v6m4-8v10"/><rect x="10" y="24" width="7" height="11" rx="3" fill="currentColor"/><rect x="31" y="24" width="7" height="11" rx="3" fill="currentColor"/></>,
  videos: <><rect x="10" y="13" width="28" height="22" rx="5"/><path d="m21 19 8 5-8 5Z" fill="currentColor"/></>,
  words: <><path d="M36 29q4-3 4-7 0-11-16-11T8 22q0 7 8 10l-1 6 9-5q7 0 12-4Z"/><path d="M18 22h.1m6 0h.1m6 0h.1" strokeWidth="4"/></>,
};

export function Medal({ id }: { id: PersonalProgress["badges"][number]["id"] }) {
  return (
    <span className="progress-medal" data-track={id}>
      <svg aria-hidden="true" viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor"
        strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">{emblems[id]}</svg>
    </span>
  );
}
