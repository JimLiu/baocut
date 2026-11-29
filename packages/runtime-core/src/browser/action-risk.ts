// i18n-ignore-file: 认按钮用途的词表（各语言页面上的按钮文字），不是界面文案
import type { BrowserAction, BrowserElementFacts } from '@baocut/protocol';

/**
 * `browser_act` 的风险分级（docs/design/browser/browser-design.md §8）：一个纯函数，只看动作本身与宿主报的元素事实
 * （`BrowserElementFacts`），不看页面里对智能体说的话。
 *
 * - 敏感输入框（密码、验证码、卡号）里输入一律不做：`refused: 'sensitive'`，不生成审批，请用户自己在标签里填。
 * - `command`：换地址（`navigate`、`back`、`forward`、`reload`）、滚动、悬停、等待；在普通输入框里输入；在搜索框里搜索（表单里
 *   没有别的已填字段时按回车）；点链接、复选框、单选、下拉、标签页、可展开的控件（`expandable`）；文字明确是「展开」「更多」
 *   「下一页」「关闭」这类的按钮（`NAVIGATION_NAMES`，短而保守）。
 * - `high`（提交类）：会提交表单的按钮；`type` 带 `submit`、在输入框里按回车（上面的搜索除外）；文字像发送、发布、付款、购买、
 *   删除、同意、登录、注册的控件（`RISKY_WORDS`；复选框、单选、标签页写着这些字也按 `high`，链接只在名字短时算，长的是标题）；
 *   认不出用途的按钮与别的可点元素；带 `onDialog: 'accept'` 的动作。
 * - 剪贴板快捷键（Ctrl / Meta 加 V、C、X，Shift+Insert）不在分级里：`isClipboardShortcut`，调用方在要事实之前就拒绝。
 *
 * 反过来认：只有明确无害的算普通操作，其余都按 `high`。
 */

export type BrowserActionReason =
  /** 换地址：`navigate`、`back`、`forward`、`reload`。 */
  | 'navigation'
  /** 不碰元素内容的页面动作：滚动、悬停、等待、不产生输入的按键。 */
  | 'page'
  /** 普通输入框里输入或点进输入框。 */
  | 'field'
  /** 明确无害的控件：链接、复选框、单选、下拉、标签页、可展开的控件。 */
  | 'control'
  /** 文字明确是翻页、展开、关闭这类的按钮。 */
  | 'navigation-button'
  /** 按下会提交所在表单的按钮。 */
  | 'submits'
  /** `type` 带 `submit`，或在输入框里按回车。 */
  | 'enter'
  /** 在搜索框里按回车，表单里没有别的已填字段：普通操作。 */
  | 'search'
  /** 文字像发送、发布、付款、删除、同意、登录、注册。 */
  | 'risky-name'
  /** 认不出用途的按钮。 */
  | 'unknown-button'
  /** 认不出是什么的元素（不是按钮也不是已知的控件），或没有事实。 */
  | 'unknown-target'
  /** 带 `onDialog: 'accept'`：会确定页面弹出的确认框。 */
  | 'dialog-accept'
  /** 上传文件：把本机文件交给网站，一律问。 */
  | 'upload';

export type BrowserActionGrade = { risk: 'command' | 'high'; reason: BrowserActionReason } | { refused: 'sensitive' };

/** 要先向宿主要元素事实的动作：带 `ref` 的，以及 `press`（不带 `ref` 时是此刻有焦点的元素）。 */
export function actionNeedsFacts(action: BrowserAction): boolean {
  return action.kind === 'press' || ('ref' in action && typeof action.ref === 'string');
}

export function gradeBrowserAction(action: BrowserAction, facts: BrowserElementFacts | null, onDialog?: 'accept'): BrowserActionGrade {
  const grade = baseGrade(action, facts);
  if ('refused' in grade) return grade;
  if (onDialog === 'accept') return { risk: 'high', reason: 'dialog-accept' };
  return grade;
}

function baseGrade(action: BrowserAction, facts: BrowserElementFacts | null): BrowserActionGrade {
  switch (action.kind) {
    case 'navigate':
    case 'back':
    case 'forward':
    case 'reload':
      return { risk: 'command', reason: 'navigation' };
    case 'scroll':
    case 'hover':
    case 'wait':
      return { risk: 'command', reason: 'page' };
    case 'type':
    case 'fill': {
      if (!facts) return { risk: 'high', reason: 'unknown-target' };
      if (facts.sensitive) return { refused: 'sensitive' };
      if (action.kind === 'type' && action.submit) return enterGrade(facts);
      return { risk: 'command', reason: 'field' };
    }
    case 'select': {
      if (!facts) return { risk: 'high', reason: 'unknown-target' };
      if (facts.sensitive) return { refused: 'sensitive' };
      return { risk: 'command', reason: 'control' };
    }
    case 'click':
      return facts ? clickGrade(facts) : { risk: 'high', reason: 'unknown-target' };
    case 'press':
      return pressGrade(action.key, facts);
    case 'upload':
      return { risk: 'high', reason: 'upload' };
  }
}

/** 点一个元素：写着危险的字、会提交表单的按 `high`；明确无害的控件与翻页、展开、关闭这类按钮是 `command`；其余 `high`。 */
function clickGrade(facts: BrowserElementFacts): BrowserActionGrade {
  // 点进输入框只是给它焦点（敏感输入框也一样：点进去不输入）；输入框的名字（「回复」「发一条消息」）不算按钮文字。
  if (facts.editable && !facts.submits) return { risk: 'command', reason: 'field' };
  const link = isLink(facts);
  // 链接的长名字是标题（「How to publish your first video」），不是按钮文字；短的（「Sign in」「删除」）照算。
  if (hasRiskyName(facts.name) && (!link || isShortName(facts.name))) return { risk: 'high', reason: 'risky-name' };
  if (facts.submits) return { risk: 'high', reason: 'submits' };
  if (link || isHarmlessControl(facts)) return { risk: 'command', reason: 'control' };
  const button = isButtonLike(facts);
  // 只是展开或收起别的东西（`aria-expanded`、`aria-haspopup`、`summary`）。
  if (facts.expandable && button) return { risk: 'command', reason: 'control' };
  if (isNavigationName(facts.name)) return { risk: 'command', reason: 'navigation-button' };
  return { risk: 'high', reason: button ? 'unknown-button' : 'unknown-target' };
}

/**
 * 在输入框里提交（`type` 带 `submit`，或按回车）：是 `high`（表单外的输入框也算：聊天框按回车就发出去了），只有搜索框、而且
 * 表单里除它以外没有别的已填字段时是普通操作。
 */
function enterGrade(facts: BrowserElementFacts): BrowserActionGrade {
  return facts.search && !hasOtherFilledFields(facts) ? { risk: 'command', reason: 'search' } : { risk: 'high', reason: 'enter' };
}

/** 表单里有没有这个字段以外的已填字段：按名字比；认不出时一项当它自己，两项以上就是有别的。 */
function hasOtherFilledFields(facts: BrowserElementFacts): boolean {
  const form = facts.form ?? [];
  if (form.length === 0) return false;
  const own = normalizeName(facts.name);
  if (own && form.some((field) => normalizeName(field.name) === own)) return form.some((field) => normalizeName(field.name) !== own);
  return form.length > 1;
}

/** 只是挪焦点、挪视野的键：敏感输入框里只许按这些（带不带修饰键都行）。 */
const NAVIGATION_KEYS = new Set(['tab', 'escape', 'esc', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown']);

/**
 * 按键：输入框里的回车是提交（`enterGrade`）；有焦点的不是输入框时，回车与空格会按下那个元素，按点它定级；没有焦点元素时
 * 什么也按不下（`command`）；敏感输入框里除了只挪焦点、挪视野的键（Tab、Escape、方向键、Home、End、翻页键）一律不做，
 * 组合键也一样；别的键（Tab、Escape、方向键、翻页键、带 Ctrl/Meta 的快捷键）不碰内容。
 */
function pressGrade(key: string, facts: BrowserElementFacts | null): BrowserActionGrade {
  const { main, command } = parseKey(key);
  const enter = main === 'enter' || main === 'numpadenter';
  if (facts?.editable) {
    if (facts.sensitive && !NAVIGATION_KEYS.has(main)) return { refused: 'sensitive' };
    if (enter) return enterGrade(facts);
    const edits = !command && ([...main].length === 1 || main === 'backspace' || main === 'delete' || main === 'space');
    if (edits && facts.sensitive) return { refused: 'sensitive' };
    return edits ? { risk: 'command', reason: 'field' } : { risk: 'command', reason: 'page' };
  }
  if (facts && (enter || main === 'space' || main === ' ')) return clickGrade(facts);
  return { risk: 'command', reason: 'page' };
}

/** `Control+Shift+A` → 主键 `a`，带了 Ctrl / Meta / Alt；`+` 本身也是一个键。 */
function parseKey(key: string): { main: string; command: boolean; modifiers: string[] } {
  const parts = key === '+' ? ['+'] : key.endsWith('++') ? [...key.slice(0, -2).split('+'), '+'] : key.split('+');
  const main = (parts.at(-1) ?? '').toLowerCase();
  const modifiers = parts.slice(0, -1).map((p) => p.toLowerCase());
  const command = modifiers.some((m) => ['control', 'ctrl', 'meta', 'cmd', 'command', 'alt', 'option', 'commandorcontrol'].includes(m));
  return { main, command, modifiers };
}

const CLIPBOARD_MODIFIERS = ['control', 'ctrl', 'meta', 'cmd', 'command', 'commandorcontrol', 'super', 'win'];

/**
 * 剪贴板快捷键：Ctrl / Meta 加 V、C、X，与 Shift+Insert（粘贴）、Ctrl+Insert（复制）。粘贴会把用户剪贴板里的东西放进页面，
 * 智能体随后就读得到；复制、剪切会改用户的剪贴板。一律不做。
 */
export function isClipboardShortcut(key: string): boolean {
  const { main, modifiers } = parseKey(key);
  const primary = modifiers.some((m) => CLIPBOARD_MODIFIERS.includes(m));
  if (primary && (main === 'v' || main === 'c' || main === 'x' || main === 'keyv' || main === 'keyc' || main === 'keyx')) return true;
  return main === 'insert' && (modifiers.includes('shift') || primary);
}

const HARMLESS_ROLES = new Set([
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'combobox',
  'listbox',
  'option',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'disclosuretriangle',
]);

/** 真的链接：`a` 带 `href`，或角色是 `link`。 */
function isLink(facts: BrowserElementFacts): boolean {
  return facts.role.toLowerCase() === 'link' || (facts.tag.toLowerCase() === 'a' && !!facts.href);
}

/** 短名字：不超过 3 个词、24 个字符；不带空格的（中日韩）不超过 8 个字符。 */
function isShortName(name: string): boolean {
  const text = normalizeName(name);
  const chars = [...text].length;
  if (!text.includes(' ')) return chars <= 8;
  return chars <= 24 && text.split(' ').length <= 3;
}

function isHarmlessControl(facts: BrowserElementFacts): boolean {
  const role = facts.role.toLowerCase();
  if (HARMLESS_ROLES.has(role)) return true;
  const tag = facts.tag.toLowerCase();
  // `<details>` 的 `<summary>`：展开与收起。
  if (tag === 'summary' || tag === 'select' || tag === 'option') return true;
  const type = facts.type?.toLowerCase();
  return tag === 'input' && (type === 'checkbox' || type === 'radio');
}

function isButtonLike(facts: BrowserElementFacts): boolean {
  const role = facts.role.toLowerCase();
  const tag = facts.tag.toLowerCase();
  const type = facts.type?.toLowerCase();
  return role === 'button' || role === 'menuitem' || tag === 'button' || (tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(type ?? ''));
}

// ---- 按钮文字 ----

/**
 * 明确是翻页、展开、关闭的按钮文字（整句相同才算；末尾的箭头、省略号与计数去掉再比）。随应用带的十几种语言各几个，短而保守：
 * 「继续」「下一步」这类在结账、注册流程里也用的不收。
 */
const NAVIGATION_NAMES = new Set(
  [
    // en
    'more', 'show more', 'see more', 'read more', 'load more', 'view more', 'expand', 'show all', 'see all', 'view all', 'show less',
    'collapse', 'next', 'next page', 'previous', 'previous page', 'prev', 'older', 'newer', 'close', 'dismiss', 'not now', 'no thanks',
    // zh-Hans / zh-Hant
    '更多', '查看更多', '显示更多', '加载更多', '展开', '展开全文', '阅读全文', '全文', '查看全部', '收起', '下一页', '上一页', '关闭',
    '顯示更多', '載入更多', '展開', '閱讀全文', '下一頁', '上一頁', '關閉',
    // ja
    'もっと見る', 'さらに表示', '続きを読む', 'すべて表示', '次へ', '次のページ', '前へ', '前のページ', '閉じる',
    // ko
    '더보기', '더 보기', '펼치기', '전체 보기', '다음 페이지', '이전 페이지', '닫기',
    // de
    'mehr', 'mehr anzeigen', 'alle anzeigen', 'ausklappen', 'nächste seite', 'vorherige seite', 'schließen',
    // es
    'más', 'ver más', 'mostrar más', 'cargar más', 'ver todo', 'expandir', 'siguiente', 'página siguiente', 'anterior', 'página anterior', 'cerrar',
    // fr
    'plus', 'voir plus', 'afficher plus', 'charger plus', 'tout afficher', 'développer', 'suivant', 'page suivante', 'précédent', 'page précédente', 'fermer',
    // it
    'altro', 'mostra altro', 'carica altro', 'mostra tutto', 'espandi', 'successivo', 'pagina successiva', 'precedente', 'pagina precedente', 'chiudi',
    // nl
    'meer', 'meer weergeven', 'toon meer', 'laad meer', 'alles weergeven', 'uitklappen', 'volgende', 'volgende pagina', 'vorige', 'vorige pagina', 'sluiten',
    // pl
    'więcej', 'pokaż więcej', 'załaduj więcej', 'pokaż wszystko', 'rozwiń', 'następna', 'następna strona', 'poprzednia', 'poprzednia strona', 'zamknij',
    // pt-BR
    'mais', 'ver mais', 'mostrar mais', 'carregar mais', 'ver tudo', 'expandir', 'próxima', 'próxima página', 'próximo', 'página anterior', 'fechar',
    // ru
    'ещё', 'еще', 'показать ещё', 'показать еще', 'загрузить ещё', 'показать все', 'развернуть', 'следующая', 'следующая страница', 'предыдущая', 'предыдущая страница', 'закрыть',
    // tr
    'daha fazla', 'daha fazla göster', 'devamını oku', 'tümünü göster', 'genişlet', 'sonraki', 'sonraki sayfa', 'önceki', 'önceki sayfa', 'kapat',
    // vi
    'xem thêm', 'tải thêm', 'xem tất cả', 'mở rộng', 'trang sau', 'trang tiếp', 'trang trước', 'đóng',
    // 只有符号的：关闭、翻页、更多。
    '×', '✕', '✖', '⨯', 'x', '›', '»', '‹', '«', '→', '←', '>', '<', '…', '...', '⋯', '⋮',
  ].map((name) => name.normalize('NFKC')),
);

/**
 * 像提交的字（按词比；中日韩按子串）：发送、发布、付款、购买、删除、同意、登录、注册与同类。宁可多收：收进来的只是多问一次。
 */
const RISKY_WORDS = [
  // en
  'send', 'post', 'publish', 'submit', 'pay', 'buy', 'purchase', 'order', 'place order', 'checkout', 'check out', 'donate', 'subscribe',
  'unsubscribe', 'delete', 'remove', 'agree', 'accept', 'confirm', 'approve', 'sign in', 'log in', 'login', 'sign up', 'signup',
  'register', 'create account', 'sign out', 'log out', 'logout', 'transfer', 'reply', 'tweet', 'share', 'follow', 'unfollow', 'like',
  'save', 'apply', 'book', 'reserve', 'invite', 'upload',
  // de
  'senden', 'absenden', 'veröffentlichen', 'posten', 'bezahlen', 'zahlen', 'kaufen', 'bestellen', 'löschen', 'entfernen', 'zustimmen',
  'akzeptieren', 'bestätigen', 'anmelden', 'einloggen', 'registrieren', 'abonnieren', 'speichern', 'abmelden', 'teilen', 'antworten',
  // es
  'enviar', 'publicar', 'pagar', 'comprar', 'eliminar', 'borrar', 'aceptar', 'acepto', 'confirmar', 'iniciar sesión', 'registrarse',
  'regístrate', 'suscribirse', 'guardar', 'cerrar sesión', 'compartir', 'responder', 'seguir',
  // fr
  'envoyer', 'publier', 'payer', 'acheter', 'commander', 'supprimer', 'accepter', "j'accepte", 'confirmer', 'se connecter', 'connexion',
  "s'inscrire", 'inscription', "s'abonner", 'enregistrer', 'déconnexion', 'partager', 'répondre', 'suivre',
  // it
  'invia', 'pubblica', 'paga', 'acquista', 'compra', 'ordina', 'elimina', 'rimuovi', 'accetta', 'accetto', 'conferma', 'accedi',
  'registrati', 'iscriviti', 'salva', 'esci', 'condividi', 'rispondi', 'segui',
  // nl
  'verzenden', 'versturen', 'plaatsen', 'publiceren', 'betalen', 'kopen', 'afrekenen', 'verwijderen', 'akkoord', 'accepteren',
  'bevestigen', 'inloggen', 'aanmelden', 'registreren', 'abonneren', 'opslaan', 'uitloggen', 'delen', 'beantwoorden', 'volgen',
  // pl
  'wyślij', 'opublikuj', 'zapłać', 'kup', 'zamów', 'usuń', 'zgadzam', 'akceptuj', 'potwierdź', 'zaloguj', 'zarejestruj', 'subskrybuj',
  'zapisz', 'wyloguj', 'udostępnij', 'odpowiedz', 'obserwuj',
  // pt-BR
  'postar', 'finalizar', 'excluir', 'remover', 'apagar', 'concordo', 'aceitar', 'entrar', 'cadastrar', 'inscrever', 'assinar', 'salvar',
  'sair', 'compartilhar',
  // ru
  'отправить', 'опубликовать', 'оплатить', 'купить', 'заказать', 'оформить', 'удалить', 'согласен', 'принять', 'подтвердить', 'войти',
  'вход', 'зарегистрироваться', 'регистрация', 'подписаться', 'сохранить', 'выйти', 'поделиться', 'ответить',
  // tr
  'gönder', 'yayınla', 'paylaş', 'öde', 'satın al', 'sipariş', 'sil', 'kabul', 'onayla', 'giriş', 'kaydol', 'üye ol', 'abone', 'kaydet',
  'çıkış', 'yanıtla', 'takip',
  // vi
  'gửi', 'đăng', 'thanh toán', 'mua', 'đặt hàng', 'xóa', 'xoá', 'đồng ý', 'chấp nhận', 'xác nhận', 'lưu', 'chia sẻ', 'trả lời', 'theo dõi',
].map((word) => word.normalize('NFKC'));

/** 中日韩（与韩文）的词不靠空格分开：按子串比。 */
const RISKY_SUBSTRINGS = [
  // zh-Hans
  '发送', '发布', '发表', '提交', '支付', '付款', '购买', '下单', '结算', '删除', '移除', '同意', '接受', '确认', '登录', '注册', '转账',
  '回复', '评论', '分享', '关注', '点赞', '保存', '退出', '订阅', '捐',
  // zh-Hant
  '發送', '發佈', '發布', '發表', '購買', '下單', '結帳', '刪除', '確認', '登入', '註冊', '轉帳', '回覆', '評論', '關注', '追蹤', '儲存',
  '登出', '訂閱',
  // ja
  '送信', '投稿', '公開', '支払', '購入', '注文', '削除', 'ログイン', 'サインイン', '登録', '返信', '共有', 'フォロー', 'ログアウト', '申し込',
  '決済',
  // ko
  '보내기', '전송', '게시', '발행', '제출', '결제', '구매', '주문', '삭제', '동의', '확인', '로그인', '가입', '등록', '답장', '댓글', '공유',
  '팔로우', '저장', '로그아웃', '구독',
];

const RISKY_PATTERN = new RegExp(
  `(?:^|[^\\p{L}\\p{N}])(?:${[...RISKY_WORDS].sort((a, b) => b.length - a.length).map(escape).join('|')})(?=$|[^\\p{L}\\p{N}])`,
  'u',
);

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeName(name: string): string {
  return name.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

export function hasRiskyName(name: string): boolean {
  const text = normalizeName(name);
  if (!text) return false;
  return RISKY_PATTERN.test(text) || RISKY_SUBSTRINGS.some((word) => text.includes(word));
}

export function isNavigationName(name: string): boolean {
  const text = normalizeName(name);
  if (!text) return false;
  if (NAVIGATION_NAMES.has(text)) return true;
  // 末尾的计数与箭头、开头的箭头去掉再比：「Load more (20)」「Next ›」「‹ Previous」。
  const bare = text
    .replace(/\s*[([]\s*\d[\d,.\s]*[)\]]$/u, '')
    .replace(/\s*\d[\d,.]*$/u, '')
    .replace(/[\s›»>→▸▾▼⌄…:]+$/u, '')
    .replace(/^[\s‹«<←]+/u, '')
    .trim();
  return bare !== '' && NAVIGATION_NAMES.has(bare);
}
