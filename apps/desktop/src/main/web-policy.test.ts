import { describe, expect, it } from 'vitest';
import {
  OpenThrottle,
  childWindowTitle,
  popupKind,
  browserUserAgent,
  checkTabUrl,
  checkWebUrl,
  clampZoom,
  isLoopbackHost,
  isProtectedLoopback,
  isRequestAllowed,
  isWebTabId,
  parseBounds,
} from './web-policy.ts';

const host = (raw: string) => new URL(raw).hostname;

describe('网页标签的地址规则', () => {
  it('回环地址：各种写法都认得出', () => {
    for (const raw of [
      'http://localhost:3000',
      'http://LOCALHOST./',
      'http://app.localhost',
      'http://127.0.0.1',
      'http://127.1',
      'http://127.255.0.9:8080',
      'http://0x7f.0.0.1',
      'http://2130706433',
      'http://0.0.0.0',
      'http://0/',
      'http://[::1]:5173',
      'http://[::]',
      'http://[::ffff:127.0.0.1]',
      'http://[0:0:0:0:0:0:0:1]',
    ]) {
      expect(isLoopbackHost(host(raw)), raw).toBe(true);
    }
    for (const raw of ['https://example.com', 'http://128.0.0.1', 'http://localhost.example.com', 'http://[::2]', 'http://10.0.0.1', 'http://[::ffff:8.8.8.8]']) {
      expect(isLoopbackHost(host(raw)), raw).toBe(false);
    }
  });

  it('只允许 http/https；拒绝回环地址与应用自己的页面；去掉账号密码', () => {
    expect(checkWebUrl('https://example.com/a?b#c')).toEqual({ ok: true, url: 'https://example.com/a?b#c' });
    expect(checkWebUrl('https://user:pass@example.com/')).toEqual({ ok: true, url: 'https://example.com/' });
    expect(checkWebUrl('file:///etc/passwd')).toEqual({ ok: false, reason: 'scheme' });
    expect(checkWebUrl('javascript:alert(1)')).toEqual({ ok: false, reason: 'scheme' });
    expect(checkWebUrl('data:text/html,hi')).toEqual({ ok: false, reason: 'scheme' });
    expect(checkWebUrl('chrome://settings')).toEqual({ ok: false, reason: 'scheme' });
    expect(checkWebUrl('not a url')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkWebUrl(42)).toEqual({ ok: false, reason: 'invalid' });
    expect(checkWebUrl('')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkWebUrl('http://localhost:5173/')).toEqual({ ok: false, reason: 'loopback' });
    expect(checkWebUrl('http://[::1]/')).toEqual({ ok: false, reason: 'loopback' });
    expect(checkWebUrl('http://localhost:5173/x', { appOrigins: ['http://localhost:5173'] })).toEqual({ ok: false, reason: 'app-origin' });
    // 界面主动交给系统浏览器时可以放行回环地址。
    expect(checkWebUrl('http://localhost:3000/', { allowLoopback: true })).toEqual({ ok: true, url: 'http://localhost:3000/' });
  });

  it('分区里的请求：网络请求按地址规则判；data/blob/about 放行；file 与其它协议拦下', () => {
    expect(isRequestAllowed('https://example.com/a.js')).toBe(true);
    expect(isRequestAllowed('http://127.0.0.1:7777/rpc')).toBe(false);
    expect(isRequestAllowed('ws://localhost:7777/')).toBe(false);
    expect(isRequestAllowed('wss://example.com/socket')).toBe(true);
    expect(isRequestAllowed('ws://localhost:5173/', [])).toBe(false);
    expect(isRequestAllowed('wss://app.example/', ['https://app.example'])).toBe(false);
    expect(isRequestAllowed('data:image/png;base64,AAAA')).toBe(true);
    expect(isRequestAllowed('blob:https://example.com/uuid')).toBe(true);
    expect(isRequestAllowed('about:blank')).toBe(true);
    expect(isRequestAllowed('file:///Users/me/secret.txt')).toBe(false);
    expect(isRequestAllowed('devtools://devtools/x')).toBe(false);
    expect(isRequestAllowed('garbage')).toBe(false);
  });

  it('本机网页（#146）：只放行这个标签页允许的那个来源；应用自己的端口不论写成哪个回环主机名都不能允许', () => {
    const local = { allowed: 'http://localhost:3000', protectedOrigins: ['http://127.0.0.1:7777'] };
    expect(checkTabUrl('http://localhost:3000/dashboard?x=1', [], local)).toEqual({ ok: true, url: 'http://localhost:3000/dashboard?x=1' });
    expect(checkTabUrl('http://user:pw@localhost:3000/', [], local)).toEqual({ ok: true, url: 'http://localhost:3000/' });
    // 同主机不同端口、同端口不同回环写法、换协议：都是另一个来源，要重新问。
    expect(checkTabUrl('http://localhost:3001/', [], local)).toEqual({ ok: false, reason: 'loopback', origin: 'http://localhost:3001' });
    expect(checkTabUrl('http://127.0.0.1:3000/', [], local)).toEqual({ ok: false, reason: 'loopback', origin: 'http://127.0.0.1:3000' });
    expect(checkTabUrl('https://localhost:3000/', [], local)).toEqual({ ok: false, reason: 'loopback', origin: 'https://localhost:3000' });
    expect(checkTabUrl('http://localhost:3000/')).toEqual({ ok: false, reason: 'loopback', origin: 'http://localhost:3000' });
    // 受保护的服务：Runtime 网关与开发时的渲染服务器，按端口认，许可写的就是它也不放行。
    for (const raw of ['http://127.0.0.1:7777/', 'http://localhost:7777/x', 'http://[::1]:7777/']) {
      expect(checkTabUrl(raw, [], { ...local, allowed: new URL(raw).origin })).toEqual({ ok: false, reason: 'app-origin' });
    }
    expect(checkTabUrl('http://127.0.0.1:5173/', ['http://localhost:5173'], local)).toEqual({ ok: false, reason: 'app-origin' });
    expect(isProtectedLoopback(new URL('http://localhost/'), ['http://127.0.0.1:80'])).toBe(true);
    expect(isProtectedLoopback(new URL('http://localhost:8000/'), ['http://127.0.0.1:80'])).toBe(false);
    expect(isProtectedLoopback(new URL('http://example.com:7777/'), ['http://127.0.0.1:7777'])).toBe(false);
    // 不是回环的地址照常判，与许可无关。
    expect(checkTabUrl('file:///etc/passwd', [], local)).toEqual({ ok: false, reason: 'scheme' });
    expect(checkTabUrl('https://example.com/', [], local)).toEqual({ ok: true, url: 'https://example.com/' });
  });

  it('本机网页的请求：子资源与同来源的 WebSocket 放行（ws 对 http、wss 对 https）；别的端口、受保护端口与没有许可的标签拦下', () => {
    const local = { allowed: 'http://localhost:3000', protectedOrigins: ['http://127.0.0.1:7777'] };
    expect(isRequestAllowed('http://localhost:3000/app.js', [], local)).toBe(true);
    expect(isRequestAllowed('ws://localhost:3000/hmr', [], local)).toBe(true);
    expect(isRequestAllowed('wss://localhost:3000/hmr', [], local)).toBe(false);
    expect(isRequestAllowed('ws://127.0.0.1:3000/', [], local)).toBe(false);
    expect(isRequestAllowed('http://localhost:3001/api', [], local)).toBe(false);
    expect(isRequestAllowed('ws://localhost:7777/', [], { ...local, allowed: 'http://localhost:7777' })).toBe(false);
    expect(isRequestAllowed('http://localhost:7777/', [], { ...local, allowed: 'http://localhost:7777' })).toBe(false);
    expect(isRequestAllowed('http://localhost:3000/app.js')).toBe(false);
    expect(isRequestAllowed('ws://localhost:3000/')).toBe(false);
    expect(isRequestAllowed('wss://localhost/', [], { allowed: 'https://localhost', protectedOrigins: [] })).toBe(true);
    expect(isRequestAllowed('wss://example.com/socket', [], local)).toBe(true);
  });
});

describe('网页标签的参数校验', () => {
  it('缩放收进 50–200', () => {
    expect(clampZoom(125)).toBe(125);
    expect(clampZoom(10)).toBe(50);
    expect(clampZoom(500)).toBe(200);
    expect(clampZoom(66.7)).toBe(67);
    expect(clampZoom(Number.NaN)).toBeNull();
    expect(clampZoom('100')).toBeNull();
  });

  it('矩形：取整，拒绝负宽高、非有限数与缺字段', () => {
    expect(parseBounds({ x: 10.4, y: 20.6, width: 300.5, height: 200.2 })).toEqual({ x: 10, y: 21, width: 301, height: 200 });
    expect(parseBounds({ x: 0, y: 0, width: -1, height: 10 })).toBeNull();
    expect(parseBounds({ x: 0, y: 0, width: Infinity, height: 10 })).toBeNull();
    expect(parseBounds({ x: 0, y: 0, width: 10 })).toBeNull();
    expect(parseBounds('0,0,10,10')).toBeNull();
    expect(parseBounds(null)).toBeNull();
  });

  it('标签 id 的外形', () => {
    expect(isWebTabId('web_1_abc')).toBe(true);
    expect(isWebTabId('web_')).toBe(false);
    expect(isWebTabId('../x')).toBe(false);
    expect(isWebTabId(1)).toBe(false);
  });

  it('User-Agent 去掉应用名与 Electron', () => {
    const ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) @baocut/desktop/0.1.0 Chrome/140.0.7339.0 Electron/44.5.1 Safari/537.36';
    expect(browserUserAgent(ua)).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.7339.0 Safari/537.36',
    );
  });

  it('弹窗节流：同一标签一秒内只放一次', () => {
    const gate = new OpenThrottle(1000);
    expect(gate.allow('a', 0)).toBe(true);
    expect(gate.allow('a', 500)).toBe(false);
    expect(gate.allow('b', 500)).toBe(true);
    expect(gate.allow('a', 1000)).toBe(true);
    gate.forget('a');
    expect(gate.allow('a', 1001)).toBe(true);
  });
});

describe('popupKind and childWindowTitle', () => {
  it('tells plain new tabs from sign-in windows', () => {
    expect(popupKind({ disposition: 'foreground-tab', features: '', frameName: '' })).toBe('tab');
    expect(popupKind({ disposition: 'foreground-tab', features: 'noopener,noreferrer', frameName: '_blank' })).toBe('tab');
    expect(popupKind({ disposition: 'background-tab' })).toBe('tab');
    expect(popupKind({ disposition: 'new-window', features: 'width=400,height=600' })).toBe('window');
    expect(popupKind({ disposition: 'foreground-tab', features: 'popup' })).toBe('window');
    expect(popupKind({ disposition: 'foreground-tab', frameName: 'login' })).toBe('window');
    expect(popupKind({ disposition: 'foreground-tab', postBody: { data: [] } })).toBe('window');
    expect(popupKind({ disposition: 'new-window' })).toBe('window');
  });
  it('puts the host in front of the title', () => {
    expect(childWindowTitle('https://accounts.example:8443/o', 'Sign in')).toBe('accounts.example:8443 — Sign in');
    expect(childWindowTitle('https://accounts.example/o', '  ')).toBe('accounts.example');
    expect(childWindowTitle('https://accounts.example/o', 'accounts.example')).toBe('accounts.example');
    expect(childWindowTitle('not a url', 'Title')).toBe('Title');
  });
});
