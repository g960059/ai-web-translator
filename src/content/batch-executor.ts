export interface BatchExecutionPlan<TBatch> {
  concurrency: number;
  batches: TBatch[];
}

export interface BatchExecutorState {
  processedJobs: number;
}

export interface BatchExecutorOptions<TBatch> {
  plans: BatchExecutionPlan<TBatch>[];
  processedJobs: number;
  throwIfCancelled: () => void;
  processBatch: (batch: TBatch, state: BatchExecutorState) => Promise<void>;
  onBatchFailure?: (batch: TBatch, error: unknown) => void;
}

export class BatchExecutor<TBatch> {
  async run(options: BatchExecutorOptions<TBatch>): Promise<number> {
    const state: BatchExecutorState = {
      processedJobs: options.processedJobs,
    };
    let failure: unknown = null;

    const executePlan = async (plan: BatchExecutionPlan<TBatch>): Promise<void> => {
      if (plan.batches.length === 0) {
        return;
      }

      const workerCount = Math.min(plan.concurrency, plan.batches.length);
      let nextBatchIndex = 0;

      const runWorker = async (): Promise<void> => {
        while (nextBatchIndex < plan.batches.length && !failure) {
          options.throwIfCancelled();
          const batch = plan.batches[nextBatchIndex++];
          try {
            await options.processBatch(batch, state);
          } catch (error) {
            options.onBatchFailure?.(batch, error);
            failure = error;
            return;
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    };

    for (const plan of options.plans) {
      if (failure || plan.batches.length === 0) {
        continue;
      }
      await executePlan(plan);
    }

    if (failure) {
      throw failure;
    }

    options.throwIfCancelled();
    return state.processedJobs;
  }
}
