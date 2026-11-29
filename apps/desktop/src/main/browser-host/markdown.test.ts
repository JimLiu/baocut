// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { markdownScript, MARKDOWN_SCRIPT, type MarkdownResult } from './markdown.ts';

/** 在 happy-dom 的文档里跑页面脚本（同 `executeJavaScriptInIsolatedWorld` 的一段表达式）。 */
function convert(html: string, script = MARKDOWN_SCRIPT, url = 'https://news.example/a/b.html'): MarkdownResult {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  document.documentElement.innerHTML = html;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`return ${script};`)() as MarkdownResult;
}

const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(5);

describe('正文转 Markdown', () => {
  it('converts headings, paragraphs, emphasis, links, images and line breaks', () => {
    const out = convert(`<body><article>
      <h1>Title  of
        the post</h1>
      <p>First <strong>bold</strong> and <em>soft</em> words, <a href="/docs?x=1">relative link</a>, <a href="mailto:a@b.c">mail me</a>,
      <a href="javascript:alert(1)">js</a> and <img src="x.png" alt="a cat"> <img src="y.png">.</p>
      <h3>Small</h3>
      <p>Line one<br>Line two</p>
      <p>${filler}</p>
    </article></body>`);
    expect(out.root).toBe('article');
    expect(out.text).toContain('# Title of the post');
    expect(out.text).toContain('First **bold** and *soft* words, [relative link](https://news.example/docs?x=1), mail me,\njs and a cat .'.replace('\n', ' '));
    expect(out.text).toContain('### Small');
    expect(out.text).toContain('Line one\nLine two');
    expect(out.text.split('\n\n').length).toBeGreaterThanOrEqual(5);
  });

  it('converts nested and ordered lists, blockquotes, code and tables', () => {
    const out = convert(`<body><main>
      <ul><li>one</li><li>two<ul><li>two-a</li><li>two-b</li></ul></li></ul>
      <ol start="3"><li>three</li><li>four</li></ol>
      <blockquote><p>quoted</p><p>again</p></blockquote>
      <p>Call <code>run()</code> now.</p>
      <pre><code class="language-js">const a = 1;
if (a) {
  go();
}</code></pre>
      <table><thead><tr><th>Name</th><th>Size</th></tr></thead><tbody><tr><td>a|b</td><td>1</td></tr><tr><td>c</td></tr></tbody></table>
      <p>${filler}</p>
    </main></body>`);
    expect(out.root).toBe('main');
    expect(out.text).toContain('- one\n- two\n  - two-a\n  - two-b');
    expect(out.text).toContain('3. three\n4. four');
    expect(out.text).toContain('> quoted\n>\n> again');
    expect(out.text).toContain('Call `run()` now.');
    expect(out.text).toContain('```js\nconst a = 1;\nif (a) {\n  go();\n}\n```');
    expect(out.text).toContain('| Name | Size |\n| --- | --- |\n| a\\|b | 1 |\n| c |  |');
  });

  it('leaves out scripts, styles, hidden parts and form control values', () => {
    const out = convert(`<body><main>
      <script>var secret = 1;</script><style>.x { color: red }</style>
      <p hidden>hidden attr</p><p aria-hidden="true">aria hidden</p><p style="display:none">display none</p><p style="visibility:hidden">invisible</p>
      <form><label>Email <input value="me@example.com"></label><textarea>draft text</textarea><select><option>Choice</option></select><button>Send it</button></form>
      <template><p>template</p></template>
      <p>${filler}</p>
    </main></body>`);
    for (const gone of ['secret', 'color', 'hidden attr', 'aria hidden', 'display none', 'invisible', 'me@example.com', 'draft text', 'Choice', 'Send it', 'template']) expect(out.text).not.toContain(gone);
    expect(out.text).toContain('Email');
    expect(out.text).toContain('Lorem ipsum');
  });

  it('falls back to the body without navigation, header, footer and aside when the root is too short', () => {
    const out = convert(`<body>
      <header>Site header</header><nav><a href="/">Home</a></nav><div role="navigation">Menu</div>
      <main><p>Short.</p></main>
      <section><p>${filler}</p></section>
      <aside>Sidebar</aside><footer>Footer text</footer>
    </body>`);
    expect(out.root).toBe('body');
    for (const gone of ['Site header', 'Home', 'Menu', 'Sidebar', 'Footer text']) expect(out.text).not.toContain(gone);
    expect(out.text).toContain('Short.');
    expect(out.text).toContain('Lorem ipsum');
    // 正文够长时用正文自己，里面的 header 照留。
    const inside = convert(`<body><nav>Top nav</nav><article><header>Article header</header><p>${filler}</p></article></body>`);
    expect(inside.root).toBe('article');
    expect(inside.text).toContain('Article header');
    expect(inside.text).not.toContain('Top nav');
  });

  it('reads layout tables as paragraphs and keeps code fences longer than the code’s backticks', () => {
    const out = convert(`<body><table><tr><td><table><tr><td>Inner a</td><td>Inner b</td></tr></table></td><td><p>Outer cell</p></td></tr></table>
      <pre>uses \`\`\` inside</pre><p>${filler}</p></body>`);
    expect(out.text).toContain('Outer cell');
    expect(out.text).toContain('| Inner a | Inner b |');
    expect(out.text).toContain('````\nuses ``` inside\n````');
  });

  it('stops at the node and character limits and says so', () => {
    const many = Array.from({ length: 300 }, (_, i) => `<p>paragraph ${i} ${filler}</p>`).join('');
    const nodes = convert(`<body><main>${many}</main></body>`, markdownScript({ maxNodes: 50, maxDepth: 80, maxChars: 1_000_000 }));
    expect(nodes.truncated).toBe(true);
    expect(nodes.text).toContain('paragraph 0');
    expect(nodes.text).not.toContain('paragraph 299');
    const chars = convert(`<body><main>${many}</main></body>`, markdownScript({ maxNodes: 50_000, maxDepth: 80, maxChars: 1_000 }));
    expect(chars.truncated).toBe(true);
    expect(chars.text.length).toBeLessThanOrEqual(1_000);
    let deep = 'bottom text';
    for (let i = 0; i < 30; i++) deep = `<div>${deep}</div>`;
    const depth = convert(`<body><main>${deep}<p>${filler}</p></main></body>`, markdownScript({ maxNodes: 50_000, maxDepth: 5, maxChars: 1_000_000 }));
    expect(depth.text).toContain('bottom text');
  });

  it('returns an empty result for a document without a body', () => {
    const out = convert('<body></body>');
    expect(out.text).toBe('');
  });
});
