const steps = {
  listen: "M3 16v-4a9 9 0 0 1 18 0v4M3 14a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 14a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2z",
  check: "M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM6 11h3m4 0h5M6 15h7m3 0h2",
  repeat: "M3 4v6h6M3.3 10a9 9 0 1 1 .4 5.2",
  hear: "M5 10a7 7 0 1 1 12.6 4.2l-2.7 3.4C13.7 19 14 22 10 22a4 4 0 0 1-4-4M9 10a3 3 0 1 1 5.9.9M9 10v1.5a2 2 0 1 1 1 3.7",
};

export function StepIcon({ step }: { step: keyof typeof steps }) {
  return (
    <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={steps[step]} />
    </svg>
  );
}

/** The same rhythm heard as a single stream, then as four distinct words. */
export function SpeechWave({ separated = false }: { separated?: boolean }) {
  const bars = [3, 8, 15, 11, 6, 14, 23, 16, 8, 3];
  return (
    <svg aria-hidden="true" viewBox="0 0 330 52" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round">
      {[0.7, 1, 0.6, 0.88].map((scale, index) => (
        <g key={index} transform={`translate(${3 + 84 * index} 26) scale(1 ${scale})`}>
          {bars.map((height, i) => <path key={i} d={`M${7 * i} ${-height}v${height * 2}`} />)}
          {!separated && index < 3 && <path d="M70 -8v16M77 -13v26" />}
        </g>
      ))}
    </svg>
  );
}
