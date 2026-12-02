import type { SVGProps } from 'react';

const paths = {
  brew: 'M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V9Zm11 1h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M11 2v4M14 3v3',
  beans: 'M12 3c-4 0-6.5 3.8-6.5 8.5S8 20 12 20s6.5-3.8 6.5-8.5S16 3 12 3Zm0 1c-1.6 3.4 1.6 6.6 0 15',
  machines: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-8 3.5-3.5M12 3v2M4 13H2m20 0h-2M6.3 7.3 5 6m12.7 1.3L19 6',
  history: 'M4 19h16M6 16l4-5 3 3 5-7',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4V8Zm8 9a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  plus: 'M12 5v14M5 12h14',
  chevron: 'm9 6 6 6-6 6',
  back: 'm15 6-6 6 6 6',
  check: 'm5 12 5 5 9-10',
  alert: 'M12 4 2.5 20h19L12 4Zm0 6v4m0 3v.5',
  cloud: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z',
  cloudOff: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18ZM3 3l18 18',
  sync: 'M20 11a8 8 0 0 0-14.6-4M4 4v4h4m-4 5a8 8 0 0 0 14.6 4M20 20v-4h-4',
  pencil: 'M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4',
  image: 'M4 5h16v14H4V5Zm0 11 5-5 4 4 2-2 5 5M15 9.5a1 1 0 1 0 0-.01',
  trash: 'M5 7h14M10 7V4h4v3m-7 0 1 13h8l1-13',
  key: 'M15 13a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm-3.2-1.3L4 19.5V21h3v-2h2v-2h2l1.6-1.6M16.5 8.5h.01',
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 24, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={paths[name]} />
    </svg>
  );
}
