// src/lib/lead-tracking.ts の純粋ロジックを検証する（ネットワーク・環境変数は使わない）。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function loadLib() {
  const compiled = ts.transpileModule(fs.readFileSync('src/lib/lead-tracking.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('exports', 'module', 'require', compiled)(module.exports, module, require);
  return module.exports;
}
const lib = loadLib();
const NOW = new Date('2027-01-01T00:00:00.000Z');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// 見えない文字はソースに直接書かず、コードポイントから作る
const NUL = String.fromCharCode(0);
const LS = String.fromCharCode(0x2028);

test('landing_page keeps only the pathname', () => {
  assert.equal(lib.sanitizeLandingPage('/contact?gclid=abc#form'), '/contact');
  assert.equal(lib.sanitizeLandingPage('https://indoor.mirasisone.com/lp/index.html?utm_source=x'), '/lp/index.html');
  assert.equal(lib.sanitizeLandingPage('//evil.example/path'), '/path');
  assert.equal(lib.sanitizeLandingPage('/a//b\\c d'), '/a/bcd');
  assert.equal(lib.sanitizeLandingPage(`/a\nb${NUL}c`), '/abc');
  assert.equal(lib.sanitizeLandingPage('relative/path'), '');
  assert.equal(lib.sanitizeLandingPage('javascript:alert(1)'), '');
  assert.equal(lib.sanitizeLandingPage(42), '');
  assert.equal(lib.sanitizeLandingPage('/' + 'x'.repeat(900)).length, 500);
});

test('referrer_host keeps only a lower-case hostname', () => {
  assert.equal(lib.sanitizeReferrerHost('https://WWW.Google.co.jp/search?q=secret'), 'www.google.co.jp');
  assert.equal(lib.sanitizeReferrerHost('www.bing.com:8443'), 'www.bing.com');
  assert.equal(lib.sanitizeReferrerHost('https://user:pw@example.com:8080/x'), 'example.com');
  assert.equal(lib.sanitizeReferrerHost('example.com/path?x=1'), 'example.com');
  assert.equal(lib.sanitizeReferrerHost('exa mple.com'), '');
  assert.equal(lib.sanitizeReferrerHost('<script>.com'), '');
  assert.equal(lib.sanitizeReferrerHost('a'.repeat(254)), '');
  assert.equal(lib.sanitizeReferrerHost({}), '');
});

test('utm values are stripped of control characters, trimmed and capped', () => {
  assert.equal(lib.sanitizeText(`  news${NUL}let\nter${LS} `), 'newsletter');
  assert.equal(lib.sanitizeText('x'.repeat(600)).length, 500);
  assert.equal(lib.sanitizeText(['a']), '');
});

test('gad_campaignid must be digits only and at most 20 long', () => {
  assert.equal(lib.sanitizeGadCampaignId(' 24247049403 '), '24247049403');
  assert.equal(lib.sanitizeGadCampaignId('2424abc'), '');
  assert.equal(lib.sanitizeGadCampaignId('1'.repeat(21)), '');
  assert.equal(lib.sanitizeGadCampaignId(24247049403), '');
});

test('click ids keep only known keys with well-formed values', () => {
  const ids = lib.sanitizeClickIds({
    gclid: 'Cj0KCQ_abc-123', gbraid: '0AAAAA-Ozck5f', msclkid: 'bad value', fbclid: `x${NUL}y`,
    wbraid: 'w'.repeat(501), other: 'dropped', email: 'a@b.c',
  });
  assert.deepEqual({ ...ids }, { gclid: 'Cj0KCQ_abc-123', gbraid: '0AAAAA-Ozck5f' });
  assert.deepEqual({ ...lib.sanitizeClickIds('gclid=1') }, {});
});

test('captured_at rejects invalid, far-future and stale timestamps', () => {
  assert.equal(lib.sanitizeCapturedAt('2026-12-31T12:00:00.000Z', NOW), '2026-12-31T12:00:00.000Z');
  assert.equal(lib.sanitizeCapturedAt('2027-01-01T09:00:00+09:00', NOW), '2027-01-01T00:00:00.000Z');
  assert.equal(lib.sanitizeCapturedAt('2027-01-03T00:00:00.000Z', NOW), '', 'more than one day ahead');
  assert.equal(lib.sanitizeCapturedAt('2026-09-01T00:00:00.000Z', NOW), '', 'older than 90 days');
  assert.equal(lib.sanitizeCapturedAt('yesterday', NOW), '');
  assert.equal(lib.sanitizeCapturedAt('2026-13-45T00:00:00Z', NOW), '');
});

test('parseAttribution prefers attribution_json, fills from top-level and drops unknown keys', () => {
  const result = lib.parseAttribution({
    attribution_json: JSON.stringify({
      version: 1, source_site: 'indoor_lp', landing_page: '/lp?x=1', utm_source: 'google',
      click_ids: { gclid: 'abc' }, name: '山田', email: 'a@b.c', extra: 'x',
    }),
    utm_source: 'ignored-because-json-wins', utm_medium: 'cpc', referrer_host: 'https://www.google.com/',
    gclid: 'top-level-click-id-is-not-accepted',
  }, { now: NOW, origin: 'https://indoor.mirasisone.com' });
  assert.equal(result.source_site, 'indoor_lp');
  assert.equal(result.form_name, 'lp-contact', 'form_name falls back to the site default');
  assert.equal(result.landing_page, '/lp');
  assert.equal(result.utm_source, 'google');
  assert.equal(result.utm_medium, 'cpc');
  assert.equal(result.referrer_host, 'www.google.com');
  assert.deepEqual({ ...result.click_ids }, { gclid: 'abc' });
  assert.equal(result.has_record, true);
  assert.deepEqual(Object.keys(result).sort(), [
    'ad_platform', 'captured_at', 'click_ids', 'form_name', 'gad_campaignid', 'has_record', 'landing_page',
    'referrer_host', 'source_site', 'utm_campaign', 'utm_content', 'utm_medium', 'utm_source', 'utm_term',
  ]);
  assert.ok(!JSON.stringify(result).includes('山田'));
  assert.ok(!JSON.stringify(result).includes('top-level-click-id'));
});

test('parseAttribution accepts an object, tolerates broken JSON and falls back by origin', () => {
  assert.equal(
    lib.parseAttribution({ attribution_json: { source_site: 'outdoor_lp' } }, { relayVerified: true }).form_name,
    'outdoor-contact',
  );
  const broken = lib.parseAttribution({ attribution_json: '{not json', landing_page: '/x' }, { origin: 'https://indoor.mirasisone.com' });
  assert.equal(broken.source_site, 'indoor_lp');
  assert.equal(broken.landing_page, '/x');
  const bogus = lib.parseAttribution({ source_site: 'evil', form_name: 'evil' });
  assert.equal(bogus.source_site, 'hp');
  assert.equal(bogus.form_name, 'main_contact');
  assert.equal(bogus.has_record, false, 'source_site / form_name alone are not an attribution record');
});

test('source_site trust: an LP claim needs a matching Origin or a verified relay signature', () => {
  const INDOOR = 'https://indoor.mirasisone.com';
  const OUTDOOR = 'https://outdoor.mirasisone.com';
  const claim = (site, form) => ({ source_site: site, form_name: form, attribution_json: { source_site: site, form_name: form } });
  const site = (body, context) => {
    const r = lib.parseAttribution(body, context);
    return [r.source_site, r.form_name];
  };

  // Origin なしの LP 申告は採用しない（署名未検証・検証失敗・off の null のいずれも）
  for (const relayVerified of [undefined, null, false]) {
    assert.deepEqual(site(claim('indoor_lp', 'lp-contact'), { relayVerified }), ['hp', 'main_contact'], `relayVerified=${relayVerified}`);
    assert.deepEqual(site(claim('outdoor_lp', 'outdoor-contact'), { relayVerified }), ['hp', 'main_contact']);
  }
  // Origin 一致なら採用
  assert.deepEqual(site(claim('indoor_lp', 'lp-contact'), { origin: INDOOR }), ['indoor_lp', 'lp-contact']);
  assert.deepEqual(site(claim('outdoor_lp', 'outdoor-contact'), { origin: OUTDOOR }), ['outdoor_lp', 'outdoor-contact']);
  // 署名検証済みなら Origin なし（サーバー間中継）でも採用
  assert.deepEqual(site(claim('outdoor_lp', 'outdoor-contact'), { relayVerified: true }), ['outdoor_lp', 'outdoor-contact']);
  // Origin と申告が食い違えば Origin を正とし、form_name もそろえる（署名検証済みでも Origin が優先）
  assert.deepEqual(site(claim('outdoor_lp', 'outdoor-contact'), { origin: INDOOR }), ['indoor_lp', 'lp-contact']);
  assert.deepEqual(site(claim('outdoor_lp', 'outdoor-contact'), { origin: INDOOR, relayVerified: true }), ['indoor_lp', 'lp-contact']);
  assert.deepEqual(site(claim('hp', 'main_contact'), { origin: OUTDOOR }), ['outdoor_lp', 'outdoor-contact']);
  // 許可外の Origin は LP ではないので hp
  assert.deepEqual(site(claim('indoor_lp', 'lp-contact'), { origin: 'https://evil.example' }), ['hp', 'main_contact']);
  // hp の申告で form_name だけ LP を名乗っても hp のフォームにそろえる
  assert.deepEqual(site(claim('hp', 'lp-contact'), {}), ['hp', 'main_contact']);
});

test('ad_platform: empty derives from ids, none when nothing, click ids override the claim', () => {
  assert.equal(lib.parseAttribution({ ad_platform: '' }).ad_platform, 'none');
  assert.equal(lib.parseAttribution({ ad_platform: '', gad_campaignid: '23907107518' }).ad_platform, 'google_ads');
  assert.equal(lib.parseAttribution({ attribution_json: { ad_platform: '', click_ids: { msclkid: 'm1' } } }).ad_platform, 'microsoft_ads');
  assert.equal(lib.parseAttribution({ attribution_json: { ad_platform: 'none', click_ids: { fbclid: 'f1' } } }).ad_platform, 'meta_ads');
  assert.equal(lib.parseAttribution({ attribution_json: { ad_platform: 'meta_ads', click_ids: { gbraid: 'g1' } } }).ad_platform, 'google_ads');
  assert.equal(lib.parseAttribution({ ad_platform: 'unknown' }).ad_platform, 'unknown');
  assert.equal(lib.parseAttribution({ ad_platform: 'tiktok_ads' }).ad_platform, 'none');
});

test('classifyChannel covers every branch in order', () => {
  const channel = (input, context) => lib.classifyChannel(lib.parseAttribution(input, context));
  assert.equal(channel({ attribution_json: { click_ids: { gclid: 'a' }, utm_source: 'x' } }), 'paid');
  assert.equal(channel({ gad_campaignid: '123', referrer_host: 'www.google.com' }), 'paid');
  assert.equal(channel({ utm_source: 'newsletter', referrer_host: 'www.google.com' }), 'campaign');
  for (const host of ['www.google.co.jp', 'www.google.com', 'www.bing.com', 'search.yahoo.co.jp', 'duckduckgo.com',
    'www.ecosia.org', 'search.brave.com', 'www.baidu.com', 'yandex.ru', 'search.naver.com']) {
    assert.equal(channel({ referrer_host: host }), 'organic_search', host);
  }
  assert.equal(channel({ referrer_host: 'mail.google.com' }), 'referral');
  assert.equal(channel({ referrer_host: 'www.instagram.com' }), 'referral');
  assert.equal(channel({ attribution_json: { landing_page: '/' } }), 'direct');
  assert.equal(channel({ landing_page: '/' }), 'direct');
  assert.equal(channel({}, { legacyRecord: true }), 'direct');
  assert.equal(channel({}), 'unknown');
  assert.equal(channel({ source_site: 'hp', form_name: 'main_contact' }), 'unknown');
});

test('inquiry ids are validated, lower-cased, or generated', () => {
  assert.equal(lib.resolveInquiryId('3F2504E0-4F89-41D3-9A0C-0305E82C3301'), '3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  assert.equal(lib.resolveInquiryId(' 018f4a1e-7c2b-7d3e-8f00-123456789abc '), '018f4a1e-7c2b-7d3e-8f00-123456789abc');
  for (const bad of [undefined, '', 'not-a-uuid', '3f2504e0-4f89-01d3-9a0c-0305e82c3301', '3f2504e0-4f89-41d3-7a0c-0305e82c3301', 123]) {
    const generated = lib.resolveInquiryId(bad);
    assert.match(generated, UUID_V4, String(bad));
  }
  assert.notEqual(lib.resolveInquiryId(), lib.resolveInquiryId());
});

test('public block and PM body keep click ids and personal data in the right places', () => {
  const attribution = lib.parseAttribution({ attribution_json: { click_ids: { gclid: 'SECRET_GCLID' }, landing_page: '/' } });
  const core = { inquiryId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', receivedAt: NOW.toISOString(), attribution, channel: 'paid' };
  const block = lib.publicAttributionBlock({ ...core, classification: 'valid' });
  assert.ok(!JSON.stringify(block).includes('SECRET_GCLID'));
  assert.ok(!('click_ids' in block) && !('has_record' in block));
  const text = lib.formatLeadBlock(block);
  const lines = text.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '--- MIRASISONE_LEAD_V1 ---');
  assert.equal(lines[2], '--- END MIRASISONE_LEAD_V1 ---');
  assert.equal(JSON.parse(lines[1]).inquiry_id, core.inquiryId);

  const valid = lib.buildPmIngestBody({ ...core, classification: 'valid', hasBudget: true, hasSchedule: false, relayVerified: null });
  assert.equal(valid.click_ids.gclid, 'SECRET_GCLID');
  assert.equal(valid.spam_reason_category, undefined);
  const spam = lib.buildPmIngestBody({ ...core, classification: 'spam', spamReason: 'honeypot', hasBudget: false, hasSchedule: false, relayVerified: false });
  assert.ok(!('click_ids' in spam));
  assert.equal(spam.spam_reason_category, 'honeypot');
});

test('HMAC signatures are sha256=<hex> over "timestamp.body" and verify in constant time', () => {
  const crypto = require('node:crypto');
  const body = '{"a":1}';
  const expected = 'sha256=' + crypto.createHmac('sha256', 'test-secret').update(`1700000000.${body}`).digest('hex');
  assert.equal(lib.signHmac('test-secret', '1700000000', body), expected);
  assert.equal(lib.verifyHmac('test-secret', '1700000000', body, expected), true);
  assert.equal(lib.verifyHmac('test-secret', '1700000000', body + ' ', expected), false);
  assert.equal(lib.verifyHmac('other', '1700000000', body, expected), false);
  assert.equal(lib.verifyHmac('test-secret', '1700000000', body, 'sha256=short'), false);
  assert.equal(lib.verifyHmac('test-secret', '1700000000', body, undefined), false);

  const nowMs = 1700000000 * 1000;
  const check = (over) => lib.verifySignedRequest({ secret: 'test-secret', timestamp: '1700000000', signature: expected, body, nowMs, ...over });
  assert.deepEqual({ ...check({}) }, { ok: true });
  assert.equal(check({ nowMs: nowMs + 299 * 1000 }).ok, true);
  assert.equal(check({ nowMs: nowMs + 301 * 1000 }).reason, 'stale_timestamp');
  assert.equal(check({ signature: null }).reason, 'missing_signature');
  assert.equal(check({ timestamp: 'abc' }).reason, 'bad_timestamp');
  assert.equal(check({ body: '{"a":2}' }).reason, 'bad_signature');
});
