import type { ReactElement } from 'react';
// brotea:imports

export type Feature = {
  path: string;
  /** i18n key for the nav label — bricks ship the copy in their i18n/ files. */
  labelKey: string;
  element: ReactElement;
  /**
   * Routable but not a destination: OAuth callbacks and the like need a route
   * and must never appear in the navigation.
   */
  hidden?: boolean;
};

// Installed features register here. The CLI wires each entry between the
// anchors below — do not remove the `brotea:` comment markers.
export const features: Feature[] = [
  // brotea:register
];
