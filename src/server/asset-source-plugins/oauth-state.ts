interface StartedAuthorization {
  connectionMode?: import("@/server/asset-sources/longbridge-connection").LongbridgeConnectionMode;
  codeVerifier: string;
  redirectUri: string;
  reauthorization?: {
    sourceId: string;
    expectedAccountId: string;
  };
  expiresAt: number;
}

const START_TTL_MS = 10 * 60_000;

/** OAuth PKCE 临时态只在服务端内存中存活。 */
export class LongbridgeOAuthState {
  private readonly starts = new Map<string, StartedAuthorization>();
  private readonly startTimers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly now: () => number) {}

  private clearStart(state: string): void {
    this.starts.delete(state);
    const timer = this.startTimers.get(state);
    if (timer) clearTimeout(timer);
    this.startTimers.delete(state);
  }

  rememberStart(
    state: string,
    value: Omit<StartedAuthorization, "expiresAt">,
  ): void {
    this.clearStart(state);
    const expiresAt = this.now() + START_TTL_MS;
    this.starts.set(state, { ...value, expiresAt });
    const timer = setTimeout(() => this.clearStart(state), START_TTL_MS);
    timer.unref();
    this.startTimers.set(state, timer);
  }

  consumeStart(state: string): StartedAuthorization | null {
    const value = this.starts.get(state) ?? null;
    this.clearStart(state);
    return value && value.expiresAt >= this.now() ? value : null;
  }

}
