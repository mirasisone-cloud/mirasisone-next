// 実績詳細ページ（/works/[slug]）と自治体・地方向けページ（/regional）の番人。
// - 実績は /works に掲載済みで、出典の記事があるものだけ
// - 金額・期間は既存の表記（屋内200万円〜・屋外500万円〜・1.5〜3ヶ月・4ヶ月〜半年）だけ
// - 成果の数字（◯人・◯件・◯%・◯倍）を書かない
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(file, requires = {}) {
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module_ = { exports: {} };
  const req = (name) => {
    if (name in requires) return requires[name];
    throw new Error(`unexpected require: ${name}`);
  };
  vm.runInContext(compiled, vm.createContext({ exports: module_.exports, module: module_, require: req }));
  return module_.exports;
}

const homeWorks = JSON.parse(fs.readFileSync('src/content/home-works-data.json', 'utf8'));
const { workCases, workVideoHref } = loadTs('src/content/work-cases.ts', {
  './home-works-data.json': homeWorks,
});
const worksSource = fs.readFileSync('src/content/works.ts', 'utf8');
const worksBody = JSON.parse(worksSource.match(/"body":\s*("(?:[^"\\]|\\.)*")/)[1]);
const workCardTitles = [...worksBody.matchAll(/<h3>([\s\S]*?)<\/h3>/g)].map((m) => m[1].replace(/<[^>]*>/g, '').trim());
const posts = JSON.parse(fs.readFileSync('src/content/blog-posts-data.json', 'utf8'));
const postSlugs = new Set(posts.map((p) => p.slug));

// /works のカード見出しと、詳細ページの対応。ここに無い実績は詳細ページを作らない
const CARD_FOR_CASE = {
  whitely: '小人シェフのレストラン @渋谷 Whitely',
  'wanote-azabu': '麻布 和ノ音',
  'expo-osaka-healthcare-pavilion': '大阪万博 大阪ヘルスケアパビリオン',
  'ken-by-kamatsuda-dubai': 'KEN by Kamatsuda @Dubai',
  'transit-5915-manila': 'Transit 5915 @Metro Manila',
  'yakiniku-37-west-ny': 'YAKINIKU 37 west NY',
  'shin-okubo-sync-vision': '新大久保サイネージ',
  'ringerhut-kaki-champon-cm': 'リンガーハット CM',
};

const caseText = (c) =>
  [c.title, c.place, c.answer, c.description, ...c.challenges, ...c.did, ...c.points, c.image.alt].join('\n');

test('実績は /works に掲載済みのものだけ', () => {
  assert.ok(workCases.length > 0);
  for (const c of workCases) {
    const card = CARD_FOR_CASE[c.slug];
    assert.ok(card, `${c.slug} は対応表にない（公開済みの実績か確認してから追加すること）`);
    assert.ok(workCardTitles.includes(card), `${c.slug} のカード「${card}」が /works にない`);
  }
});

test('slug はURLに使える文字だけで、重複しない', () => {
  const slugs = workCases.map((c) => c.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const slug of slugs) assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test('出典の記事と画像が実在する', () => {
  for (const c of workCases) {
    assert.ok(c.sources.length > 0, `${c.slug} に出典がない`);
    for (const s of c.sources) assert.ok(postSlugs.has(s.slug), `${c.slug} の出典 ${s.slug} が記事にない`);
    assert.ok(fs.existsSync(path.join('public', c.image.src)), `${c.slug} の画像 ${c.image.src} がない`);
    assert.ok(c.image.alt.length > 0, `${c.slug} の画像に alt がない`);
  }
});

test('課題・やったこと・直接回答がそろっている', () => {
  for (const c of workCases) {
    assert.ok(c.answer.length >= 40, `${c.slug} の直接回答が短すぎる`);
    assert.ok(c.description.length >= 40 && c.description.length <= 140, `${c.slug} の description の長さ`);
    assert.ok(c.challenges.length >= 1, `${c.slug} に課題がない`);
    assert.ok(c.did.length >= 1, `${c.slug} にやったことがない`);
  }
});

test('映像リンクは /works・トップと同じURL', () => {
  for (const c of workCases) {
    if (c.worksTitle === null) continue;
    const href = workVideoHref(c);
    assert.ok(href, `${c.slug} の worksTitle「${c.worksTitle}」が home-works-data.json にない`);
  }
});

test('実績詳細に金額・成果の数字を書いていない', () => {
  for (const c of workCases) {
    const text = caseText(c);
    assert.doesNotMatch(text, /円/, `${c.slug} に金額がある`);
    assert.doesNotMatch(text, /\d[\d,.]*\s*(?:人|名|件|組|%|％|倍|万)/, `${c.slug} に成果の数字がある`);
  }
});

test('/regional の金額・期間は既存の表記だけ', () => {
  const src = fs.readFileSync('src/app/regional/page.tsx', 'utf8');
  const amounts = [...src.matchAll(/(\d[\d,]*)万円/g)].map((m) => m[1]);
  assert.ok(amounts.length > 0);
  for (const a of amounts) assert.ok(['200', '500'].includes(a), `想定外の金額 ${a}万円`);
  assert.match(src, /税抜/);
  const months = [...src.matchAll(/(\d[\d.]*(?:〜\d[\d.]*)?)ヶ月/g)].map((m) => m[1]);
  for (const m of months) assert.ok(['1.5〜3', '1.5', '3', '4'].includes(m), `想定外の期間 ${m}ヶ月`);
  assert.doesNotMatch(src, /\d[\d,.]*\s*(?:人|名|件|%|％|倍)/, '成果の数字がある');
  assert.match(src, /日本の夜から、/);
  assert.match(src, /href="\/contact"/);
});

test('llms.txt に追加ページが載っている', () => {
  const llms = fs.readFileSync('public/llms.txt', 'utf8');
  assert.match(llms, /https:\/\/mirasisone\.com\/regional/);
  for (const c of workCases) assert.ok(llms.includes(`https://mirasisone.com/works/${c.slug}`), `${c.slug} が llms.txt にない`);
});
