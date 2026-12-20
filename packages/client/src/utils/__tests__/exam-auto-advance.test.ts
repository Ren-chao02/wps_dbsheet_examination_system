import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AUTO_ADVANCE_DELAY_MS,
  AUTO_ADVANCE_STORAGE_KEY,
  canAutoAdvanceQuestionType,
  createAutoAdvanceScheduler,
  readAutoAdvancePreference,
  resolveAutoAdvanceTarget,
  shouldAutoAdvance,
  writeAutoAdvancePreference,
} from '../exam-auto-advance';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
}

describe('canAutoAdvanceQuestionType', () => {
  it('仅单选题和判断题支持自动跳题', () => {
    expect(canAutoAdvanceQuestionType('single_choice')).toBe(true);
    expect(canAutoAdvanceQuestionType('true_false')).toBe(true);
  });

  it('多选题、实操题与未知题型不支持自动跳题', () => {
    expect(canAutoAdvanceQuestionType('multiple_choice')).toBe(false);
    expect(canAutoAdvanceQuestionType('create_table')).toBe(false);
    expect(canAutoAdvanceQuestionType('add_field')).toBe(false);
    expect(canAutoAdvanceQuestionType('config_view')).toBe(false);
    expect(canAutoAdvanceQuestionType('create_form')).toBe(false);
    expect(canAutoAdvanceQuestionType('comprehensive')).toBe(false);
    expect(canAutoAdvanceQuestionType('')).toBe(false);
    expect(canAutoAdvanceQuestionType('unknown_type')).toBe(false);
  });
});

describe('shouldAutoAdvance', () => {
  const base = {
    enabled: true,
    questionType: 'single_choice',
    value: 'A' as string | string[] | null,
    currentStep: 0,
    totalQuestions: 5,
    submitting: false,
    viaArrowKey: false,
    expired: false,
  };

  it('单选/判断选中有效选项且非最后一题 → 允许自动跳转', () => {
    expect(shouldAutoAdvance(base)).toBe(true);
    expect(shouldAutoAdvance({ ...base, questionType: 'true_false', value: 'B', currentStep: 3 })).toBe(true);
  });

  it('多选题或数组形态值 → 绝不自动跳转', () => {
    expect(shouldAutoAdvance({ ...base, questionType: 'multiple_choice', value: ['A'] })).toBe(false);
    expect(shouldAutoAdvance({ ...base, questionType: 'multiple_choice', value: ['A', 'B'] })).toBe(false);
    expect(shouldAutoAdvance({ ...base, questionType: 'single_choice', value: ['A'] })).toBe(false);
  });

  it('键盘方向键浏览单选选项 → 抑制自动跳转', () => {
    expect(shouldAutoAdvance({ ...base, viaArrowKey: true })).toBe(false);
  });

  it('开关关闭、正在交卷或考试已截止 → 不自动跳转', () => {
    expect(shouldAutoAdvance({ ...base, enabled: false })).toBe(false);
    expect(shouldAutoAdvance({ ...base, submitting: true })).toBe(false);
    expect(shouldAutoAdvance({ ...base, expired: true })).toBe(false);
  });

  it('选项值为 null、空串或纯空白 → 不自动跳转', () => {
    expect(shouldAutoAdvance({ ...base, value: null })).toBe(false);
    expect(shouldAutoAdvance({ ...base, value: '' })).toBe(false);
    expect(shouldAutoAdvance({ ...base, value: '   ' })).toBe(false);
  });

  it('最后一题、题量不足、NaN/非整数或下标非法 → 不自动跳转', () => {
    expect(shouldAutoAdvance({ ...base, currentStep: 4, totalQuestions: 5 })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: 0, totalQuestions: 1 })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: 0, totalQuestions: 0 })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: -1, totalQuestions: 5 })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: Number.NaN, totalQuestions: 5 })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: 0, totalQuestions: Number.NaN })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: 1.5, totalQuestions: 5 })).toBe(false);
    expect(shouldAutoAdvance({ ...base, currentStep: 0, totalQuestions: Number.POSITIVE_INFINITY })).toBe(false);
  });
});

describe('resolveAutoAdvanceTarget（延迟到期时的二次守卫）', () => {
  const base = {
    enabled: true,
    submitting: false,
    expired: false,
    fromStep: 1,
    originQuestionId: 'q2',
    currentStep: 1,
    questionIds: ['q1', 'q2', 'q3'],
  };

  it('所有条件仍匹配 → 返回下一题下标', () => {
    expect(resolveAutoAdvanceTarget(base)).toBe(2);
  });

  it('延迟期间考生手动切题或题序变化 → 返回 null 放弃跳转', () => {
    expect(resolveAutoAdvanceTarget({ ...base, currentStep: 0 })).toBeNull();
    expect(resolveAutoAdvanceTarget({ ...base, originQuestionId: 'q-other' })).toBeNull();
    expect(resolveAutoAdvanceTarget({ ...base, questionIds: ['q1', 'q2'] })).toBeNull();
  });

  it('延迟期间关闭开关、进入交卷或到点超时 → 返回 null 放弃跳转', () => {
    expect(resolveAutoAdvanceTarget({ ...base, enabled: false })).toBeNull();
    expect(resolveAutoAdvanceTarget({ ...base, submitting: true })).toBeNull();
    expect(resolveAutoAdvanceTarget({ ...base, expired: true })).toBeNull();
  });
});

describe('readAutoAdvancePreference / writeAutoAdvancePreference', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('默认开启，读写持久化一致', () => {
    expect(readAutoAdvancePreference()).toBe(true);
    writeAutoAdvancePreference(false);
    expect(localStorage.getItem(AUTO_ADVANCE_STORAGE_KEY)).toBe('false');
    expect(readAutoAdvancePreference()).toBe(false);
    writeAutoAdvancePreference(true);
    expect(readAutoAdvancePreference()).toBe(true);
  });

  it('兼容旧值 "0" 为关闭，未知/非标存储值安全回退开启', () => {
    localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, '0');
    expect(readAutoAdvancePreference()).toBe(false);
    localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, '1');
    expect(readAutoAdvancePreference()).toBe(true);
    localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, 'garbage');
    expect(readAutoAdvancePreference()).toBe(true);
  });

  it('隐私模式抛错或 Node/SSR 无 localStorage 时安全回退且不崩溃', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    expect(readAutoAdvancePreference()).toBe(true);
    expect(() => writeAutoAdvancePreference(false)).not.toThrow();

    vi.stubGlobal('localStorage', undefined);
    expect(readAutoAdvancePreference()).toBe(true);
    expect(() => writeAutoAdvancePreference(true)).not.toThrow();
  });
});

describe('createAutoAdvanceScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('默认使用 AUTO_ADVANCE_DELAY_MS，到达延迟后执行，提前不执行', () => {
    const scheduler = createAutoAdvanceScheduler();
    const fn = vi.fn();

    scheduler.schedule(fn);
    expect(scheduler.isPending()).toBe(true);

    vi.advanceTimersByTime(AUTO_ADVANCE_DELAY_MS - 1);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(scheduler.isPending()).toBe(false);
  });

  it('延迟期内快速改选会重置倒计时，旧任务被取消只执行最新任务', () => {
    const scheduler = createAutoAdvanceScheduler(400);
    const first = vi.fn();
    const second = vi.fn();

    scheduler.schedule(first);
    vi.advanceTimersByTime(250);
    scheduler.schedule(second);

    vi.advanceTimersByTime(250);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();

    vi.advanceTimersByTime(150);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('cancel 幂等且可复用；任务内抛错时 isPending 已正确清零', () => {
    const scheduler = createAutoAdvanceScheduler(400);
    expect(() => scheduler.cancel()).not.toThrow();

    const first = vi.fn();
    scheduler.schedule(first);
    scheduler.cancel();
    scheduler.cancel();
    expect(scheduler.isPending()).toBe(false);
    vi.advanceTimersByTime(500);
    expect(first).not.toHaveBeenCalled();

    // 取消后重新调度仍正常工作
    const second = vi.fn();
    scheduler.schedule(second);
    vi.advanceTimersByTime(400);
    expect(second).toHaveBeenCalledTimes(1);

    // 回调抛错前 timer 已置空，isPending 不会卡死为 true
    scheduler.schedule(() => {
      throw new Error('boom');
    });
    expect(() => vi.advanceTimersByTime(400)).toThrow('boom');
    expect(scheduler.isPending()).toBe(false);
  });
});
