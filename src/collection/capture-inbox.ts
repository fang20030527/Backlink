interface CaptureWaiter {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: ReturnType<typeof setTimeout>;
}

export class CollectionCaptureInbox {
  private readonly waiters = new Map<string, CaptureWaiter>();
  private readonly buffered = new Map<string, unknown>();
  private readonly delivered = new Set<string>();

  begin(sessionId: string): void {
    this.delivered.delete(sessionId);
    this.buffered.delete(sessionId);
  }

  wait(sessionId: string, timeoutMs: number): Promise<unknown> {
    if (this.waiters.has(sessionId)) {
      return Promise.reject(
        new Error(`Capture session already has a waiter: ${sessionId}`),
      );
    }
    this.delivered.delete(sessionId);
    if (this.buffered.has(sessionId)) {
      const value = this.buffered.get(sessionId);
      this.buffered.delete(sessionId);
      this.delivered.add(sessionId);
      return Promise.resolve(value);
    }
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.waiters.delete(sessionId);
        reject(new Error('capture_timeout'));
      }, timeoutMs);
      this.waiters.set(sessionId, { resolve, reject, timeout });
    });
  }

  resolve(sessionId: string, value: unknown): boolean {
    const waiter = this.waiters.get(sessionId);
    if (waiter) {
      clearTimeout(waiter.timeout);
      this.waiters.delete(sessionId);
      this.delivered.add(sessionId);
      waiter.resolve(value);
      return true;
    }
    if (this.delivered.has(sessionId)) return false;
    if (this.buffered.has(sessionId)) return false;
    this.buffered.set(sessionId, value);
    return true;
  }

  reject(sessionId: string, error: Error): boolean {
    const waiter = this.waiters.get(sessionId);
    if (!waiter) return false;
    clearTimeout(waiter.timeout);
    this.waiters.delete(sessionId);
    waiter.reject(error);
    return true;
  }
}
