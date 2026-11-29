import { describe, expect, it } from 'vitest';
import { BROWSER_ERROR_CODES, BROWSER_ERROR_RETRYABLE, browserToolCallInfo, isBrowserErrorCode } from './browser.ts';
import { BROWSER_HOST_RESULT_SCHEMAS, BROWSER_PARAM_SCHEMAS } from './browser-schemas.ts';

describe('browserToolCallInfo', () => {
  it('从工具名与参数里取出动作、地址与标签；不是浏览器工具的不认', () => {
    expect(browserToolCallInfo('browser_read', { url: ' https://example.com/ ' })).toEqual({ type: 'browser', op: 'read', url: 'https://example.com/' });
    expect(browserToolCallInfo('browser_read', { urls: ['https://a.example/', 'https://b.example/'] })).toEqual({ type: 'browser', op: 'read', url: 'https://a.example/' });
    expect(browserToolCallInfo('browser_snapshot', { tab: 'web_1' })).toEqual({ type: 'browser', op: 'snapshot', tab: 'web_1' });
    expect(browserToolCallInfo('browser_tabs', null)).toEqual({ type: 'browser', op: 'tabs' });
    expect(browserToolCallInfo('project_list', {})).toBeUndefined();
    expect(browserToolCallInfo('mcp__baocut__browser_read', {})).toBeUndefined();
  });
});

describe('浏览器错误码', () => {
  it('可重试的只有暂时的：没宿主、点不了、截不到图、超时', () => {
    expect(BROWSER_ERROR_CODES.filter((code) => BROWSER_ERROR_RETRYABLE[code]).sort()).toEqual(
      ['BROWSER_NOT_ACTIONABLE', 'BROWSER_NO_HOST', 'BROWSER_SCREENSHOT_NO_FRAME', 'BROWSER_TIMEOUT'].sort(),
    );
    expect(isBrowserErrorCode('BROWSER_DISABLED')).toBe(true);
    expect(isBrowserErrorCode('BROWSER_FAILED')).toBe(true);
    expect(BROWSER_ERROR_RETRYABLE.BROWSER_FAILED).toBe(false);
    expect(isBrowserErrorCode('NOT_FOUND')).toBe(false);
  });
});

describe('宿主通道的形状', () => {
  it('respond 要么带结果要么带错误，不能都带也不能都不带', () => {
    const schema = BROWSER_PARAM_SCHEMAS['browserHost.respond'];
    expect(schema.safeParse({ id: 'breq_1', result: {} }).success).toBe(true);
    expect(schema.safeParse({ id: 'breq_1', error: { code: 'BROWSER_TIMEOUT', message: 'slow' } }).success).toBe(true);
    expect(schema.safeParse({ id: 'breq_1' }).success).toBe(false);
    expect(schema.safeParse({ id: 'breq_1', result: {}, error: { code: 'BROWSER_TIMEOUT', message: 'slow' } }).success).toBe(false);
    expect(schema.safeParse({ id: 'breq_1', error: { code: 'NOT_A_CODE', message: 'x' } }).success).toBe(false);
  });

  it('标签编号按 web_ 开头；结果按动作校验', () => {
    const tab = { tab: 'web_1', url: 'https://example.com/', title: '', owner: 'user', loading: false, shown: true, touched: false };
    expect(BROWSER_HOST_RESULT_SCHEMAS.open.safeParse({ tab }).success).toBe(true);
    expect(BROWSER_HOST_RESULT_SCHEMAS.open.safeParse({ tab: { ...tab, tab: '../etc' } }).success).toBe(false);
    expect(BROWSER_HOST_RESULT_SCHEMAS.read.safeParse({ url: 'https://example.com/', title: '', text: 'x', barrier: 'login' }).success).toBe(true);
    expect(BROWSER_HOST_RESULT_SCHEMAS.read.safeParse({ url: 'https://example.com/', title: '', text: 'x', barrier: 'nope' }).success).toBe(false);
  });
});
