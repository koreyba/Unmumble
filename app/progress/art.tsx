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

export function Conversation() {
  return (
    <svg className="progress-art" aria-hidden="true" width="104" height="90" viewBox="0 0 104 90">
      <defs>
        <linearGradient id="chat-back" x2=".7" y2="1">
          <stop stopColor="#b8b2ff" /><stop offset="1" stopColor="#6750cc" />
        </linearGradient>
        <linearGradient id="chat-front" x2=".45" y2="1">
          <stop stopColor="#72efdf" /><stop offset=".58" stopColor="#21baba" /><stop offset="1" stopColor="#07859a" />
        </linearGradient>
      </defs>
      <g transform="rotate(10 65 34)">
        <path fill="url(#chat-back)" d="M56 12h20a17 17 0 0 1 17 17v6q0 11-9 16l2 9a2 2 0 0 1-3 2L69 53H56a17 17 0 0 1-17-17v-7a17 17 0 0 1 17-17Z" />
        <path d="M58 26h21m-17 9h12" fill="none" stroke="#f0ebff" strokeWidth="4" strokeLinecap="round" />
      </g>
      <g transform="rotate(-8 40 56)">
        <path fill="url(#chat-front)" stroke="#81fff0" strokeOpacity=".6" d="M28 27h22a20 20 0 0 1 20 20v6a20 20 0 0 1-20 20H34l-14 8a2 2 0 0 1-3-2l2-8Q8 66 8 53v-6a20 20 0 0 1 20-20Z" />
        <path fill="none" stroke="#d4fff8" strokeWidth="2.5" strokeLinecap="round" d="M14 44q3-12 15-12h11" />
        <g fill="#fff">
          <circle cx="26" cy="51" r="4" /><circle cx="39" cy="51" r="4" /><circle cx="52" cy="51" r="4" />
        </g>
      </g>
      <path fill="#50daca" d="m22 6 2 7 7 2-7 2-2 7-2-7-7-2 7-2Z" />
      <path fill="#a090ff" d="m84 63 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" />
    </svg>
  );
}

export function Trophy() {
  return (
    <svg className="progress-art" aria-hidden="true" width="104" height="90" viewBox="0 0 104 90">
      <defs>
        <linearGradient id="cup" x2=".7" y2="1">
          <stop stopColor="#fff190" /><stop offset=".55" stopColor="#ffba29" /><stop offset="1" stopColor="#ed7411" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#cup)" strokeWidth="6" strokeLinejoin="round">
        <path d="M32 22H14q3 27 25 27m33-27h18Q87 49 65 49" />
      </g>
      <path fill="url(#cup)" d="M46 51h12v10q0 6 9 10H37q9-4 9-10Z" />
      <path fill="url(#cup)" d="M26 14h52q-1 44-26 44T26 14Z" />
      <rect x="23" y="10" width="58" height="7" rx="3.5" fill="#ffda59" />
      <path d="M33 21q0 13 6 21" stroke="#fff4b1" strokeWidth="3" strokeLinecap="round" fill="none" />
      <path d="m52 22 3.8 7.6 8.4 1.2-6.1 6 1.4 8.3-7.5-4-7.5 4 1.4-8.3-6.1-6 8.4-1.2Z" fill="#fff9d6" />
      <rect x="33" y="68" width="38" height="12" rx="4" fill="#bc561b" />
      <rect x="30" y="76" width="44" height="6" rx="3" fill="url(#cup)" />
      <rect x="42" y="71" width="20" height="5" rx="1" fill="#ffda59" />
      <path fill="#ffbe29" d="m18 49 2 7 7 2-7 2-2 7-2-7-7-2 7-2Zm70-47 1.5 5.5L95 9l-5.5 1.5L88 16l-1.5-5.5L81 9l5.5-1.5Z" />
      <path fill="#ff9143" d="m82 53 1.5 5.5L89 60l-5.5 1.5L82 67l-1.5-5.5L75 60l5.5-1.5Z" />
    </svg>
  );
}
