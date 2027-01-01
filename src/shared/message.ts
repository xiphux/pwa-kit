/**
 * The default format of a push message. Fields are only ever added, because a
 * device's worker can be older than the server.
 */
export interface PushMessage {
  title: string;
  body?: string;
  /** Replaces a notification with the same tag. */
  tag?: string;
  /** Same-origin path that a tap opens. */
  url?: string;
}
