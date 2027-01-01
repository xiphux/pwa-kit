/** A push subscription as it is stored: the shape of PushSubscription.toJSON(). */
export interface SubscriptionJson {
  endpoint: string;
  /** Base64url. */
  keys: { p256dh: string; auth: string };
}

/** The app's side of a subscription, which page and worker both need. */
export interface SubscriptionStore {
  /** The server's VAPID public key, base64url, or null if push is not configured. */
  publicKey: () => Promise<string | null>;
  /**
   * Store the subscription. Must be an upsert by endpoint, and reject on
   * failure. `replaces` is the endpoint that this one supersedes, whose row can
   * be deleted.
   */
  save: (
    subscription: SubscriptionJson,
    context: { replaces?: string },
  ) => Promise<void>;
}
