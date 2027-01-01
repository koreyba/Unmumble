import type { ActivityGroup } from "@/lib/ai-chat/activity/contract";

const drawings = {
  waiting: <>
    <path d="M9.4 21.3v-3.15l-1.68.13c-1.72.13-2.62-.74-2.72-2.23l-.11-1.8-1.85-.63a.72.72 0 0 1-.35-1.1L4.9 9.1C5.41 5.1 8.28 2.55 12.18 2.55c2.12 0 3.91.73 5.24 2.05M19.14 12.8c-.65 2.19-2.6 3.31-2.6 5.95v2.55" />
    <path d="M7.4 10.37q1.31 1.03 2.63-.15" strokeWidth="1.4" />
    <path className="accent scratch" d="M15.79 9.24q.52-1.49 2.13-2.26m1.27 2.92q.58-1.55 2.18-2.28" />
  </>,
  thinking: <>
    <path d="M13.16 4.76A6.65 6.65 0 0 0 4 10.92c0 3.54 2.76 4.39 3.42 7.23h6.46c.67-2.84 3.42-3.69 3.42-7.23M8.8 21.15h3.7" />
    <path className="accent rays" d="m16.55 5.15 1.22-2.54m1.16 5.16 2.61-1.09" />
  </>,
  vocabulary: <>
    <path d="M12 6.7C9.35 4.8 5.72 4.3 2.4 4.94v13.32c3.32-.64 6.95-.14 9.6 1.76 2.65-1.9 6.28-2.4 9.6-1.76V4.94l-1.8-.22M12 6.7v13.32" />
    <path className="accent leaf" d="M14.1 5.06a9.29 9.29 0 0 1 3.05-1.96v12.22a9.29 9.29 0 0 0-3.05 1.96" />
  </>,
  progress: <>
    <circle cx="10.15" cy="10.15" r="7.5" />
    <path d="m15.46 15.46 5.74 5.74" />
    <path className="accent trend" d="m6.3 12.12 2.72-2.86 2.16 1.93 2.94-3.26" />
  </>,
  tool: <>
    <g className="hammer">
      <path d="m3.9 11.2 6.1-6.1c2.4-2.4 5.56-2.7 8.76-1.05C16.05 4.44 14.45 5.58 13.1 7l1 1-4.23 4.23-1-1-2.48 2.47Z" />
      <path d="m13.14 8.96 7.87 7.87a1.65 1.65 0 0 1-2.33 2.33l-7.87-7.87" />
    </g>
    <path className="accent impact" d="m2.18 17.34 1.8-.45m2.96 2.02-.47 1.94" />
  </>,
  exercise: <>
    <path d="M7.45 3h9.1m-7.3 0v6.2L3.53 18a1.95 1.95 0 0 0 1.64 3h13.66a1.95 1.95 0 0 0 1.64-3l-5.72-8.8V3" />
    <path className="accent liquid" d="M8.3 15.52c2.51-2.13 4.89 2.15 7.4 0" />
    <circle className="accent bubble" cx="12" cy="11.64" r=".8" />
  </>,
  checking: <>
    <path d="M18.5 9.32V4.9a2 2 0 0 0-2-2H6.28a2 2 0 0 0-2 2v14.2a2 2 0 0 0 2 2h7.3M8.1 7.38h6.6M8.1 11.3h3.45" />
    <path className="accent check" pathLength="1" d="m12.9 15.87 2.78 2.78 5.85-6.21" />
  </>,
  writing: <>
    <path className="pencil" d="m3.45 18.56 1.22-4.83L15.28 3.12a2.54 2.54 0 0 1 3.6 3.6L8.27 17.33Zm9.63-13.24 3.6 3.6" />
    <path className="accent ink" pathLength="1" d="M3.3 21.12c5.59-2.31 11.7 1.71 17.38-.63" />
  </>,
  finishing: <>
    <path d="M10.06 4.94c.94 5.04 2.4 6.75 7.46 8.25-5.06 1.39-6.52 3.29-7.46 8.26-.96-4.97-2.5-6.87-7.52-8.26 5.02-1.5 6.56-3.21 7.52-8.25Z" />
    <path className="accent glint" d="M18.68 2.5v5.62m-2.81-2.81h5.62" />
  </>,
} satisfies Record<ActivityGroup, React.ReactNode>;

export function ActivityIcon({ activity }: Readonly<{ activity: ActivityGroup }>) {
  return (
    <svg className="chat-activity-icon" data-icon={activity} aria-hidden="true" focusable="false"
      width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {drawings[activity]}
    </svg>
  );
}
