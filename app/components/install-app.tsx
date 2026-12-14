import { ArrowUpRightIcon, CheckIcon } from "./ui";

function PhoneIllustration() {
  return (
    <svg aria-hidden="true" viewBox="0 0 52 54" width="44" height="46" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <g transform="rotate(-10 25 27)" stroke="#242322">
        <rect x="12" y="6" width="26" height="43" rx="6" fill="#242322" />
        <rect x="14" y="5" width="26" height="42" rx="6" fill="#fff6e8" />
        <path d="M24 9h6m-6 34h6" />
        <path stroke="#ef4936" strokeWidth="2.6" d="M20 24.5v3m3.5-6.5v10M27 17v18m3.5-12v6M34 24v4" />
      </g>
      <path fill="var(--ink)" d="M43 0q1 7 7 7-6 1-7 7-1-6-7-7 6-1 7-7Z" />
      <path stroke="var(--play)" d="M5 22l-3-3m3 9-4 1m42 5 4-2m-4 8 4 2" />
    </svg>
  );
}

export function InstallApp() {
  return (
    <button className="install-app" type="button" data-install aria-labelledby="install-action" aria-describedby="install-app-name">
      <PhoneIllustration />
      <span>
        <strong id="install-app-name">Unmumble app</strong>
        <span id="install-action">
          <span data-platform="android">Install on Android</span>
          <span data-platform="ios">Add to Home Screen</span>
          <ArrowUpRightIcon size={16} />
          <span className="install-complete">Installed <CheckIcon size={15} /></span>
        </span>
      </span>
    </button>
  );
}

export function InstallSettings() {
  return (
    <div className="settings-line install-settings">
      <InstallApp />
    </div>
  );
}
