import type { ReactElement } from 'react';
// brotea:imports

export type Feature = {
  path: string;
  /** i18n key for the nav label — bricks ship the copy in their i18n/ files. */
  labelKey: string;
  element: ReactElement;
};

// Installed features register here. The CLI wires each entry between the
// anchors below — do not remove the `brotea:` comment markers.
export const features: Feature[] = [
  // brotea:register
];
