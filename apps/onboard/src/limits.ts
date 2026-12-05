// Fixed-window counters in memory (one API process). A restart resets them: acceptable on testnet, where the
// registry's MAX_AGENTS is the hard cap on what sign-ups can cost.
export class Limiter {
  private hits = new Map<string, number[]>();
  constructor(
    readonly max: number,
    readonly windowMs: number,
  ) {}
  /** true and counted if under the limit; false (not counted) once `max` calls happened in the window. */
  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) this.hits.delete(this.hits.keys().next().value!);
    return true;
  }
}
