import type { ObjectiveAnswerValue } from '../types';

/** 选完单选/判断题后自动跳转下一题的视觉确认延迟（ms）：留足看清选中反馈与误点改选的缓冲窗口 */
export const AUTO_ADVANCE_DELAY_MS = 400;

/** 本地偏好存储键（默认开启，考生可在作答区随时关闭） */
export const AUTO_ADVANCE_STORAGE_KEY = 'exam_auto_advance';

/** 支持选后自动跳转下一题的题型：多选题需勾选多项、实操题在右侧表格操作，均不自动跳转 */
export const AUTO_ADVANCE_QUESTION_TYPES = ['single_choice', 'true_false'] as const;

export function canAutoAdvanceQuestionType(type: string): boolean {
  return (AUTO_ADVANCE_QUESTION_TYPES as readonly string[]).includes(type);
}

export interface AutoAdvanceCheckInput {
  enabled: boolean;
  questionType: string;
  value: ObjectiveAnswerValue;
  currentStep: number;
  totalQuestions: number;
  submitting: boolean;
  /** 通过键盘方向键浏览单选选项时，不触发自动跳题（防止浏览途中误切题） */
  viaArrowKey?: boolean;
  /** 考试倒计时已截止时不再触发自动跳题 */
  expired?: boolean;
}

/**
 * 判断本次作答变更是否应触发自动跳转下一题：
 * - 开关开启、非交卷中、未超时、非键盘方向键浏览
 * - 题型为单选或判断（不含多选、实操）
 * - 选中了非空白选项
 * - 当前不是最后一题（最后一题不越界、绝不自动交卷）
 */
export function shouldAutoAdvance(input: AutoAdvanceCheckInput): boolean {
  if (!input.enabled || input.submitting || input.expired || input.viaArrowKey) return false;
  if (!canAutoAdvanceQuestionType(input.questionType)) return false;
  if (typeof input.value !== 'string' || input.value.trim().length === 0) return false;
  if (!Number.isInteger(input.currentStep) || !Number.isInteger(input.totalQuestions)) return false;
  if (input.currentStep < 0 || input.currentStep >= input.totalQuestions - 1) return false;
  return true;
}

export interface AutoAdvanceResolveInput {
  enabled: boolean;
  submitting: boolean;
  expired: boolean;
  fromStep: number;
  originQuestionId: string;
  currentStep: number;
  questionIds: readonly string[];
}

/**
 * 延迟定时器真正触发时的二次校验：确认期间未关开关、未交卷、未超时、未手动切题，
 * 且题序仍然匹配原题；校验通过返回目标下标，否则返回 null 放弃跳转。
 */
export function resolveAutoAdvanceTarget(input: AutoAdvanceResolveInput): number | null {
  if (!input.enabled || input.submitting || input.expired) return null;
  if (!Number.isInteger(input.fromStep) || input.currentStep !== input.fromStep) return null;
  if (input.fromStep < 0 || input.fromStep + 1 >= input.questionIds.length) return null;
  if (input.questionIds[input.fromStep] !== input.originQuestionId) return null;
  return input.fromStep + 1;
}

/** 读取自动下一题偏好（默认开启；隐私模式或 SSR 下 localStorage 异常时安全回退 true） */
export function readAutoAdvancePreference(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_ADVANCE_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

/** 持久化自动下一题偏好（存储异常时静默降级，不影响答题） */
export function writeAutoAdvancePreference(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // 隐私模式 / 配额满时忽略
  }
}

export interface AutoAdvanceScheduler {
  schedule: (task: () => void) => void;
  cancel: () => void;
  isPending: () => boolean;
}

/**
 * 封装延迟跳转定时器：
 * - 重复 schedule 自动重置倒计时（防快速改选提前跳转）
 * - 任意切题 / 关开关 / 交卷 / 切后台 / 卸载调用 cancel 即可彻底取消
 */
export function createAutoAdvanceScheduler(
  delayMs: number = AUTO_ADVANCE_DELAY_MS,
): AutoAdvanceScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (task: () => void) => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      task();
    }, delayMs);
  };

  const isPending = () => timer !== null;

  return { schedule, cancel, isPending };
}
