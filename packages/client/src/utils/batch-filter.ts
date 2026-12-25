export interface BatchLike {
  id: string;
  status?: string | null;
  endTime?: string | Date | null;
}

const ENDED_BATCH_STATUSES = new Set(['completed', 'archived', 'ended']);

/**
 * 判断批次是否未结束、可供新增考试选择：
 * 1. 状态不能是 completed / archived / ended；
 * 2. 若设置了 endTime，则结束时间必须晚于当前时间（兼容尚未被调度器自动置为 completed 的草稿/过期批次）。
 */
export function isBatchSelectable(batch: BatchLike, now: Date = new Date()): boolean {
  if (batch.status && ENDED_BATCH_STATUSES.has(batch.status)) {
    return false;
  }
  if (batch.endTime) {
    const endMs = new Date(batch.endTime).getTime();
    if (!Number.isNaN(endMs) && endMs <= now.getTime()) {
      return false;
    }
  }
  return true;
}

/**
 * 过滤出可供考试选择的未结束批次。
 * 编辑已有考试时传入 currentBatchId，保留当前已绑定批次，避免下拉框回显为原始 ID。
 */
export function filterSelectableBatches<T extends BatchLike>(
  batches: T[],
  options?: { currentBatchId?: string | null; now?: Date },
): T[] {
  const now = options?.now ?? new Date();
  const currentId = options?.currentBatchId ?? null;
  return batches.filter((b) => (currentId && b.id === currentId) || isBatchSelectable(b, now));
}
