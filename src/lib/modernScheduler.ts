/**
 * Modern Task Prioritization & Long-Task Yielding Utilities
 * Aligns with Baseline Prioritized Task Scheduling (`scheduler.postTask`)
 * and `scheduler.yield()` / `setTimeout(..., 0)` fallback patterns.
 */

export type TaskPriority = 'user-blocking' | 'user-visible' | 'background';

export interface PostTaskOptions {
  priority?: TaskPriority;
  delay?: number;
  signal?: AbortSignal;
}

interface NativeScheduler {
  postTask?: <T>(callback: () => T | PromiseLike<T>, options?: PostTaskOptions) => Promise<T>;
  yield?: () => Promise<void>;
}

interface NavigatorWithScheduling extends Navigator {
  scheduling?: {
    isInputPending?: (options?: { includeContinuous?: boolean }) => boolean;
  };
}

function getNativeScheduler(): NativeScheduler | undefined {
  return (globalThis as typeof globalThis & { scheduler?: NativeScheduler }).scheduler;
}

/**
 * Schedules work using native `scheduler.postTask` when available, with a
 * CSP-safe local priority fallback that honors AbortSignal & delay.
 */
export function schedulePrioritizedTask<T>(
  callback: () => T | PromiseLike<T>,
  options: PostTaskOptions = {}
): Promise<T> {
  const nativeScheduler = getNativeScheduler();
  if (typeof nativeScheduler?.postTask === 'function') {
    return nativeScheduler.postTask(callback, options);
  }

  const { priority = 'user-visible', delay = 0, signal } = options;

  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Task aborted', 'AbortError'));
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;
    let settled = false;

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      if (idleId !== null && typeof globalThis.cancelIdleCallback === 'function') {
        globalThis.cancelIdleCallback(idleId);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(signal?.reason ?? new DOMException('Task aborted', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const execute = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        resolve(callback());
      } catch (err) {
        reject(err);
      }
    };

    if (delay > 0) {
      timerId = setTimeout(execute, delay);
      return;
    }

    if (priority === 'user-blocking') {
      queueMicrotask(execute);
      return;
    }

    if (priority === 'background' && typeof globalThis.requestIdleCallback === 'function') {
      idleId = globalThis.requestIdleCallback(execute, { timeout: 1200 });
      return;
    }

    timerId = setTimeout(execute, 0);
  });
}

/**
 * Yields control back to the browser main thread so pending paint / input
 * events can execute cleanly, avoiding >50ms INP stalls.
 */
export function yieldToMain(): Promise<void> {
  const nativeScheduler = getNativeScheduler();
  if (typeof nativeScheduler?.yield === 'function') {
    return nativeScheduler.yield();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Checks whether user input is queued on the main thread (Chromium Scheduling API).
 */
export function isInputPending(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as NavigatorWithScheduling;
  return Boolean(nav.scheduling?.isInputPending?.());
}
