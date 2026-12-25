import { describe, it, expect } from 'vitest';
import { isBatchSelectable, filterSelectableBatches } from '../batch-filter';

describe('batch-filter', () => {
  const now = new Date('2026-12-25T10:00:00.000Z');

  it('未到结束时间的 draft / active 批次可选', () => {
    expect(isBatchSelectable({ id: '1', status: 'draft', endTime: '2027-01-10T00:00:00Z' }, now)).toBe(true);
    expect(isBatchSelectable({ id: '2', status: 'active', endTime: '2026-12-25T10:00:01Z' }, now)).toBe(true);
    expect(isBatchSelectable({ id: '3', status: 'draft', endTime: null }, now)).toBe(true);
  });

  it('已结束（completed / archived）或 endTime 已过的批次不可选', () => {
    expect(isBatchSelectable({ id: '1', status: 'completed', endTime: '2027-01-10T00:00:00Z' }, now)).toBe(false);
    expect(isBatchSelectable({ id: '2', status: 'archived', endTime: '2027-01-10T00:00:00Z' }, now)).toBe(false);
    expect(isBatchSelectable({ id: '3', status: 'draft', endTime: '2026-11-15T00:00:00Z' }, now)).toBe(false);
    expect(isBatchSelectable({ id: '4', status: 'active', endTime: '2026-12-25T10:00:00.000Z' }, now)).toBe(false);
  });

  it('filterSelectableBatches 默认过滤全部已结束批次', () => {
    const list = [
      { id: 'future', status: 'active', endTime: '2027-03-01T00:00:00Z' },
      { id: 'expired-draft', status: 'draft', endTime: '2026-11-15T00:00:00Z' },
      { id: 'done', status: 'completed', endTime: '2026-12-01T00:00:00Z' },
      { id: 'arch', status: 'archived', endTime: '2027-05-01T00:00:00Z' },
    ];
    expect(filterSelectableBatches(list, { now }).map(b => b.id)).toEqual(['future']);
  });

  it('编辑已有考试时保留当前已绑定批次（即使已结束）', () => {
    const list = [
      { id: 'future', status: 'active', endTime: '2027-03-01T00:00:00Z' },
      { id: 'old-bound', status: 'completed', endTime: '2026-11-15T00:00:00Z' },
      { id: 'other-ended', status: 'draft', endTime: '2026-11-15T00:00:00Z' },
    ];
    expect(
      filterSelectableBatches(list, { now, currentBatchId: 'old-bound' }).map(b => b.id),
    ).toEqual(['future', 'old-bound']);
  });
});
