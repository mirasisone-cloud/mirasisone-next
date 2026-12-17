<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

<!-- BEGIN:mirasisone-content-rules -->
# このリポジトリの決まり

## 公開の仕組み

`main` への push が、そのまま本番公開（https://mirasisone.com）です。
Vercelが自動でビルドして2〜4分で反映します。ステージング環境はありません。
**確認せずに main へ push しないこと。**

## コンテンツの置き場

管理画面（CMS）もDBもありません。本文はすべて `src/content/` の中です。

| ファイル | 中身 |
|---|---|
| `blog-posts-data.json` | 記事（1.2MB）。1記事＝1オブジェクト |
| `home-works-data.json` | 実績15件。トップと `/works` が共用 |
| `top.ts` `company.ts` `works.ts` `price.ts` `contact.ts` | 各ページ。HTML/CSS/JSの文字列 |
| `seo-url-inventory.ts` | 旧URLと新URLの対応表 |
| `structured-data.ts` | JSON-LD |

## 記事の本文ブロック（8種類のみ）

```
{ "type": "heading", "level": 2|3|4, "text": "" }
{ "type": "p",     "text": "" }                     ← プレーンテキストのみ
{ "type": "list",  "items": [] }                     ← 項目の先頭に記号を入れない
{ "type": "table", "header": [], "rows": [[]] }      ← header は省略可
{ "type": "image", "src": "/images/blog/x.png", "alt": "" }   ← alt 必須
{ "type": "quote", "text": "" }
{ "type": "link",  "text": "", "href": "" }          ← 文中リンクは不可。独立した行
{ "type": "youtube", "url": "" }
```

`src/app/post/[slug]/page.tsx` が `{block.text}` でそのまま出すため、
`p` にHTMLタグを書くと文字として表示されます。文中リンクが必要なら `link` ブロックを使うこと。

## してはいけないこと

- **`blog-posts-data.json` を全文書き直さない。** 1.2MBあり、GitHub上で直接編集することも
  あるため、該当記事の `"content": [...]` だけを差し替える。全体を `JSON.stringify` で
  書き直すと差分が巨大化して衝突する
- **`slug` を後から変えない。** 公開済みURLが404になり、検索順位も失う
- **見出しの段を飛ばさない。** 記事タイトルがh1なので本文はh2から。h2→h3→h4の順
  （飛ばすとLighthouseの heading-order で落ちる）
- **1つの文を2つの段落に分けない。** Wix由来で割れていたものは2026-12-09に修正済み
- 改行コードはCRLF/LF混在。編集スクリプトはハンクごとに判定すること

## `.ts` のページファイル

中身はJSONエスケープされたHTML/CSS/JSの文字列で、**改行が `\n` という2文字**で
入っています。`perl -0ne` などの行指向ツールでは一致しません。
Nodeで文字列置換するのが確実です。

## フォームを変えるとき

必須項目は `src/content/contact.ts`（画面側）と `src/app/api/contact/route.ts`（送信側）の
両方にあります。片方だけ変えると、画面では送信できてAPIで400になります。

## ビルド前の検証

`npm run build` の前に `scripts/validate-content.mjs` が自動実行されます（`prebuild`）。
JSONが壊れていればビルドが止まり、本番は直前の状態のまま残ります。
手元で確かめるときは `npm run validate:content`。
<!-- END:mirasisone-content-rules -->
