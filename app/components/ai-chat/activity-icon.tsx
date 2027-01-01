import type { ChatActivity } from "@/lib/ai-chat/activity/contract";

const ink = "#392539";
const cream = "#fff8e4";
const gold = "#ffd455";
const coral = "#ff785f";
const mint = "#54dbb0";

function Glint({ x, y, size = 1, color = gold }: Readonly<{
  x: number; y: number; size?: number; color?: string;
}>) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <path className="glint" fill={color} strokeWidth="1.8"
        d="M0-7Q1-1 6 0 1 1 0 7-1 1-6 0-1-1 0-7Z" />
    </g>
  );
}

function Face({ x, y, puzzled = false }: Readonly<{ x: number; y: number; puzzled?: boolean }>) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g fill="#ff776a" stroke="none">
        <ellipse cx="-10" cy="3" rx="3.3" ry="1.9" /><ellipse cx="10" cy="3" rx="3.3" ry="1.9" />
      </g>
      <g className="blink" fill={ink} stroke="none">
        <ellipse cx="-7" cy="-1" rx="1.85" ry="2.85" /><ellipse cx="7" cy="-1" rx="1.85" ry="2.85" />
      </g>
      <path strokeWidth="2.1" d={puzzled ? "M-3 3q2 2 5-1m-13-8 4-2" : "M-3 2q3 4 6 0"} />
    </g>
  );
}

const drawings = {
  waiting: <>
    <path fill={coral} d="M4 28C4 16 13 8 25 8c13 0 21 9 21 20S37 47 25 47q-3 0-6-1l-9 4q-3 1-2-2l2-7Q4 36 4 28Z" />
    <path fill="#ffad76" stroke="none" d="M5.5 26C6 16 15 9 25 9c10 0 17 7 17 16 0 10-7 17-18 17C13 42 5 35 5.5 26Z" />
    <path stroke="#ffe8be" strokeWidth="3" d="M11 20q2-4 7-5" />
    <Face x={22} y={28} puzzled />
    <g className="scratch">
      <path fill={cream} d="M39 37q-7-3-7-8 0-5 5-2l-4-7q-2-3-4-3c-3-1-2-6 2-6q4 0 7 3c0-4 4-4 7 0l5 8q4 6-1 10Z" />
      <path strokeWidth="1.8" d="M38 14q3 2 5 7m-6 6 3 3" />
      <path fill="#98a1fb" d="m38 36 11-6 3 5-11 6q-2 0-3-5Z" />
    </g>
    <path className="rays" stroke="#f49a2f" strokeWidth="2.8" d="m30 7-2-4m6 3 1-3m10 7 4-3" />
  </>,
  thinking: <g className="bulb">
    <g className="rays" stroke="#f7a932" strokeWidth="3.3"><path d="M28 5V2M11 12 8 9m37 3 3-3M7 25H3m50 0h-4" /></g>
    <path fill="#f89934" d="M21 41c0-7-10-7-10-19a17 17 0 0 1 34 0c0 12-10 12-10 19Z" />
    <ellipse fill={gold} stroke="none" cx="27" cy="20" rx="14.6" ry="13.8" />
    <path stroke={cream} strokeWidth="3.3" d="M17 17q1-4 6-6" />
    <Face x={28} y={23} />
    <rect fill="#8786be" x="23" y="46" width="10" height="7" rx="3.5" />
    <rect fill="#c6cbfc" x="19.5" y="38" width="17" height="11" rx="4" />
    <path d="m20 45 16-2" strokeWidth="2" />
    <Glint x={45} y={36} size={.82} />
  </g>,
  vocabulary: <>
    <path fill={coral} d="M3 16q0-3 3-3h44q3 0 3 3v26q0 3-3 3H34q-6 6-12 0H6q-3 0-3-3Z" />
    <path fill="#ffcc9b" d="M6 13h44v28q-13-2-22 3-9-5-22-3Z" />
    <path fill={cream} d="M28 14Q20 7 8 9v28q11-1 20 6 9-7 20-6V9q-12-2-20 5Z" />
    <path stroke="#be9076" strokeWidth="2" d="M13 18q5 0 10 2m-10 4q5 0 10 2m-10 4 6 1m14-11q5-2 10-2m-10 8q5-2 10-2m-10 8 6-2" />
    <path fill={mint} d="M39 9q3-1 7 0v15l-3.5-3-3.5 3Z" />
    <path d="M28 14v29" />
    <g className="page">
      <path fill="#fff1cd" d="M28 14Q32 6 40 4v29q-7 2-12 10Z" />
      <path d="m32 18 4-4m-4 11 4-4" stroke="#dca470" strokeWidth="1.8" />
    </g>
  </>,
  progress: <>
    <g transform="rotate(-7 23 25)">
      <rect x="5" y="9" width="35" height="36" rx="5" fill="#ff9d76" />
      <rect x="5" y="6" width="35" height="35" rx="5" fill={cream} />
      <path stroke="#c7a69b" d="M12 13h11m-11 5h6" />
      <path d="M11 34v-8h5v8" fill={coral} />
    </g>
    <g className="lens">
      <path d="m37 37 5 5" strokeWidth="6" />
      <path d="m38 44 6-6 8 8q3 3 0 6t-6 0Z" fill={coral} />
      <circle cx="27" cy="27" r="16.5" fill="#998eda" />
      <circle cx="27" cy="27" r="12.4" fill="#d2f6fa" strokeWidth="2" />
      <path stroke={mint} strokeWidth="4" d="M20 32v-4m7 4v-8m7 8V21" />
      <path d="m18 27 7-6 4 2 6-6" strokeWidth="2.3" />
      <path d="M19 22q3-5 8-5" stroke="white" strokeWidth="2.6" />
    </g>
    <Glint x={46} y={10} size={.88} />
  </>,
  tool: <>
    <path fill="#8587b6" d="M4 39h30l-7 6 3 6H8l3-6q-5 0-7-6Z" />
    <path fill="#c3caf7" d="M4 37h30v5H7q-4 0-3-5Z" />
    <path stroke="#dfdefc" strokeWidth="2" d="M15 46h6" />
    <g className="hammer">
      <path fill="#e78036" d="M22 18 51 35q4 3 0 8-3 3-6 1L17 25Z" />
      <path stroke="#ffca67" strokeWidth="3.5" d="m25 23 23 15" />
      <path fill="#9896d5" d="m6 27 5-6 3 1 5-7-1-3 5-6q2-2 4 0l9 7q2 2 0 4l-5 6-3-1-5 7 1 3-5 5q-2 2-4 0l-9-7q-2-1 0-3Z" />
      <path fill="#d2d7ff" d="m18 12 5-6q2-2 4 0l9 7q2 2 0 4l-5 6ZM6 27l5-6 13 11-5 5q-2 2-4 0l-9-7q-2-1 0-3Z" />
      <path d="m23 11 2-2m-14 19 1-1" stroke="white" strokeWidth="2.5" />
    </g>
    <path className="impact" fill={gold} strokeWidth="1.6" d="m7 36-6-5 5 1-2-9 8 10-4-1 4 4Z" />
  </>,
  exercise: <>
    <path fill="#b5ecf2" d="M19 12h18v10l10 18q6 11-6 11H15Q3 51 9 40l10-18Z" />
    <path fill="#eafffb" stroke="none" d="M21 16h10v7l9 21H11l10-21Z" />
    <path fill="#9673e5" d="M14 31q6-4 14 0t14 0l6 11q4 9-7 9H15Q4 51 8 42Z" />
    <path fill="#c399ff" stroke="none" d="M15 32q6-3 13 1t12 1q-2 12-14 11H10Z" />
    <rect x="16" y="9" width="24" height="7" rx="3.5" fill="#e1fbff" />
    <path stroke="#fff" strokeWidth="3" d="m18 36-3 6" />
    <g fill="#fff8e4" strokeWidth="1.6">
      <circle className="bubble" cx="26" cy="37" r="3" />
      <circle className="bubble later" cx="33" cy="43" r="2.5" />
    </g>
    <Glint x={10} y={19} size={.9} /><Glint x={45} y={25} size={.68} />
    <circle className="fizz" cx="31" cy="5" r="2.7" fill="#c399ff" strokeWidth="1.6" />
  </>,
  checking: <>
    <g transform="rotate(-8 25 29)">
      <rect x="8" y="7" width="35" height="43" rx="5" fill={coral} />
      <rect x="12" y="12" width="27" height="33" rx="2" fill={cream} strokeWidth="1.8" />
      <path fill={gold} d="M18 8h3a4.5 4.5 0 0 1 9 0h3v7H18Z" />
      <path stroke="#b69689" strokeWidth="2.5" d="M18 22h15m-15 6h9m-9 6h5" />
    </g>
    <g className="seal">
      <circle cx="39" cy="38" r="14" fill="#27b397" />
      <circle cx="38" cy="36" r="11.5" fill={mint} stroke="none" />
      <path className="check" pathLength="1" strokeWidth="4" stroke="white" d="m32 38 5 5 9-11" />
    </g>
  </>,
  writing: <>
    <path className="scribble" pathLength="1" stroke="#a08ae6" strokeWidth="3.5" d="M7 46q3.5 6 7 0t7 0 7 0 7 0" />
    <g className="pencil">
      <path fill="#ffdfa1" d="m7 43 4-15L34 5q4-4 9 1l4 4q4 4 0 8L24 40Z" />
      <path fill={gold} d="M11 28 30 9l13 13-19 18-3-6-6-2Z" />
      <path fill="#f99c36" strokeWidth="1.6" d="m21 34 18-16 4 4-19 18Z" />
      <path fill={coral} d="m31 8 4-4q3-3 8 2l4 4q4 4 0 8l-3 3Z" />
      <path fill="#c2cef5" d="m26 13 5-5 13 13-5 5Z" />
      <path stroke={cream} strokeWidth="2.6" d="m17 27 10-10" />
      <path d="m7 43 2-7 5 5Z" fill={ink} />
    </g>
  </>,
  finishing: <>
    <g className="star">
      <path fill="#ffa133" d="M23 7q2-5 5 0l5 10 11 2q5 1 2 5l-8 8 2 11q1 5-4 3l-10-5-11 5q-5 2-4-3l2-11-8-8q-3-4 2-5l11-2Z" />
      <path fill={gold} stroke="none" d="m24 8 2-1 6 11 13 3-8 9-1 10-10-4-13 6 2-11-9-10 13-3Z" />
      <path d="m20 21 4-7" stroke={cream} strokeWidth="3" />
      <Face x={26} y={28} />
    </g>
    <Glint x={44} y={10} size={.95} color={coral} />
    <Glint x={48} y={38} size={.8} color={mint} />
    <Glint x={7} y={11} size={.58} />
  </>,
} satisfies Record<ChatActivity, React.ReactNode>;

export function ActivityIcon({ activity }: Readonly<{ activity: ChatActivity }>) {
  return (
    <svg aria-hidden="true" focusable="false" width="36" height="36" viewBox="0 0 56 56"
      fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      {drawings[activity]}
    </svg>
  );
}
