// 流入元の記録ロジックを、ブラウザを立てずに検証する。
// window / document / sessionStorage を偽装して実際のコードを動かす。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('src/components/AdAttribution.tsx', 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;

const ORIGIN = 'https://mirasisone.com';

function load({ search = '', referrer = '', pathname = '/', storage = null, storageThrows = false, crypto = globalThis.crypto } = {}) {
  const store = new Map(Object.entries(storage ?? {}));
  const sessionStorage = {
    getItem(key) { if (storageThrows) throw new Error('blocked'); return store.has(key) ? store.get(key) : null; },
    setItem(key, v) { if (storageThrows) throw new Error('blocked'); store.set(key, v); },
  };
  const module = { exports: {} };
  const context = vm.createContext({
    exports: module.exports, module,
    require: (name) => (name === 'react' ? { useEffect() {} } : require(name)),
    window: { location: { search, pathname, origin: ORIGIN }, sessionStorage },
    document: { referrer },
    URLSearchParams, URL, JSON, Date, Object,
    ...(crypto ? { crypto } : {}),
  });
  vm.runInContext(compiled, context);
  return { api: module.exports, store };
}

test('a Google Ads landing is recorded with its campaign id', () => {
  const { api, store } = load({
    search: '?gad_source=1&gad_campaignid=24247049403&gbraid=0AAAAA-Ozck5f',
    referrer: 'https://www.google.com/',
  });
  const record = api.captureAdAttribution();
  assert.ok(record, '広告着地が記録されていない');
  assert.equal(record.params.gad_campaignid, '24247049403');
  assert.equal(record.params.gbraid, '0AAAAA-Ozck5f');
  assert.equal(record.referrer, 'https://www.google.com/');
  assert.ok(store.has('mrs_attr'), 'sessionStorage に保存されていない');
  assert.equal(api.formatAdAttribution(record), 'Google広告 / キャンペーンID 24247049403 / 着地 /');
});

test('first touch wins so moving to /contact does not overwrite the ad landing', () => {
  const first = JSON.stringify({ params: { gclid: 'abc' }, landing: '/', at: '2026-11-02T00:00:00.000Z' });
  const { api, store } = load({ search: '', pathname: '/contact', storage: { mrs_attr: first } });
  assert.equal(api.captureAdAttribution(), null, '既存の記録を上書きしてはいけない');
  assert.equal(store.get('mrs_attr'), first);
});

// 2026-12-07 に「パラメータも参照元も無い訪問も記録する」へ変えた（AdAttribution.tsx のコメント参照）。
// このテストは変更前の挙動のままだったので、いまの仕様に合わせる。
test('an internal referrer is not stored as a referrer and a plain visit is recorded as direct', () => {
  const internal = load({ referrer: ORIGIN + '/works' });
  const internalRecord = internal.api.captureAdAttribution();
  assert.ok(internalRecord);
  assert.equal(internalRecord.referrer, undefined, '自サイト内の遷移は流入元ではない');
  assert.equal(Object.keys(internalRecord.params).length, 0);

  const direct = load({});
  const directRecord = direct.api.captureAdAttribution();
  assert.ok(directRecord, 'パラメータも参照元も無い訪問も記録する（直接流入として区別するため）');
  assert.equal(directRecord.referrer, undefined);
  assert.equal(Object.keys(directRecord.params).length, 0);
  assert.equal(direct.api.formatAdAttribution(directRecord).startsWith('直接流入'), true);
});

test('an organic search landing is recorded by its referrer alone', () => {
  const { api } = load({ referrer: 'https://www.bing.com/search', pathname: '/contact' });
  const record = api.captureAdAttribution();
  assert.ok(record);
  // VM 内で作られたオブジェクトは prototype が別realmのため deepStrictEqual では比較できない。
  // 中身が空であることだけを見る。
  assert.equal(Object.keys(record.params).length, 0);
  assert.equal(api.formatAdAttribution(record), '参照元 https://www.bing.com/search / 着地 /contact');
});

test('utm parameters are formatted when no click id is present', () => {
  const { api } = load({ search: '?utm_source=newsletter&utm_medium=email&utm_campaign=autumn' });
  const record = api.captureAdAttribution();
  assert.equal(
    api.formatAdAttribution(record),
    'utm_source=newsletter / utm_campaign=autumn / utm_medium=email / 着地 /',
  );
});

test('blocked storage never throws and never breaks the enquiry', () => {
  const { api } = load({ search: '?gclid=abc', storageThrows: true });
  assert.equal(api.captureAdAttribution(), null);
  assert.equal(api.readAdAttribution(), null);
});

test('a corrupt stored record reads as absent rather than throwing', () => {
  const { api } = load({ storage: { mrs_attr: 'not json' } });
  assert.equal(api.readAdAttribution(), null);
  assert.equal(api.formatAdAttribution(null), '記録なし');
});

// 2027-01 追加。/api/contact へ送る構造化した流入元（attribution_json）
test('structured attribution keeps click ids inside click_ids and reduces the referrer to a hostname', () => {
  const { api } = load({
    search: '?gad_source=1&gad_campaignid=24247049403&gclid=TESTGCLID&utm_source=google&utm_medium=cpc',
    referrer: 'https://WWW.Google.co.jp/search?q=private+query',
    pathname: '/works',
  });
  const structured = api.buildStructuredAttribution(api.captureAdAttribution());
  assert.equal(structured.version, 1);
  assert.equal(structured.source_site, 'hp');
  assert.equal(structured.form_name, 'main_contact');
  assert.equal(structured.landing_page, '/works');
  assert.equal(structured.referrer_host, 'www.google.co.jp', '参照元はホスト名だけ（検索語を持ち出さない）');
  assert.equal(structured.utm_source, 'google');
  assert.equal(structured.utm_medium, 'cpc');
  assert.equal(structured.gad_campaignid, '24247049403');
  assert.equal(structured.ad_platform, 'google_ads');
  assert.equal(structured.click_ids.gclid, 'TESTGCLID');
  assert.match(structured.captured_at, /^\d{4}-\d{2}-\d{2}T/);

  const { click_ids: clickIds, ...rest } = structured;
  assert.ok(!JSON.stringify(rest).includes('TESTGCLID'), 'click ID は click_ids の外に出さない');
  assert.ok(!('gad_source' in structured), 'gad_source は構造化項目に出さない');
  assert.equal(Object.keys(clickIds).length, 1);
});

test('structured attribution derives the ad platform and returns null without a record', () => {
  const platform = (search) => {
    const { api } = load({ search });
    return api.buildStructuredAttribution(api.captureAdAttribution()).ad_platform;
  };
  assert.equal(platform('?gad_source=1'), 'google_ads', 'gad_source だけでも Google 広告と判定する');
  assert.equal(platform('?msclkid=m1'), 'microsoft_ads');
  assert.equal(platform('?fbclid=f1'), 'meta_ads');
  assert.equal(platform('?utm_source=newsletter'), 'none');
  assert.equal(platform(''), 'none');

  const { api } = load({ referrer: 'not a url' });
  assert.equal(api.buildStructuredAttribution(api.captureAdAttribution()).referrer_host, '');
  assert.equal(api.buildStructuredAttribution(null), null, '記録なし（unknown）と直接流入（direct）を区別する');
});

test('newInquiryId returns a UUID v4, with and without crypto.randomUUID', () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const native = load().api;
  assert.match(native.newInquiryId(), UUID_V4);
  assert.notEqual(native.newInquiryId(), native.newInquiryId());

  let filled = 0;
  const getRandomValuesOnly = load({ crypto: { getRandomValues: (bytes) => { filled += 1; return globalThis.crypto.getRandomValues(bytes); } } }).api;
  assert.match(getRandomValuesOnly.newInquiryId(), UUID_V4);
  assert.equal(filled, 1, 'randomUUID が無ければ getRandomValues で組み立てる');

  const noCrypto = load({ crypto: null }).api;
  assert.match(noCrypto.newInquiryId(), UUID_V4);
});

test('over-long values are truncated so the API length limit is never hit', () => {
  const { api } = load({ search: '?gclid=' + 'x'.repeat(6000), referrer: 'https://e.test/' + 'y'.repeat(6000) });
  const record = api.captureAdAttribution();
  assert.equal(record.params.gclid.length, 500);
  assert.equal(record.referrer.length, 500);
});
