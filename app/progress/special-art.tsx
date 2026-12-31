import { useId } from "react";
import type { SpecialBadgeId } from "@/lib/progress/special-badges";

// Enamel pins share a bevel and a silhouette, with distinct inlays at small sizes.
const pins = {
  betaTester: {
    enamel: ["#a999ff", "#6741d9", "#392396"],
    symbol: <>
      <path d="M37 24h22m-17 1v13L27 62q-4 9 6 9h30q10 0 6-9L54 38V25" fill="none" stroke="white" strokeWidth="5" />
      <path fill="#94f9ec" d="M32 64l8-14q7-4 12 0l6 1 7 13q1 2-2 2H33q-3 0-1-2Z"/>
      <circle cx="45" cy="58" r="3" fill="#33bade"/><circle cx="50" cy="43" r="2.5" />
      <path fill="#ffe582" d="m66 23 2 7 7 2-7 2-2 7-2-7-7-2 7-2Z"/>
    </>,
  },
  earlyAdopter: {
    enamel: ["#91d9ff", "#3479e7", "#2337a5"],
    symbol: <g transform="rotate(38 48 48)">
      <path fill="#ffb751" d="M40 43Q24 49 29 69l14-10h10l14 10Q72 49 56 43Z"/>
      <path d="M48 18Q29 36 39 61h18q10-25-9-43Z"/>
      <circle cx="48" cy="40" r="6.5" fill="#3275df" stroke="#9feeff" strokeWidth="2"/>
      <path fill="#ffe47a" d="M42 64q6 23 12 0Z"/>
    </g>,
  },
  bugHunter: {
    enamel: ["#83ebd0", "#098775", "#035653"],
    symbol: <g transform="rotate(22 48 48)">
      <path d="m38 27 5 6m15-6-5 6M28 34l9 9m-12 8h10m-7 17 10-10m30-24-9 9m12 8H61m7 17L58 58" stroke="#defff5" strokeWidth="5"/>
      <circle cx="48" cy="39" r="11" fill="#11395a"/>
      <rect x="31" y="38" width="34" height="32" rx="15" fill="#ff8868" stroke="#fff1cd" strokeWidth="3"/>
      <path d="M48 39v29m-8-17h.1m16 0h.1M41 60h.1m14 0h.1" stroke="#592847" strokeWidth="4"/>
    </g>,
  },
  coCreator: {
    enamel: ["#ffb077", "#e45637", "#a52b4f"],
    symbol: <g transform="rotate(38 48 48)">
      <path d="M38 61V29a10 10 0 0 1 20 0v32L48 76Z"/>
      <path d="M38 32h20v28H38Z" fill="#ffdb56"/>
      <path d="M48 34v24" stroke="#ff9b20" strokeWidth="5"/>
      <path d="m43 68 5 8 5-8Z" fill="#332651"/>
      <path d="M38 31h20" stroke="#ffe0ad" strokeWidth="4"/>
    </g>,
  },
  supporter: {
    enamel: ["#ffaccc", "#df3170", "#881b59"],
    symbol: <>
      <path d="M48 70C17 51 20 29 36 29q8 0 12 7 4-7 12-7c16 0 19 22-12 41Z"/>
      <path d="m48 41 2.8 7 7.2 1-5.3 5.2 1.3 7-6-3.5-6 3.5 1.3-7L38 49l7.2-1Z" fill="#ffb22c"/>
    </>,
  },
  ambassador: {
    enamel: ["#80eeff", "#008ca9", "#144886"],
    symbol: <g transform="rotate(-16 48 48)">
      <path fill="#ffce54" d="M31 49h10l5 22H35Z"/>
      <path d="M28 37h10l21-10v36L38 53H28q-8-8 0-16Z"/>
      <path d="M39 39v12" stroke="#57cde4" strokeWidth="4"/>
      <path stroke="#ffe78d" strokeWidth="4" d="M67 45h7m-9-9 5-5m-5 23 5 5"/>
    </g>,
  },
  unstoppable: {
    enamel: ["#ffe272", "#ff8d0d", "#d24415"],
    symbol: <path d="M54 19 26 52h18l-5 24 31-37H51l6-20Z" stroke="#fff6c2" strokeWidth="3"/>,
  },
  centurion: {
    enamel: ["#b6b5ec", "#474580", "#201d50"],
    symbol: <>
      <path d="M24 45q0-24 24-24t24 24l-10 3H34Z" fill="#ff7757"/>
      <path d="M33 51q0-17 15-17t15 17v15l-9 6V55l6-4-10 1-2 10-2-10-10-1 6 4v17l-9-6Z" fill="#ffdf73" stroke="#ffefab" strokeWidth="2"/>
      <path d="m48 35-2 14h4Z" fill="#fff"/>
    </>,
  },
  happyAnniversary: {
    enamel: ["#e6a4ff", "#aa3bcd", "#611784"],
    symbol: <>
      <path fill="#ffcf67" d="M26 48h44v20H26Z"/>
      <path d="M26 55V44q0-5 6-5h32q6 0 6 5v11q-5 8-11 0-5 8-11 0-5 8-11 0-5 8-11 0Z"/>
      <path d="M48 39v-7m-24 36h48" stroke="#fff" strokeWidth="5"/>
      <path d="M49 17q-11 12-1 12 8 0 1-12Z" fill="#ffdc61"/>
    </>,
  },
  explorer: {
    enamel: ["#a4eea8", "#259559", "#086345"],
    symbol: <>
      <circle cx="48" cy="47" r="22" fill="#165468" stroke="#ffde75" strokeWidth="4"/>
      <path d="M48 28v3m0 32v3M29 47h3m32 0h3" stroke="#acefdc" strokeWidth="3"/>
      <path d="M63 32 41 40l14 14Z" fill="#ff9168"/><path d="m33 62 8-22 14 14Z"/>
      <circle cx="48" cy="47" r="3.5" fill="#165468"/>
    </>,
  },
};

const crest = "M41 5q7-3 14 0l27 13q7 3 6 11l-3 27Q83 77 48 90 13 77 11 56L8 29q-1-8 6-11Z";

export function SpecialBadgeArt({ id }: Readonly<{ id: SpecialBadgeId }>) {
  const uid = useId();
  const { enamel: [light, mid, deep], symbol } = pins[id];
  return (
    <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 96 96" strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <linearGradient id={uid + "face"} x2=".28" y2="1">
          <stop stopColor={light}/><stop offset=".58" stopColor={mid}/><stop offset="1" stopColor={deep}/>
        </linearGradient>
        <linearGradient id={uid + "edge"} x2=".6" y2="1">
          <stop stopColor="#fff5bb"/><stop offset=".42" stopColor="#ffcf64"/>
          <stop offset=".58" stopColor="#fff6ba"/><stop offset="1" stopColor="#ed9e29"/>
        </linearGradient>
      </defs>
      <path d={crest} transform="translate(0 3)" fill={deep} stroke={deep} strokeWidth="3"/>
      <path d={crest} fill={`url(#${uid}face)`} stroke={`url(#${uid}edge)`} strokeWidth="4"/>
      <path d="M14 30q-1-6 6-9L43 10q5-2 10 0l21 10Q40 21 16 52Z" fill="#fff" opacity=".16"/>
      <g fill="#fff" style={{ filter: "drop-shadow(0 2px 0 rgb(20 10 40 / 25%))" }}>{symbol}</g>
      <path fill="#fffbe7" d="m20 12 2.4 7.6L30 22l-7.6 2.4L20 32l-2.4-7.6L10 22l7.6-2.4Z"/>
    </svg>
  );
}
