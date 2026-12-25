import { describe, it, expect, vi, afterEach } from 'vitest';
import { copyToClipboard } from '../clipboard';

function createMockDocument(execResult: boolean | Error) {
  const appended: any[] = [];
  const execCommand = vi.fn(() => {
    if (execResult instanceof Error) throw execResult;
    return execResult;
  });

  const mockDoc = {
    body: {
      appendChild: vi.fn((el: any) => {
        appended.push(el);
        return el;
      }),
      removeChild: vi.fn((el: any) => {
        const idx = appended.indexOf(el);
        if (idx >= 0) appended.splice(idx, 1);
        return el;
      }),
    },
    createElement: vi.fn(() => ({
      value: '',
      style: {},
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    })),
    execCommand,
  };

  return { mockDoc, appended, execCommand };
}

describe('copyToClipboard', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('安全上下文下优先使用 navigator.clipboard.writeText', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', { isSecureContext: true });

    const ok = await copyToClipboard('http://example.com/join/abc123');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('http://example.com/join/abc123');
  });

  it('非安全上下文（如纯 HTTP IP 访问）下 navigator.clipboard 缺失时回退到 execCommand', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { isSecureContext: false });
    const { mockDoc, appended, execCommand } = createMockDocument(true);
    vi.stubGlobal('document', mockDoc);

    const ok = await copyToClipboard('http://8.140.210.90/join/sBfVrhqU');
    expect(ok).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(appended).toHaveLength(0);
  });

  it('Clipboard API 抛错时仍回退到 execCommand', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', { isSecureContext: true });
    const { mockDoc, appended, execCommand } = createMockDocument(true);
    vi.stubGlobal('document', mockDoc);

    const ok = await copyToClipboard('http://example.com/join/xyz');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledOnce();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(appended).toHaveLength(0);
  });

  it('两种方式都失败或抛错时返回 false 且清理 DOM', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { isSecureContext: false });
    const { mockDoc, appended } = createMockDocument(false);
    vi.stubGlobal('document', mockDoc);

    const ok = await copyToClipboard('http://8.140.210.90/join/fail');
    expect(ok).toBe(false);
    expect(appended).toHaveLength(0);
  });
});
