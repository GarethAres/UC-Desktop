/** Shared cooperative poller that queues manual refreshes instead of dropping them while in flight. */
export interface Poller {
  trigger(): void;
  stop(): void;
}

export function startPoller(
  run: () => Promise<void>,
  nextDelay: () => number,
): Poller {
  let disposed = false;
  let running = false;
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function tick() {
    if (disposed) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    pending = false;
    try {
      await run();
    } finally {
      running = false;
      if (!disposed) {
        if (pending) {
          pending = false;
          void tick();
        } else {
          timer = setTimeout(tick, nextDelay());
        }
      }
    }
  }

  void tick();
  return {
    trigger() {
      if (disposed) return;
      clearTimeout(timer);
      void tick();
    },
    stop() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}
