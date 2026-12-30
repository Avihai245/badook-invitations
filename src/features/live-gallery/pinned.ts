/** A video of the hosts that plays from Google Drive at the top of the feed (gallery_pinned_videos). */
export interface PinnedVideo {
  id: string;
  /** the Drive file's id: the addresses below are built from it, never taken from data */
  file: string;
  title: string;
}

/** at the top of one feed */
export const PINNED_MAX = 3;

const DRIVE_ID = /^[A-Za-z0-9_-]{20,100}$/;

export const isDriveId = (v: unknown): v is string => typeof v === 'string' && DRIVE_ID.test(v);

/** The player that plays inside the page; `autoplay` only where the browser lets a tap start it. */
export const drivePlayer = (file: string, autoplay: boolean) =>
  `https://drive.google.com/file/d/${file}/preview${autoplay ? '?autoplay=1' : ''}`;
export const drivePage = (file: string) => `https://drive.google.com/file/d/${file}/view`;
export const driveStill = (file: string) => `https://drive.google.com/thumbnail?id=${file}&sz=w1000`;
