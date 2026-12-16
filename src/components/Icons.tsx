import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function Icon({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function ReticleIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M10 22V14a4 4 0 0 1 4-4h8" />
      <path d="M42 10h8a4 4 0 0 1 4 4v8" />
      <path d="M54 42v8a4 4 0 0 1-4 4h-8" />
      <path d="M22 54h-8a4 4 0 0 1-4-4v-8" />
      <circle cx="32" cy="32" r="11" opacity="0.55" />
      <circle cx="32" cy="32" r="2.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Upright enemy figure shown in the camera view instead of a reticle card. */
export function EnemyIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 64 96" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M24 13c0-6 3.5-10 8-10s8 4 8 10v3c0 5-3.5 9-8 9s-8-4-8-9v-3Z" />
      <rect x="21" y="10" width="22" height="4" rx="2" />
      <rect x="27" y="15" width="10" height="3.2" rx="1.6" fill="#071006" opacity="0.8" />
      <rect x="29" y="24" width="6" height="4" />
      <path d="M19 32c0-3 2.5-5.5 6-5.5h14c3.5 0 6 2.5 6 5.5l2 20c0 3-2.5 5.5-6 5.5H23c-3.5 0-6-2.5-6-5.5l2-20Z" />
      <path d="M14 31c-3 1-5 4-5 8l2 15c.3 2 2 3.5 4 3.5h3l-.5-7 1-16-4.5-3.5Z" />
      <path d="M50 31c3 1 5 4 5 8l-2 15c-.3 2-2 3.5-4 3.5h-3l.5-7-1-16 4.5-3.5Z" />
      <path d="M6 49h36l8-6 4 1-4 6-2 5h-6l1-4H6v-2Z" fill="#0b1412" opacity="0.85" />
      <path d="M23 56h8l1 18-2 16h-8l-1-16 2-18Z" />
      <path d="M33 56h8l2 18-1 16h-8l-2-16 1-18Z" />
      <path d="M21 86h10l1 6H20l1-6Z" />
      <path d="M33 86h10l2 6H33l0-6Z" />
    </svg>
  );
}

export function CrosshairIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="6.5" opacity="0.75" />
      <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function ShareIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 15V4" />
      <path d="m8 8 4-4 4 4" />
      <path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
    </Icon>
  );
}

export function ExitIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" />
      <path d="M14 8l4 4-4 4" />
      <path d="M18 12H9" />
    </Icon>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 21s6.5-5.5 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.5 12 21 12 21Z" />
      <circle cx="12" cy="10" r="2.4" />
    </Icon>
  );
}

export function CompassIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </Icon>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </Icon>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M20 11a8 8 0 0 0-14.3-4.3L4 9" />
      <path d="M4 4v5h5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.3L20 15" />
      <path d="M20 20v-5h-5" />
    </Icon>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V8a4 4 0 0 1 8 0v2" />
    </Icon>
  );
}

export function FullscreenIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </Icon>
  );
}

export function FullscreenExitIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </Icon>
  );
}

export function SoundOnIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="M16.5 8.5a5 5 0 0 1 0 7" />
      <path d="M19 6a8.5 8.5 0 0 1 0 12" />
    </Icon>
  );
}

export function SoundOffIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="m17 9 5 6M22 9l-5 6" />
    </Icon>
  );
}

export function GunIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 8h15l2 3v2h-6l-1 2v4h-3v-4l-2-2H3V8Z" />
      <path d="M8 13h3" />
    </Icon>
  );
}

export function ScopeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" opacity="0.55" />
      <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function CashIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9.5v5M18 9.5v5" opacity="0.6" />
    </Icon>
  );
}

export function AmmoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7 21V9l2-5 2 5v12H7ZM14 21V9l2-5 2 5v12h-4Z" />
      <path d="M4 21h5M11 21h5" />
    </Icon>
  );
}

export function BagIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 9h14l-1 11H6L5 9Z" />
      <path d="M9 9V7a3 3 0 0 1 6 0v2" />
    </Icon>
  );
}

export function CrateIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="7" width="17" height="13" rx="2" />
      <path d="M3.5 11.5h17M10 7v13" />
      <path d="M6.5 4.5h11" opacity="0.6" />
    </Icon>
  );
}

export function StarIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9L12 2.5Z" />
    </svg>
  );
}
