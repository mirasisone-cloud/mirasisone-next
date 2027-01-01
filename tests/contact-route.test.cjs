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
// 新しい lib（src/lib/lead-tracking.ts）も同じようにトランスパイルして、route の require に差し込む
const libCompiled = ts.transpileModule(fs.readFileSync('src/lib/lead-tracking.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function loadLib() {
  const libModule = { exports: {} };
  new Function('exports', 'module', 'require', libCompiled)(libModule.exports, libModule, require);
  return libModule.exports;
}
const lib = loadLib();
const valid = { consultation: 'プロジェクションマッピング', overview: '検証用の架空の相談', status: '情報収集段階', schedule: '未定', budget: '未定', name: '検証担当', kana: 'けんしょうたんとう', email: 'test@example.invalid', privacy: 'accepted' };
const BASE_ENV = { RESEND_API_KEY: 'test-only', CONTACT_FROM_EMAIL: 'test@example.invalid', CONTACT_TO_EMAIL: 'team@example.invalid, backup@example.invalid' };
const PM_URL = 'https://pm.example.invalid/api/inquiries/ingest';
const PM_SECRET = 'pm-test-secret-not-real';
const PM_ENV = { PM_INQUIRY_INGEST_URL: PM_URL, PM_INQUIRY_INGEST_HMAC_SECRET: PM_SECRET };
const RELAY_SECRET = 'relay-test-secret-not-real';
/**
 * env: 追加の環境変数 / outcomes: Resend の応答 / pmOutcomes: PM の応答（数値・'timeout'・'network'）
 * calls は Resend への送信（従来どおり）、pmCalls は PM への送信、logs は console 出力、delays は setTimeout の待ち時間。
 */
function harness({ configured = true, outcomes = [], env = {}, pmOutcomes = [] } = {}) {
  const calls = [];
  const pmCalls = [];
  const logs = [];
  const delays = [];
  const module = { exports: {} };
  const capture = (level) => (...args) => logs.push({ level, text: args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ') });
  const context = vm.createContext({
    exports: module.exports, module,
    require: (name) => {
      if (name === '../../../lib/lead-tracking') return lib;
      assert.equal(name, 'next/server');
      return require(name);
    },
    process: { env: { ...(configured ? BASE_ENV : {}), ...env } },
    console: { error: capture('error'), warn: capture('warn'), log: capture('log'), info: capture('info') },
    AbortSignal, URL, URLSearchParams, Headers, Request, Response,
    // 再送の待ち（400ms）を実時間で待たないよう、時間だけ記録してすぐ進める
    setTimeout: (fn, ms) => { delays.push(ms); return setImmediate(fn); },
    fetch: async (url, options) => {
      if (url === 'https://api.resend.com/emails') {
        calls.push(JSON.parse(options.body));
        const outcome = outcomes[calls.length - 1] ?? 200;
        if (outcome === 'timeout') throw new DOMException('Timeout', 'TimeoutError');
        return new Response('{}', { status: outcome });
      }
      assert.equal(url, PM_URL, `unexpected fetch to ${url}`);
      pmCalls.push({ headers: { ...options.headers }, body: options.body });
      const outcome = pmOutcomes[pmCalls.length - 1] ?? 200;
      if (outcome === 'timeout') throw new DOMException('Timeout', 'TimeoutError');
      if (outcome === 'network') throw new TypeError('fetch failed');
      return new Response('{}', { status: outcome });
    },
  });
  vm.runInContext(compiled, context);
  const post = (body, raw = false, headers = {}) => module.exports.POST(new Request('http://localhost/api/contact', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: raw ? body : JSON.stringify(body),
  }));
  return { calls, pmCalls, logs, delays, post, OPTIONS: module.exports.OPTIONS, logText: () => logs.map((l) => l.text).join('\n') };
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

// ---------------------------------------------------------------------------
// 2027-01 追加。inquiry_id・流入元の構造化・PM連携・LP中継署名（docs/lead-tracking.md）
// ---------------------------------------------------------------------------
const INDOOR_ORIGIN = 'https://indoor.mirasisone.com';
const LP_INQUIRY_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const CLICK_IDS = { gclid: 'TESTGCLIDvalue123', gbraid: 'TESTGBRAID-456', msclkid: 'TESTMSCLKID789' };
/** 屋内LPが送っている形（click ID は attribution_json の中だけ） */
function lpPayload(overrides = {}) {
  const attribution = {
    version: 1, inquiry_id: LP_INQUIRY_ID, source_site: 'indoor_lp', form_name: 'lp-contact',
    landing_page: '/', referrer_host: 'www.google.com', utm_source: 'google', utm_medium: 'cpc',
    utm_campaign: 'indoor', utm_term: '', utm_content: '', ad_platform: '', gad_campaignid: '24247049403',
    captured_at: new Date().toISOString(), click_ids: CLICK_IDS,
  };
  return {
    ...valid, company: '株式会社架空', inquiry_id: LP_INQUIRY_ID, source_site: 'indoor_lp', form_name: 'lp-contact',
    landing_page: '/', referrer_host: 'www.google.com', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'indoor',
    utm_term: '', utm_content: '', ad_platform: '', gad_campaignid: '24247049403',
    attribution_json: JSON.stringify(attribution), ...overrides,
  };
}
const PERSONAL = [valid.name, valid.email, valid.kana, valid.overview, '株式会社架空'];
/** 通知メール本文から機械可読ブロックを取り出して JSON として読む */
function readLeadBlock(text) {
  const lines = text.split('\n');
  const start = lines.indexOf('--- MIRASISONE_LEAD_V1 ---');
  assert.ok(start >= 0, '機械可読ブロックの開始行がない');
  assert.equal(lines[start + 2], '--- END MIRASISONE_LEAD_V1 ---', 'ブロックはJSON1行で閉じるべき');
  return JSON.parse(lines[start + 1]);
}
function assertNoClickIds(text, where) {
  for (const id of Object.values(CLICK_IDS)) assert.ok(!text.includes(id), `${where} に click ID が出ている`);
}

test('LP payload: click ids reach only the PM body, never mail or logs', async () => {
  const h = harness({ env: PM_ENV });
  const response = await h.post(lpPayload(), false, { Origin: INDOOR_ORIGIN });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.accepted, true);
  assert.equal(json.inquiry_id, LP_INQUIRY_ID);

  assert.equal(h.calls.length, 2);
  for (const mail of h.calls) {
    assertNoClickIds(mail.text, 'メール本文');
    assertNoClickIds(mail.html, 'メールHTML');
  }
  assertNoClickIds(h.logText(), 'ログ');
  assert.ok(h.calls[0].text.includes(`受付番号: ${LP_INQUIRY_ID}`));
  assert.ok(h.calls[1].text.includes(`受付番号: ${LP_INQUIRY_ID}`), '自動返信に受付番号がない');
  assert.ok(!h.calls[1].text.includes('MIRASISONE_LEAD_V1'), '自動返信に機械可読ブロックを入れない');
  assert.ok(!h.calls[1].text.includes('流入元'), '自動返信に流入元を入れない');
  assert.ok(h.calls[0].subject.startsWith('【MIRASISONE】'), '件名の形式は維持する');

  assert.equal(h.pmCalls.length, 1);
  const pm = JSON.parse(h.pmCalls[0].body);
  assert.deepEqual({ ...pm.click_ids }, CLICK_IDS);
  assert.equal(pm.classification, 'valid');
  assert.equal(pm.source_site, 'indoor_lp');
  assert.equal(pm.form_name, 'lp-contact');
  assert.equal(pm.channel, 'paid');
  assert.equal(pm.ad_platform, 'google_ads', 'click ID があれば導出結果を優先する');
  assert.equal(pm.has_budget, true);
  assert.equal(pm.has_schedule, true);
  assert.equal(pm.relay_verified, null, '署名モード off では null');
  for (const value of PERSONAL) assert.ok(!h.pmCalls[0].body.includes(value), `PM body に個人情報: ${value}`);
});

test('PM request is HMAC-signed over "timestamp.body" with the inquiry id as idempotency key', async () => {
  const h = harness({ env: PM_ENV });
  await h.post(lpPayload(), false, { Origin: INDOOR_ORIGIN });
  const { headers, body } = h.pmCalls[0];
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(headers['Idempotency-Key'], LP_INQUIRY_ID);
  const timestamp = headers['X-Mirasisone-Timestamp'];
  assert.match(timestamp, /^\d{10}$/);
  assert.ok(Math.abs(Date.now() / 1000 - Number(timestamp)) < 60);
  assert.equal(headers['X-Mirasisone-Signature'], lib.signHmac(PM_SECRET, timestamp, body));
  assert.match(headers['X-Mirasisone-Signature'], /^sha256=[0-9a-f]{64}$/);
  assert.equal(lib.verifyHmac(PM_SECRET, timestamp, body, headers['X-Mirasisone-Signature']), true);
});

test('machine-readable block parses as JSON and carries no personal data or click ids', async () => {
  const h = harness();
  await h.post(lpPayload(), false, { Origin: INDOOR_ORIGIN });
  const block = readLeadBlock(h.calls[0].text);
  assert.deepEqual(Object.keys(block).sort(), [
    'ad_platform', 'channel', 'classification', 'form_name', 'gad_campaignid', 'inquiry_id', 'landing_page',
    'received_at', 'referrer_host', 'source_site', 'utm_campaign', 'utm_content', 'utm_medium', 'utm_source',
    'utm_term', 'version',
  ]);
  assert.equal(block.version, 1);
  assert.equal(block.inquiry_id, LP_INQUIRY_ID);
  assert.equal(block.classification, 'valid');
  assert.equal(block.channel, 'paid');
  assert.ok(!Number.isNaN(Date.parse(block.received_at)));
  const serialized = JSON.stringify(block);
  for (const value of PERSONAL) assert.ok(!serialized.includes(value), `ブロックに個人情報: ${value}`);
  assertNoClickIds(serialized, '機械可読ブロック');
  // HTML版は <pre> にエスケープして入る
  assert.ok(h.calls[0].html.includes('<pre'));
  assert.ok(h.calls[0].html.includes('--- MIRASISONE_LEAD_V1 ---'));
  assert.ok(h.calls[0].html.includes('&quot;inquiry_id&quot;'));
  // 従来の流入元1行も残す
  assert.ok(h.calls[0].text.includes('流入元:'));
});

test('a valid inquiry id is kept (lower-cased) and an invalid one is regenerated', async () => {
  const kept = harness();
  const upper = LP_INQUIRY_ID.toUpperCase();
  const keptJson = await (await kept.post({ ...valid, inquiry_id: upper })).json();
  assert.equal(keptJson.inquiry_id, LP_INQUIRY_ID);

  const regenerated = harness({ env: PM_ENV });
  const json = await (await regenerated.post({ ...valid, inquiry_id: 'not-a-uuid' })).json();
  assert.match(json.inquiry_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(regenerated.calls[0].text.includes(`受付番号: ${json.inquiry_id}`));
  assert.equal(regenerated.pmCalls[0].headers['Idempotency-Key'], json.inquiry_id);
  assert.equal(readLeadBlock(regenerated.calls[0].text).channel, 'unknown', '流入元の記録なしは unknown');
});

test('PM failures never fail the inquiry and retry exactly once for retryable errors', async () => {
  for (const [pmOutcomes, expectedCalls, expectedLog] of [
    [[503, 503], 2, { status: 503 }],
    [[429, 500], 2, { status: 500 }],
    [['timeout', 'network'], 2, { reason: 'network' }],
    [['network', 'timeout'], 2, { reason: 'timeout' }],
    [[400], 1, { status: 400 }],
    [[503, 200], 2, null],
  ]) {
    const h = harness({ env: PM_ENV, pmOutcomes });
    const response = await h.post(lpPayload(), false, { Origin: INDOOR_ORIGIN });
    assert.equal(response.status, 200, `PM ${pmOutcomes} でも受付は成功`);
    assert.equal((await response.json()).accepted, true);
    assert.equal(h.calls.length, 2, '通知・自動返信は送られている');
    assert.equal(h.pmCalls.length, expectedCalls, `PM ${pmOutcomes} の送信回数`);
    if (expectedCalls === 2) {
      assert.ok(h.delays.includes(400), '再送は約400ms後');
      assert.notEqual(h.pmCalls[1].headers['X-Mirasisone-Signature'], undefined);
    }
    const failed = h.logs.filter((l) => l.text.includes('pm_ingest_failed')).map((l) => JSON.parse(l.text));
    if (expectedLog) {
      assert.equal(failed.length, 1);
      assert.deepEqual(failed[0], { event: 'pm_ingest_failed', inquiry_id: LP_INQUIRY_ID, ...expectedLog });
    } else {
      assert.equal(failed.length, 0);
    }
    assertNoClickIds(h.logText(), 'ログ');
  }
});

test('PM is skipped silently when unconfigured and warns when half-configured or insecure', async () => {
  const none = harness();
  assert.equal((await none.post(lpPayload(), false, { Origin: INDOOR_ORIGIN })).status, 200);
  assert.equal(none.pmCalls.length, 0);
  assert.equal(none.logs.length, 0, '導入前は何もログに出さない');

  for (const env of [
    { PM_INQUIRY_INGEST_URL: PM_URL },
    { PM_INQUIRY_INGEST_HMAC_SECRET: PM_SECRET },
    { PM_INQUIRY_INGEST_URL: 'http://pm.example.invalid/ingest', PM_INQUIRY_INGEST_HMAC_SECRET: PM_SECRET },
  ]) {
    const h = harness({ env });
    assert.equal((await h.post(valid)).status, 200);
    assert.equal(h.pmCalls.length, 0);
    const warning = h.logs.map((l) => JSON.parse(l.text)).find((e) => e.event === 'pm_ingest_misconfigured');
    assert.ok(warning, '設定不備の警告がない');
    assert.deepEqual(Object.keys(warning).sort(), ['event', 'inquiry_id', 'reason']);
    assert.ok(!h.logText().includes(PM_SECRET), '秘密鍵をログに出さない');
  }
});

test('spam is discarded without accepted, logged minimally and sent to PM as spam', async () => {
  const spamBody = lpPayload({ overview: 'Gift >> https://share.google/abc123', company: 'Example', name: 'Dorothy Robinson' });
  const h = harness({ env: PM_ENV });
  const response = await h.post(spamBody, false, { Origin: INDOOR_ORIGIN });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.accepted, undefined, 'スパムに accepted を返さない');
  assert.equal(json.inquiry_id, undefined, 'スパムに inquiry_id を返さない');
  assert.equal(h.calls.length, 0);

  assert.equal(h.logs.length, 1, 'ログは1行だけ');
  const entry = JSON.parse(h.logs[0].text);
  assert.deepEqual(Object.keys(entry).sort(), ['at', 'event', 'inquiry_id', 'reason_code', 'source_site']);
  assert.equal(entry.event, 'contact_spam_discarded');
  assert.equal(entry.reason_code, 'blocked_host');
  assert.equal(entry.source_site, 'indoor_lp');
  assert.equal(entry.inquiry_id, LP_INQUIRY_ID);
  for (const value of ['Dorothy Robinson', valid.email, 'share.google', 'Gift']) assert.ok(!h.logs[0].text.includes(value));
  assertNoClickIds(h.logText(), 'スパムログ');

  assert.equal(h.pmCalls.length, 1);
  const pm = JSON.parse(h.pmCalls[0].body);
  assert.equal(pm.classification, 'spam');
  assert.equal(pm.spam_reason_category, 'blocked_host');
  assert.ok(!('click_ids' in pm), 'スパムに click ID を入れない');
  assertNoClickIds(h.pmCalls[0].body, 'スパムのPM body');
  for (const value of ['Dorothy Robinson', valid.email, 'share.google']) assert.ok(!h.pmCalls[0].body.includes(value));
});

test('honeypot uses the same minimal log and PM spam classification', async () => {
  const h = harness({ env: PM_ENV });
  const json = await (await h.post({ ...valid, company_website: 'bot' })).json();
  assert.equal(json.accepted, undefined);
  assert.equal(h.calls.length, 0);
  assert.equal(JSON.parse(h.logs[0].text).reason_code, 'honeypot');
  assert.equal(JSON.parse(h.pmCalls[0].body).spam_reason_category, 'honeypot');
});

test('other spam reasons are reported as categories only', async () => {
  for (const [body, code] of [
    [{ ...valid, name: 'http://spam.example/x' }, 'url_in_field'],
    [{ ...valid, overview: 'Look www.example.com now', name: 'Bob', kana: '' }, 'url_no_japanese'],
  ]) {
    const h = harness();
    await h.post(body);
    assert.equal(JSON.parse(h.logs[0].text).reason_code, code);
  }
});

test('spam forwarding to PM is rate limited per IP to avoid amplification', async () => {
  const h = harness({ env: PM_ENV });
  for (let i = 0; i < 7; i++) await h.post({ ...valid, company_website: 'bot' }, false, { 'X-Forwarded-For': '203.0.113.9' });
  assert.equal(h.pmCalls.length, 5, '10分5件を超えたスパムは PM に送らない');
  assert.equal(h.logs.filter((l) => l.text.includes('contact_spam_discarded')).length, 7, '破棄ログは毎回残す');
  // スパムの回数は本物の問い合わせのレート制限に影響しない
  assert.equal((await h.post(valid, false, { 'X-Forwarded-For': '203.0.113.9' })).status, 200);
});

test('a share.google referrer in structured attribution does not make a genuine inquiry spam', async () => {
  const h = harness();
  const body = { ...valid, referrer_host: 'share.google', attribution_json: JSON.stringify({ referrer_host: 'share.google' }) };
  const json = await (await h.post(body)).json();
  assert.equal(json.accepted, true);
  assert.equal(h.calls.length, 2);
});

test('attribution_json accepts an object but other non-string fields are still rejected', async () => {
  const h = harness();
  assert.equal((await h.post({ ...valid, attribution_json: { landing_page: '/works' } })).status, 200);
  assert.equal(readLeadBlock(h.calls[0].text).landing_page, '/works');
  for (const body of [
    { ...valid, attribution_json: ['x'] },
    { ...valid, attribution_json: 1 },
    { ...valid, utm_source: { x: 1 } },
    { ...valid, inquiry_id: 123 },
  ]) assert.equal((await h.post(body)).status, 400);
  assert.equal((await h.post({ ...valid, attribution_json: 'x'.repeat(5001) })).status, 400, '文字列の長さ制限は維持');
});

function signedRelay(body, { secret = RELAY_SECRET, timestamp = String(Math.floor(Date.now() / 1000)), origin = INDOOR_ORIGIN } = {}) {
  const raw = JSON.stringify(body);
  return { raw, headers: {
    ...(origin ? { Origin: origin } : {}),
    'x-mirasisone-relay-timestamp': timestamp,
    'x-mirasisone-relay-signature': lib.signHmac(secret, timestamp, raw),
  } };
}

test('relay enforce rejects unsigned, forged and stale LP posts but accepts a valid signature', async () => {
  const env = { ...PM_ENV, LP_RELAY_SIGNATURE_MODE: 'enforce', LP_RELAY_HMAC_SECRET: RELAY_SECRET };

  const unsigned = harness({ env });
  assert.equal((await unsigned.post(lpPayload(), false, { Origin: INDOOR_ORIGIN })).status, 403);
  assert.equal(unsigned.calls.length, 0);
  assert.equal(unsigned.pmCalls.length, 0);
  assert.equal(JSON.parse(unsigned.logs[0].text).reason, 'missing_signature');

  // Origin を付けずに LP を名乗る送信も対象（source_site が attribution_json の中だけでも）
  const claimed = harness({ env });
  const nested = { ...valid, attribution_json: JSON.stringify({ source_site: 'outdoor_lp' }) };
  assert.equal((await claimed.post(nested)).status, 403);

  const forged = harness({ env });
  const wrong = signedRelay(lpPayload(), { secret: 'wrong-secret' });
  assert.equal((await forged.post(wrong.raw, true, wrong.headers)).status, 403);
  assert.equal(JSON.parse(forged.logs[0].text).reason, 'bad_signature');

  const stale = harness({ env });
  const old = signedRelay(lpPayload(), { timestamp: String(Math.floor(Date.now() / 1000) - 600) });
  assert.equal((await stale.post(old.raw, true, old.headers)).status, 403);
  assert.equal(JSON.parse(stale.logs[0].text).reason, 'stale_timestamp');

  const ok = harness({ env });
  const signed = signedRelay(lpPayload());
  const response = await ok.post(signed.raw, true, signed.headers);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), INDOOR_ORIGIN);
  assert.equal(JSON.parse(ok.pmCalls[0].body).relay_verified, true);

  // HP の通常送信（Origin なし・LPを名乗らない）は署名の対象外
  const hp = harness({ env });
  assert.equal((await hp.post(valid)).status, 200);
  assert.equal(JSON.parse(hp.pmCalls[0].body).relay_verified, null);
});

test('source_site: an LP claim without Origin counts only when the relay signature is verified', async () => {
  const outdoorClaim = lpPayload({
    source_site: 'outdoor_lp', form_name: 'outdoor-contact',
    attribution_json: JSON.stringify({ source_site: 'outdoor_lp', form_name: 'outdoor-contact', landing_page: '/' }),
  });

  // 署名 off（relay_verified: null）で Origin なし → 自己申告は採用せず hp
  const off = harness({ env: PM_ENV });
  assert.equal((await off.post(outdoorClaim)).status, 200);
  const offPm = JSON.parse(off.pmCalls[0].body);
  assert.deepEqual([offPm.source_site, offPm.form_name, offPm.relay_verified], ['hp', 'main_contact', null]);
  assert.equal(readLeadBlock(off.calls[0].text).source_site, 'hp');

  // monitor で署名なし（relay_verified: false）→ hp
  const monitor = harness({ env: { ...PM_ENV, LP_RELAY_SIGNATURE_MODE: 'monitor', LP_RELAY_HMAC_SECRET: RELAY_SECRET } });
  assert.equal((await monitor.post(outdoorClaim)).status, 200);
  assert.equal(JSON.parse(monitor.pmCalls[0].body).source_site, 'hp');

  // 署名検証済みのサーバー間中継（Origin なし）→ 申告どおり
  const relay = harness({ env: { ...PM_ENV, LP_RELAY_SIGNATURE_MODE: 'enforce', LP_RELAY_HMAC_SECRET: RELAY_SECRET } });
  const signed = signedRelay(outdoorClaim, { origin: null });
  assert.equal((await relay.post(signed.raw, true, signed.headers)).status, 200);
  const relayPm = JSON.parse(relay.pmCalls[0].body);
  assert.deepEqual([relayPm.source_site, relayPm.form_name, relayPm.relay_verified], ['outdoor_lp', 'outdoor-contact', true]);

  // Origin が屋内LPなのに屋外LPを名乗る → Origin を正とする
  const mismatch = harness({ env: PM_ENV });
  assert.equal((await mismatch.post(outdoorClaim, false, { Origin: INDOOR_ORIGIN })).status, 200);
  const mismatchPm = JSON.parse(mismatch.pmCalls[0].body);
  assert.deepEqual([mismatchPm.source_site, mismatchPm.form_name], ['indoor_lp', 'lp-contact']);
});

test('relay monitor lets failures through and enforce without a secret only warns', async () => {
  const monitor = harness({ env: { ...PM_ENV, LP_RELAY_SIGNATURE_MODE: 'monitor', LP_RELAY_HMAC_SECRET: RELAY_SECRET } });
  assert.equal((await monitor.post(lpPayload(), false, { Origin: INDOOR_ORIGIN })).status, 200);
  assert.equal(JSON.parse(monitor.pmCalls[0].body).relay_verified, false);
  const logged = JSON.parse(monitor.logs.find((l) => l.text.includes('relay_signature_invalid')).text);
  assert.deepEqual(logged, { event: 'relay_signature_invalid', mode: 'monitor', reason: 'missing_signature', source_site: 'indoor_lp' });

  const misconfigured = harness({ env: { LP_RELAY_SIGNATURE_MODE: 'enforce' } });
  assert.equal((await misconfigured.post(lpPayload(), false, { Origin: INDOOR_ORIGIN })).status, 200, '秘密鍵未設定では止めない');
  assert.ok(misconfigured.logs.some((l) => l.text.includes('relay_signature_misconfigured')));

  const off = harness({ env: { LP_RELAY_HMAC_SECRET: RELAY_SECRET } });
  assert.equal((await off.post(lpPayload(), false, { Origin: INDOOR_ORIGIN })).status, 200, '既定は off');
  assert.equal(off.logs.length, 0);
});

test('CORS preflight allows the relay signature headers for LP origins only', async () => {
  const h = harness();
  const preflight = await h.OPTIONS(new Request('http://localhost/api/contact', { method: 'OPTIONS', headers: { Origin: INDOOR_ORIGIN } }));
  const allowed = preflight.headers.get('access-control-allow-headers');
  for (const name of ['content-type', 'x-mirasisone-relay-timestamp', 'x-mirasisone-relay-signature']) assert.ok(allowed.includes(name), name);
  const other = await h.OPTIONS(new Request('http://localhost/api/contact', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }));
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});
