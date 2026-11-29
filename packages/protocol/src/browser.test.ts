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
    // 不带登录状态的读：结果里有 anonymous 时步骤行也带上。
    expect(browserToolCallInfo('browser_read', { url: 'https://example.com/' }, { anonymous: true, pages: [] })).toEqual({
      type: 'browser',
      op: 'read',
      url: 'https://example.com/',
      anonymous: true,
    });
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, { anonymous: true, tab: 'web_1' })).not.toHaveProperty('anonymous');
  });

  it('从完整的结果补上 barrier 与 browser_open 开出来的标签：对象、JSON 文本、MCP 文本块都认', () => {
    const opened = { tab: 'web_9', url: 'https://example.com/login', title: 'Sign in', barrier: 'login', source: { kind: 'web' } };
    const want = { type: 'browser', op: 'open', url: 'https://example.com/', tab: 'web_9', barrier: 'login' };
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, opened)).toEqual(want);
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, JSON.stringify(opened))).toEqual(want);
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, [{ type: 'text', text: JSON.stringify(opened) }])).toEqual(want);
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, { content: [{ type: 'text', text: JSON.stringify(opened) }] })).toEqual(want);
    // read：多个页面取第一个带 barrier 的；不是 open 时结果里的 tab 不当成这一步的标签。
    const pages = { pages: [{ url: 'https://a.example/', text: 'ok' }, { url: 'https://b.example/', tab: 'web_2', barrier: 'human-verification' }] };
    expect(browserToolCallInfo('browser_read', { urls: ['https://a.example/', 'https://b.example/'] }, JSON.stringify(pages))).toEqual({
      type: 'browser',
      op: 'read',
      url: 'https://a.example/',
      barrier: 'human-verification',
    });
    expect(browserToolCallInfo('browser_snapshot', { tab: 'web_1' }, { tab: 'web_1', text: '', barrier: 'blocked' })).toEqual({
      type: 'browser',
      op: 'snapshot',
      tab: 'web_1',
      barrier: 'blocked',
    });
  });

  it('browser_act：kind 取自参数，target 取自结果（名字优先，没有用角色，最多 80 字符）', () => {
    const result = { ok: true, tab: 'web_1', url: 'https://example.com/', target: { role: 'button', name: ' Search \n now ' } };
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'click', ref: 'e3' }, result)).toEqual({
      type: 'browser',
      op: 'act',
      url: 'https://example.com/',
      tab: 'web_1',
      kind: 'click',
      target: 'Search now',
    });
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'press', key: 'Enter' }, { target: { role: 'textbox', name: '' } })).toMatchObject({ target: 'textbox' });
    const long = browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'click' }, { target: { role: 'link', name: 'x'.repeat(200) } })!;
    expect([...long.target!].length).toBe(80);
    expect(long.target!.endsWith('…')).toBe(true);
    // 地址：navigate 用输入的，别的用结果里的；wait 的 url 是要等的字符，不当地址。
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'navigate', url: 'https://example.org/next' }, { url: 'https://example.org/next?redirected' })).toMatchObject({ url: 'https://example.org/next' });
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'scroll', dy: 300 }, { url: 'https://example.com/a' })).toMatchObject({ url: 'https://example.com/a' });
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'wait', url: '/done' }, { url: 'https://example.com/done' })).toMatchObject({ url: 'https://example.com/done' });
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'wait', url: '/done' })).not.toHaveProperty('url');
    // 不认识的 kind 不报；别的工具的结果里的 target 不当成这一步的。
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'drag' })).toEqual({ type: 'browser', op: 'act', tab: 'web_1' });
    expect(browserToolCallInfo('browser_snapshot', { tab: 'web_1', kind: 'click' }, { target: { role: 'link', name: 'x' } })).toEqual({ type: 'browser', op: 'snapshot', tab: 'web_1' });
  });

  it('browser_act 的 upload：kind 是 upload、target 是输入框的名字；动作引出的下载记有几个挪好了', () => {
    const uploaded = { ok: true, url: 'https://example.com/new', target: { role: 'button', name: 'Cover image' } };
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'upload', ref: 'e7', paths: ['a.png'] }, uploaded)).toEqual({
      type: 'browser',
      op: 'act',
      url: 'https://example.com/new',
      tab: 'web_1',
      kind: 'upload',
      target: 'Cover image',
    });
    const downloaded = {
      ok: true,
      url: 'https://example.com/',
      downloads: [
        { file: '/w/.baocut-out/browser/downloads/a.pdf', filename: 'a.pdf', bytes: 3, url: 'https://example.com/a.pdf' },
        { file: '/w/.baocut-out/browser/downloads/b.pdf', filename: 'b.pdf', bytes: 3, url: 'https://example.com/b.pdf' },
        { filename: 'c.iso', url: 'https://example.com/c.iso', error: 'too-large' },
      ],
    };
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'click', ref: 'e1' }, downloaded)).toMatchObject({ downloads: 2 });
    expect(browserToolCallInfo('browser_act', { tab: 'web_1', kind: 'click', ref: 'e1' }, { downloads: [{ filename: 'c', url: 'u', error: 'failed' }] })).not.toHaveProperty('downloads');
  });

  it('结果解析不了、barrier 不认识时当没有结果', () => {
    const plain = { type: 'browser', op: 'open', url: 'https://example.com/' };
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, '…\n{"tab":"web_9"}')).toEqual(plain);
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, 'not json')).toEqual(plain);
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, { barrier: 'nope' })).toEqual(plain);
    expect(browserToolCallInfo('browser_open', { url: 'https://example.com/' }, null)).toEqual(plain);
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
