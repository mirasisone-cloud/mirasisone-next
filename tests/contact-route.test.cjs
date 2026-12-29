// Exercise the real route with an isolated environment and a mocked mail transport.
// No environment files are loaded and no network calls leave this process.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const compiled = ts.transpileModule(fs.readFileSync('src/app/api/contact/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const valid = { consultation: 'プロジェクションマッピング', overview: '検証用の架空の相談', status: '情報収集段階', schedule: '未定', budget: '未定', name: '検証担当', kana: 'けんしょうたんとう', email: 'test@example.invalid', privacy: 'accepted' };
function harness({ configured = true, outcomes = [] } = {}) {
  const calls = [];
  const module = { exports: {} };
  const context = vm.createContext({
    exports: module.exports, module, require: (name) => { assert.equal(name, 'next/server'); return require(name); },
    process: { env: configured ? { RESEND_API_KEY: 'test-only', CONTACT_FROM_EMAIL: 'test@example.invalid', CONTACT_TO_EMAIL: 'team@example.invalid, backup@example.invalid' } : {} },
    console: { error() {}, warn() {} }, AbortSignal,
    fetch: async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      calls.push(JSON.parse(options.body));
      const outcome = outcomes[calls.length - 1] ?? 200;
      if (outcome === 'timeout') throw new DOMException('Timeout', 'TimeoutError');
      return new Response('{}', { status: outcome });
    },
  });
  vm.runInContext(compiled, context);
  return { calls, post: (body, raw = false) => module.exports.POST(new Request('http://localhost/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw ? body : JSON.stringify(body) })) };
}
test('reject malformed JSON, null, arrays and non-string fields before delivery', async () => {
  const h = harness();
  for (const body of ['{', 'null', '[]', JSON.stringify({ ...valid, name: {} })]) assert.equal((await h.post(body, true)).status, 400);
  assert.equal(h.calls.length, 0);
});
test('reject missing, whitespace-only, invalid email and missing consent without delivery', async () => {
  const h = harness();
  for (const change of [{ name: '' }, { overview: '   ' }, { email: 'invalid' }, { privacy: '' }, { location: 'x'.repeat(5001) }]) assert.equal((await h.post({ ...valid, ...change })).status, 400);
  assert.equal(h.calls.length, 0);
  assert.equal((await h.post(valid)).status, 200, 'validation corrections must not exhaust the rate limit');
});
test('honeypot drops submissions without sending mail', async () => {
  const h = harness();
  assert.equal((await h.post({ company_website: 'bot' })).status, 200);
  assert.equal(h.calls.length, 0);
});
test('success notifies all recipients, sets reply-to and sends acknowledgement', async () => {
  const h = harness();
  assert.equal((await h.post({ ...valid, overview: '<script>alert(1)</script>' })).status, 200);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls[0].to, ['team@example.invalid', 'backup@example.invalid']);
  assert.equal(h.calls[0].reply_to, valid.email);
  assert.ok(h.calls[0].html.includes('&lt;script&gt;'));
  assert.ok(!h.calls[0].html.includes('<script>'));
  assert.equal(h.calls[1].to, valid.email);
  assert.equal(h.calls[1].reply_to, 'team@example.invalid');
});
test('missing configuration and failed/timeout delivery return errors', async () => {
  const h = harness({ configured: false });
  assert.equal((await h.post(valid)).status, 500);
  assert.equal(h.calls.length, 0);
  for (const outcome of [503, 'timeout']) {
    const failed = harness({ outcomes: [outcome] });
    assert.equal((await failed.post(valid)).status, 502);
    assert.equal(failed.calls.length, 1);
  }
});
test('acknowledgement failure does not ask the user to resend an accepted inquiry', async () => {
  const h = harness({ outcomes: [200, 503] });
  assert.equal((await h.post(valid)).status, 200);
  assert.equal(h.calls.length, 2);
});
test('rate limit blocks the sixth valid submission before mail delivery', async () => {
  const h = harness();
  for (let i = 0; i < 5; i++) assert.equal((await h.post(valid)).status, 200);
  assert.equal((await h.post(valid)).status, 429);
  assert.equal(h.calls.length, 10);
});
// 2026-11-02 追加。問い合わせの流入元が通知メールに載り、キャンペーンIDが名前に解決され、
// 顧客向けの自動返信には載らないことを確認する。
test('attribution reaches the notification mail, resolves the campaign and stays out of the acknowledgement', async () => {
  const h = harness();
  const attribution = 'Google広告 / キャンペーンID 24247049403 / 着地 /';
  assert.equal((await h.post({ ...valid, attribution })).status, 200);
  assert.equal(h.calls.length, 2);

  const notification = h.calls[0];
  assert.ok(notification.text.includes('流入元:'), '通知メールに流入元の行がない');
  assert.ok(
    notification.text.includes('キャンペーン 屋内_プロジェクションマッピング_検索（24247049403）'),
    'キャンペーンIDが名前に解決されていない',
  );
  assert.ok(!h.calls[1].text.includes('キャンペーン'), '自動返信に流入元が混ざっている');
  assert.ok(!h.calls[1].text.includes('gclid'), '自動返信に広告識別子が混ざっている');
});
test('an unknown campaign id is kept as-is and a missing attribution is recorded as absent', async () => {
  const unknown = harness();
  assert.equal((await unknown.post({ ...valid, attribution: 'Google広告 / キャンペーンID 99999999999' })).status, 200);
  assert.ok(unknown.calls[0].text.includes('キャンペーンID 99999999999'), '未知のIDはそのまま残すべき');

  const none = harness();
  assert.equal((await none.post(valid)).status, 200);
  assert.ok(none.calls[0].text.includes('流入元: 記録なし'), '流入元が無い場合は「記録なし」と書くべき');
});
test('attribution is not a required field and cannot bypass the length limit', async () => {
  const h = harness();
  assert.equal((await h.post({ ...valid, attribution: '' })).status, 200, '流入元は必須ではない');
  assert.equal((await h.post({ ...valid, attribution: 'x'.repeat(5001) })).status, 400, '長さ制限は流入元にも効くべき');
});

// 2026-12-22 追加。会社名は任意で、通知メールに載り、HTMLとして解釈されないことを確認する。
test('company name is optional, escaped and included in the notification mail', async () => {
  const h = harness();
  assert.equal((await h.post({ ...valid, company: '株式会社<b>架空</b>' })).status, 200);
  assert.ok(h.calls[0].text.includes('会社名: 株式会社<b>架空</b>'), '通知メールに会社名の行がない');
  assert.ok(h.calls[0].html.includes('株式会社&lt;b&gt;架空&lt;/b&gt;'));
  assert.ok(!h.calls[0].html.includes('<b>架空'));

  const none = harness();
  assert.equal((await none.post(valid)).status, 200, '会社名は必須ではない');
  assert.ok(none.calls[0].text.includes('会社名: 未記入'));
});

// 2026-12-28 追加。share.google のリンクを貼る自動投稿が 10分間隔で届き、
// 本物の相談が受信箱で埋もれた。実際に届いた内容をそのまま並べて、
// 弾けること・本物を落とさないことの両方を確認する。
test('automated link spam is dropped and genuine inquiries still go through', async () => {
  const spam = [
    { ...valid, overview: '>> https://share.google/EOEdTO63ESK10m0eX <<< Gently, we hope you to consider this option.', location: 'Congratulations>> https://share.google/EOEdTO63ESK10m0eX', company: 'PepsiCo', name: 'Dorothy Robinson', kana: 'Congratulations>> https://share.google/EOEdTO63ESK10m0eX' },
    { ...valid, overview: '-> https://share.google/1rdGrp1EsPg5j8KfG <<< We remind you that your account is qualified', location: 'You did it-> https://share.google/1rdGrp1EsPg5j8KfG', company: 'Microsoft', name: 'Robert Thompson', kana: 'You did it-> https://share.google/1rdGrp1EsPg5j8KfG' },
    // お名前などを綺麗にして概要だけにURLを置いてきた場合
    { ...valid, overview: 'Open a mystery gift www.example.com take a look', location: '', company: 'Boeing', name: 'Brian young', kana: '' },
    // スキームを外して書き換えてきた場合（https:// を消しただけで素通りさせない）
    { ...valid, overview: 'Open a mystery gift take a look', location: 'Lucky you>> share.google/abc123', company: 'Boeing', name: 'Brian young', kana: '' },
    // 日本語を混ぜて概要だけにリンクを置いてきた場合（share.google はどこにあっても弾く）
    { ...valid, overview: 'ご担当者様、こちらをご確認ください https://share.google/abc123', location: '東京都', company: '株式会社テスト', name: '山田太郎', kana: 'やまだたろう' },
  ];
  for (const body of spam) {
    const h = harness();
    assert.equal((await h.post(body)).status, 200, 'ボットには成功したように見せる');
    assert.equal(h.calls.length, 0, 'スパムで通知メールを送ってはいけない');
  }

  const legit = [
    // 2026-12-28 に実際に届いた広告経由の相談
    { ...valid, overview: '飲食店での導入検討', location: '東京都渋谷区渋谷123456', company: '株式会社Kei', name: '木下慧哉', kana: '' },
    // 参考URLを貼ってくる本物の相談
    { ...valid, overview: '弊社サイト https://example.co.jp を参考に、店舗での導入を検討しています。', location: '大阪市北区', company: '株式会社サンプル', name: '山田太郎', kana: 'やまだたろう' },
    // 英語の本物（URLが無ければ落とさない）
    { ...valid, overview: 'We are planning a projection mapping event in Tokyo. Could you share your pricing?', location: 'Tokyo', company: 'Example Inc.', name: 'John Smith', kana: '' },
  ];
  for (const body of legit) {
    const h = harness();
    assert.equal((await h.post(body)).status, 200);
    assert.equal(h.calls.length, 2, `本物を落としてはいけない: ${body.name}`);
  }
});

// 企業HPのURL欄（任意）。通知メールに載り、HTMLとして解釈されず、URLでも自動投稿扱いにならないことを確認する。
// 一方で、会社名欄にURLを入れた投稿は従来どおり弾かれる。
test('company url is optional, escaped, and not treated as spam', async () => {
  const h = harness();
  assert.equal((await h.post({ ...valid, company_url: 'https://example.co.jp/about?a=1&b=<i>2</i>' })).status, 200);
  assert.ok(h.calls[0].text.includes('企業HPのURL: https://example.co.jp/about?a=1&b=<i>2</i>'), '通知メールにURLの行がない');
  assert.ok(h.calls[0].html.includes('&lt;i&gt;2&lt;/i&gt;'));
  assert.ok(!h.calls[0].html.includes('<i>2'));

  const none = harness();
  assert.equal((await none.post(valid)).status, 200, '企業HPのURLは必須ではない');
  assert.ok(none.calls[0].text.includes('企業HPのURL: 未記入'));

  const spam = harness();
  assert.equal((await spam.post({ ...valid, company: 'https://example.co.jp/' })).status, 200, '迷惑判定は成功を装って破棄する仕様');
  assert.equal(spam.calls.length, 0, '会社名欄のURLは従来どおり破棄されるべき');
});
