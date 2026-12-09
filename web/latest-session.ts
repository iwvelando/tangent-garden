import { EngineError, type EngineClient } from "./engine-client";

// The request lane of a mode that shows one Go result at a time, such as
// the Apollonian garden and hyperbolic lace: one numerical request at a
// time and at most one unsent intent, which a newer request replaces. Only
// the newest revision may publish; a closed session publishes nothing. The
// worker keeps no geometry, except the one frozen patch a lace motion's
// frame worker moves, and the page keeps only the result it shows.
export class LatestSession<Q, R> {
  private client: EngineClient;
  private revision = 0;
  private busy = false;
  private closed = false;
  // The worker failed or timed out; the next request starts a fresh one.
  private broken = false;
  private next: (() => Promise<void>) | undefined;
  constructor(
    private create: () => EngineClient,
    private call: (client: EngineClient, q: Q) => Promise<R>,
  ) {
    this.client = create();
  }
  update(q: Q, show: (r: R) => void, fail: (e: Error) => void) {
    if (this.closed) return;
    const id = ++this.revision;
    const frozen = structuredClone(q);
    this.next = async () => {
      if (this.broken) {
        this.client = this.create();
        this.broken = false;
      }
      try {
        const r = await this.call(this.client, frozen);
        if (!this.closed && id === this.revision) show(r);
      } catch (e) {
        // A timeout or a failed worker may still be running or be unusable:
        // end it now, and start another for the next request rather than
        // queue behind it. A refusal leaves the worker ready for corrected
        // input.
        if (!this.closed && !(e instanceof EngineError)) {
          this.client.dispose();
          this.broken = true;
        }
        if (!this.closed && id === this.revision) fail(e as Error);
      }
    };
    void this.drain();
  }
  private async drain() {
    if (this.busy || this.closed) return;
    this.busy = true;
    while (this.next && !this.closed) {
      const job = this.next;
      this.next = undefined;
      await job();
    }
    this.busy = false;
  }
  // Settings can return to the shown result without another computation.
  // Drop ownership of active work and any queued intent in that case too.
  invalidate() {
    this.revision++;
    this.next = undefined;
  }
  // Drops the request in hand at once, however long it would have taken:
  // its worker ends with it, and the next request starts another.
  interrupt() {
    this.invalidate();
    if (this.busy) this.client.dispose();
  }
  cancel() {
    this.closed = true;
    this.invalidate();
    this.client.dispose();
  }
}
