import type { ReactNode, SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number };

/** Shared 24px stroke icon frame. Decorative by default: pair with text or an aria-label on the control. */
function Icon({ size = 18, strokeWidth = 2.2, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      viewBox="0 0 24 24"
      width={size}
      {...rest}
    >
      {children}
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return <Icon {...props}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.35-4.35" /></Icon>;
}

export function PlusIcon(props: IconProps) {
  return <Icon strokeWidth={2.5} {...props}><path d="M12 5v14M5 12h14" /></Icon>;
}

export function CheckIcon(props: IconProps) {
  return <Icon strokeWidth={2.5} {...props}><path d="m20 6-11 11-5-5" /></Icon>;
}

export function SoftCheckIcon({ strokeWidth = 3.3, ...props }: IconProps) {
  return <Icon {...props}><path d="M4.6 12.35 9.03 16.54Q9.62 17.12 10.25 16.47L19.45 7.12" strokeWidth={strokeWidth} /></Icon>;
}

export function CloseIcon(props: IconProps) {
  return <Icon {...props}><path d="M6 6l12 12M18 6 6 18" /></Icon>;
}

export function FilterIcon(props: IconProps) {
  return <Icon {...props}><path d="M4 6h16M7 12h10M10 18h4" /></Icon>;
}

export function ProgressIcon(props: IconProps) {
  return <Icon {...props}><path d="M5 20v-5m7 5V10m7 10V4" strokeWidth={3.5} /></Icon>;
}

export function SettingsIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.8} {...props}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Icon strokeWidth={0} {...props}>
      <circle cx="5" cy="12" fill="currentColor" r="1.9" />
      <circle cx="12" cy="12" fill="currentColor" r="1.9" />
      <circle cx="19" cy="12" fill="currentColor" r="1.9" />
    </Icon>
  );
}

export function SpeakerIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.8} {...props}>
      <path d="M3 9h4l5-4v14l-5-4H3zM16 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
    </Icon>
  );
}

export function MutedIcon(props: IconProps) {
  return <Icon strokeWidth={1.8} {...props}><path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6" /></Icon>;
}

export function TextIcon(props: IconProps) {
  return <Icon strokeWidth={1.8} {...props}><path d="M3 5h18M3 10h13M3 15h18M3 20h9" /></Icon>;
}

export function StopIcon(props: IconProps) {
  return <Icon strokeWidth={0} {...props}><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" /></Icon>;
}

export function PauseIcon(props: IconProps) {
  return <Icon strokeWidth={4} strokeLinecap="butt" {...props}><path d="M8 5v14M16 5v14" /></Icon>;
}

export function PlayIcon(props: IconProps) {
  return <Icon strokeWidth={0} {...props}><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.4-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z" fill="currentColor" /></Icon>;
}

export function ArrowUpRightIcon(props: IconProps) {
  return <Icon {...props}><path d="M7 17 17 7M8 7h9v9" /></Icon>;
}

export function ChevronRightIcon(props: IconProps) {
  return <Icon {...props}><path d="m9 6 6 6-6 6" /></Icon>;
}

export function GlobeIcon(props: IconProps) {
  return <Icon strokeWidth={1.8} {...props}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></Icon>;
}

export function ChromeIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.8} {...props}>
      <circle cx="12" cy="12" r="9.5" />
      <circle cx="12" cy="12" r="3.6" />
      <path d="M12 8.4h8.8M8.9 13.8 4.5 6.2M15.1 13.8l-4.4 7.6" />
    </Icon>
  );
}

export function AppearanceIcon(props: IconProps) {
  return <Icon strokeWidth={1.8} {...props}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
  </Icon>;
}

export function ProfileIcon(props: IconProps) {
  return <Icon strokeWidth={1.8} {...props}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20a8.5 6 0 0 1 16 0" />
  </Icon>;
}

export function AppsIcon(props: IconProps) {
  return <Icon strokeWidth={1.8} {...props}>
    <rect x="3" y="3" width="7" height="7" rx="2" />
    <rect x="3" y="14" width="7" height="7" rx="2" />
    <rect x="14" y="14" width="7" height="7" rx="2" />
    <path d="M17.5 3v7M14 6.5h7" />
  </Icon>;
}
