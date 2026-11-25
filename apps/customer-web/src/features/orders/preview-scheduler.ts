export interface PreviewSchedulerOptions<TInput, TResult> {
  delay: number;
  run: (input: TInput) => Promise<TResult>;
  onLoading: () => void;
  onResult: (result: TResult) => void;
  onError: () => void;
}

export interface PreviewScheduler<TInput> {
  schedule: (input: TInput) => void;
  cancel: () => void;
}

/**
 * Debounces preview requests and drops stale responses. Every schedule or
 * cancel bumps a generation; only the newest generation may deliver a result.
 */
export function createPreviewScheduler<TInput, TResult>({
  delay,
  run,
  onLoading,
  onResult,
  onError,
}: PreviewSchedulerOptions<TInput, TResult>): PreviewScheduler<TInput> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  function cancel() {
    generation += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return {
    schedule(input) {
      const current = ++generation;
      onLoading();
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void run(input)
          .then((result) => {
            if (current === generation) onResult(result);
          })
          .catch(() => {
            if (current === generation) onError();
          });
      }, delay);
    },
    cancel,
  };
}
