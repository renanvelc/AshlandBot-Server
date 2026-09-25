const DEFAULT_TTL_MS = 60_000;
const DEFAULT_MAX_ENTRIES = 1_000;

export class MemberExitSuppression {
  private readonly entries = new Map<string, number>();

  constructor(
    private readonly ttlMs = DEFAULT_TTL_MS,
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
    private readonly now: () => number = Date.now,
  ) {}

  mark(guildId: string, userId: string): void {
    this.prune();
    const key = this.key(guildId, userId);
    this.entries.delete(key);

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }

    this.entries.set(key, this.now() + this.ttlMs);
  }

  consume(guildId: string, userId: string): boolean {
    this.prune();
    return this.entries.delete(this.key(guildId, userId));
  }

  clear(guildId: string, userId: string): void {
    this.entries.delete(this.key(guildId, userId));
  }

  get size(): number {
    this.prune();
    return this.entries.size;
  }

  private prune(): void {
    const now = this.now();
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= now) this.entries.delete(key);
    }
  }

  private key(guildId: string, userId: string): string {
    return `${guildId}:${userId}`;
  }
}

export const accountAgeExitSuppressions = new MemberExitSuppression();
