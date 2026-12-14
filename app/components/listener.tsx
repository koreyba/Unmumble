/** A small two-ink illustration, with the surrounding accents following the page theme. */
export function Listener() {
  const ink = "#242322";
  const cream = "#fff6e8";
  const red = "#fc513b";
  return (
    <svg aria-hidden="true" className="home-listener" viewBox="0 0 490 392" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g stroke="var(--play)" strokeWidth="5">
        <path d="M14 153v6m12-21v36m12-51v66m12-49v32m12-69v106m12-84v62m12-46v30m12-22v14" />
        <path d="M380 113v8m12-27v46m12-55v64m12-46v28m12-59v90m12-64v38m12-29v20m12-15v10" />
      </g>
      <g fill="var(--ink)">
        <path d="M106 36q1 23 19 24-19 2-23 23-1-21-19-23 18-3 23-24ZM420 199q2 17 16 19-16 2-18 17-1-15-16-18 15-1 18-18Z"/>
        <circle cx="127" cy="38" r="3" /><circle cx="65" cy="261" r="4" />
      </g>
      <g stroke="var(--ink)" strokeWidth="3.2">
        <path d="m88 239 14-17m-11 27 23-6M365 52l9-15m4 26 19-8" />
      </g>

      {/* A loose bob, turned towards the sound. */}
      <g transform="rotate(10 242 164)" stroke={ink} strokeWidth="3.2">
        <path fill={ink} d="M156 82C178 25 268 21 318 68c36 34 31 66 44 97 10 23 41 25 44 55 2 17-7 32-19 38 11 28-23 47-51 37-29 30-102 5-113-25-57 18-102-11-89-47-22-9-24-41-6-58 17-17 10-56 28-83Z"/>
        <path d="M329 76c45 50 12 103 83 116m-50 67c26 24 52 13 59-4"/>
        <path d="M315 99c21 34 6 69 44 89 19 10 27 28 16 44m-58-45c4 22 17 34 32 41m31-10c-1 21-24 32-39 21" stroke="#fff9ee" strokeWidth="2.4" />
        <path fill={cream} d="M211 231c-20 11-45 18-56 6-8-9-6-28-13-41-4-7-21-4-23-13-2-8 15-16 21-31 6-14 3-44 21-68l75-23 58 86-17 65c0 26 7 42 23 60-7 30-68 48-104 21 13-27 19-45 15-62Z" />
        <path fill={ink} d="M211 231q22-10 33-27-4 24-34 47Z"/>
        <path fill={ink} d="M139 119c-17 2-24-13-17-25 5-8 14-10 21-10-12-29 11-48 38-42 9-26 60-23 80 7l37 56-52 60c-16-5-27-30-21-50-19 11-49-5-45-28-9 24-27 32-41 32Z"/>
        <path d="M126 81c-12-21 7-44 27-43m23 32c-2 17-17 28-29 25" strokeWidth="2.6" />
        <path d="M174 70q-5 24-28 25M154 65q3-12 17-13m26 25c-1 14 9 23 18 24" stroke={cream} strokeWidth="2.3" />
        <path d="M155 134q12-12 26-4" strokeWidth="6"/>
        <path d="M153 153q14 11 31-2m-30 2-5-6m12 9-4-6" strokeWidth="3.7"/>
        <ellipse fill="#ffb59d" stroke="none" cx="187" cy="178" rx="18" ry="11" />
        <path d="M148 207q18 5 28-10"/>
        <path d="m187 173-3 6m12-6-4 7m-13-6-2 4" stroke="#f6755e" strokeWidth="2" />

        {/* Headband and cushions. */}
        <path fill={red} d="M165 51c18-28 62-40 98-18 29 18 40 56 41 101l-27 1c1-44-11-80-32-94-24-16-54-7-80 10Z"/>
        <path d="M236 29c32 1 54 44 54 90" stroke={cream} strokeWidth="2.4" />
        <path fill={ink} d="M273 110c-25-4-43 13-46 43-3 33 11 58 37 61l18 1 13-100Z" />
        <rect x="235" y="115" width="72" height="96" rx="34" fill={cream} />
        <rect x="247" y="110" width="77" height="105" rx="37" fill={red} />
        <path d="M262 140q4-14 18-16" stroke={cream} strokeWidth="3"/>
        <path d="M270 162v5m8-14v23m8-30v37m8-29v20m8-13v5" stroke={cream} strokeWidth="4"/>
        <path d="M286 215c-8 48 32 65 67 65" stroke={ink} strokeWidth="4"/>
      </g>

      {/* Striped shirt and looping headphone cable. */}
      <path d="M187 247q35 32 85-2l18 20q98-1 129 83-73 26-192 21-87-4-149-31 22-76 97-76Z" fill={cream} stroke={ink} strokeWidth="3.3" />
      <path d="M176 261c22 19 73 35 114 4l-17-22q-41 29-85 2Z" fill={red} stroke={ink} strokeWidth="3.3"/>
      <g stroke={ink} strokeWidth="9">
        <path d="M131 280q98 35 226 3M103 304q134 38 289 6M90 328q142 42 319 10" />
      </g>
      <g stroke={ink} strokeWidth="3">
        <path d="M137 317q-8 13-11 34m212-42q19 29 20 53" />
      </g>
      <path d="M278 221c-7 30 9 40 38 51 59 22 111 27 121 8 10-19-32-23-26 1 7 26 54 30 66 1" stroke={red} strokeWidth="4.8"/>
    </svg>
  );
}
