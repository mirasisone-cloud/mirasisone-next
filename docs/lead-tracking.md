# 問い合わせの追跡（inquiry_id・流入元・PM連携）

HP（`/contact`）・屋内LP・屋外LPの問い合わせを共通の `inquiry_id`（UUID）で追い、
流入元ごとに「案件になったか」を後から照合できるようにする仕組み。

- 実装: `src/lib/lead-tracking.ts`（純粋ロジック）、`src/app/api/contact/route.ts`（受付・通知・PM送信・LP中継署名）
- HPのフォーム: `src/components/AdAttribution.tsx`（着地時の記録・構造化）、`src/components/StaticHtmlPage.tsx`（送信）、`src/app/thanks/LeadEvent.tsx`（GA4）
- テスト: `tests/lead-tracking.test.cjs`、`tests/contact-route.test.cjs`、`tests/ad-attribution.test.cjs`

> このファイルに秘密鍵の実値・本番URL・個人情報を書かないこと。

## 守ること（設計の制約）

- **click ID**（`gclid` / `gbraid` / `wbraid` / `msclkid` / `fbclid`）は PM の内部の制限項目にだけ入れる。
  通知メール・自動返信・GA4・ログ・docs には出さない。送信元でも `attribution_json.click_ids` の中にだけ入れる。
- **個人名・メール・電話・会社名・本文**は、PM 台帳・機械可読ブロック・ログへ複製しない
  （通知メールの表には従来どおり載る。これは人が返信するための本文）。
- スパムとして破棄した送信のログは、分類だけの1行 JSON にする。

## 1. 送信元 → `/api/contact`（受け付ける項目）

従来の項目（`overview` / `name` / `email` / `privacy` ほか）はそのまま。以下はすべて任意。

| 項目 | 型 | 検証・サニタイズ |
|---|---|---|
| `inquiry_id` | 文字列 | UUID（バージョン1〜8・RFC 4122 バリアント）なら小文字化して採用。未指定・不正ならサーバーで生成 |
| `source_site` | 文字列 | `hp` / `indoor_lp` / `outdoor_lp`。**自己申告なので信頼規則あり（下記）** |
| `form_name` | 文字列 | `main_contact` / `lp-contact` / `outdoor-contact`。申告値にかかわらず、採用した source_site に対応するものにそろえる |
| `landing_page` | 文字列 | pathname のみ。フルURLなら pathname を抽出、クエリ・ハッシュ除去。`/` 始まり必須、`//`・`\`・空白・制御文字を除去、500文字 |
| `referrer_host` | 文字列 | hostname のみ。フルURLなら抽出、小文字化、ポート除去、ホスト名に使える文字だけ、253文字 |
| `utm_source` / `utm_medium` / `utm_campaign` / `utm_term` / `utm_content` | 文字列 | 制御文字除去・trim・500文字で切り捨て |
| `ad_platform` | 文字列 | `google_ads` / `microsoft_ads` / `meta_ads` / `none` / `unknown`。空文字は click ID・`gad_campaignid` から導出、無ければ `none`。click ID があれば常に導出結果を優先 |
| `gad_campaignid` | 文字列 | 数字のみ・20桁以内。それ以外は破棄 |
| `attribution_json` | JSON文字列 または オブジェクト | 上の項目＋`version:1`・`captured_at`・`click_ids` を持つ。**これが正**で、トップレベルは欠落の補完 |

- `attribution_json.click_ids`: 上記5キーのみ。文字列・制御文字なし・500文字以内・`[A-Za-z0-9._~=-]` のみ。崩れたものは丸ごと破棄
- `attribution_json.captured_at`: ISO 8601。現在+1日を超える未来・90日より古いものは破棄
- 許可していないキーは捨てる。型が違う値は捨てる（問い合わせ自体は落とさない）
- `attribution_json` 以外の項目に文字列以外が来たら従来どおり 400。長さ制限（5000文字）は全項目に効く（オブジェクトは JSON にした長さ）
- 流入元の構造化項目は迷惑判定（本文のURL検査）の対象外（参照元が `share.google` の本物の訪問者を落とさないため）

### source_site の信頼規則（`resolveSourceSite()`）

送信本文の `source_site` は誰でも書ける。LP を名乗る申告（`indoor_lp` / `outdoor_lp`）は、次のどちらかのときだけ採用する。

| Origin（CORS 許可済みのもの） | LP中継署名 | 申告 | 採用する source_site |
|---|---|---|---|
| LP | 問わない | 問わない（一致・不一致・欠落・`hp`） | **Origin の LP**（Origin を正とする） |
| なし・LP以外 | 検証済み（`relay_verified: true`） | `indoor_lp` / `outdoor_lp` | 申告どおり |
| なし・LP以外 | 未検証（`null`）・失敗（`false`） | `indoor_lp` / `outdoor_lp` | `hp` |
| なし・LP以外 | 問わない | `hp`・欠落・不正 | `hp` |

`form_name` は常に採用した source_site に対応するもの（`hp`→`main_contact`、`indoor_lp`→`lp-contact`、`outdoor_lp`→`outdoor-contact`）。
通知メールの機械可読ブロック・PM body・ログの `source_site` はすべてこの結果。
（署名検証の**対象判定**は従来どおり申告の `source_site` でも行う。LP を名乗るのに署名が無ければ `monitor` で記録・`enforce` で 403）

### channel 判定（上から順に評価）

| 条件 | channel |
|---|---|
| click ID または `gad_campaignid` がある | `paid` |
| `utm_*` のどれかがある | `campaign` |
| 参照元が検索エンジン（google / bing / yahoo / duckduckgo / ecosia / brave / baidu / yandex / naver / startpage / qwant） | `organic_search` |
| その他の参照元がある | `referral` |
| 着地の記録はあるが参照元なし | `direct` |
| 着地の記録そのものが無い | `unknown` |

「記録あり」は、`attribution_json` が読めた・流入元のトップレベル項目が1つでも入っている・旧形式の1行（`attribution`）がある、のいずれか。
`source_site` / `form_name` だけでは記録ありとみなさない（送信元が常に付けるため）。

### レスポンス

- 受付成功: `200 { message, inquiry_id, accepted: true }`
- スパム・ハニーポット（成功を装って破棄）: `200 { message }` だけ。`accepted` と `inquiry_id` を返さない
  → HP の画面は `accepted === true` のときだけ `lead_meta` を残すので、GA4 に数えない

## 2. 通知メール・自動返信

- 通知メール: 先頭に「受付番号」行（inquiry_id）。末尾に機械可読ブロック（HTML版は `<pre>` にエスケープして同じもの）。
  既存の「流入元」1行と件名の形式はそのまま。
  ```
  --- MIRASISONE_LEAD_V1 ---
  {"version":1,"inquiry_id":"…","received_at":"…","source_site":"hp","form_name":"main_contact","landing_page":"/","referrer_host":"","utm_source":"","utm_medium":"","utm_campaign":"","utm_term":"","utm_content":"","ad_platform":"none","gad_campaignid":"","channel":"direct","classification":"valid"}
  --- END MIRASISONE_LEAD_V1 ---
  ```
  JSON は必ず1行（改行・行区切り文字は入力の段階で除去している）。click ID・個人情報は入らない。
- 自動返信: 「受付番号」行だけを足す。流入元・click ID・機械可読ブロックは入れない。

## 3. PM ingest 契約（HP → PM）

PM_INQUIRY_INGEST_URL と PM_INQUIRY_INGEST_HMAC_SECRET が**両方**あるときだけ送る。

| 状態 | 動作 |
|---|---|
| 両方なし | 何もしない（導入前と同じ。ログも出さない） |
| 片方だけ | 送らない。`{"event":"pm_ingest_misconfigured","inquiry_id":"…","reason":"partial_env"}` を警告ログ |
| URL が https でない | 送らない（`reason:"insecure_url"`）。`http://localhost` / `127.0.0.1` / `[::1]` だけはローカル検証用に許可 |

### リクエスト

エンドポイントは PM の `POST <PMホスト>/api/inquiries/ingest`（PM branch `feat/lead-tracking-attribution` で実装済み・本番未デプロイ）。
`PM_INQUIRY_INGEST_URL` にはこのパスまで含めた https URL を設定する。

```
POST <PM_INQUIRY_INGEST_URL>   （= <PMホスト>/api/inquiries/ingest）
Content-Type: application/json
Idempotency-Key: <inquiry_id>
X-Mirasisone-Timestamp: <unix秒>
X-Mirasisone-Signature: sha256=<HMAC-SHA256 hex of "<timestamp>.<raw body>">
```

これが正規形式。PM は互換のため `X-Inquiry-Timestamp` / `X-Inquiry-Signature` 等の別名も受けるが、HP は正規形式だけを送る。
署名対象は、送った timestamp の文字列と生の body（送信したバイト列そのまま）。

body（このフラット形式が正）:

```json
{
  "version": 1,
  "inquiry_id": "uuid",
  "received_at": "ISO 8601",
  "classification": "valid | spam",
  "spam_reason_category": "spam のときだけ: honeypot | blocked_host | url_in_field | url_no_japanese",
  "source_site": "hp | indoor_lp | outdoor_lp",
  "form_name": "main_contact | lp-contact | outdoor-contact",
  "landing_page": "", "referrer_host": "",
  "utm_source": "", "utm_medium": "", "utm_campaign": "", "utm_term": "", "utm_content": "",
  "ad_platform": "google_ads | microsoft_ads | meta_ads | none | unknown",
  "gad_campaignid": "",
  "channel": "paid | campaign | organic_search | referral | direct | unknown",
  "captured_at": "ISO 8601 または空文字",
  "click_ids": { "gclid": "…" },
  "has_budget": true,
  "has_schedule": false,
  "relay_verified": "true | false | null"
}
```

- 欠けている文字列項目は `""`。`click_ids` は `valid` のときだけ（`spam` には入れない）。
- 個人名・メール・電話・会社名・本文は入れない。
- `relay_verified`: LP中継署名の結果。`null` は検証していない（モード off・対象外・秘密鍵未設定）。

### PM 側で検証すること

1. `X-Mirasisone-Timestamp` が現在から5分以内（±300秒）
2. `sha256=` + HMAC-SHA256(secret, `${timestamp}.${生のbody}`) の hex と `X-Mirasisone-Signature` を定数時間比較
   （`src/lib/lead-tracking.ts` の `verifySignedRequest()` と同じ手順）
3. `Idempotency-Key`（＝inquiry_id）で重複排除。再送・日次照合で同じ inquiry_id が何度来ても1件にする。
   `Idempotency-Key` が body の `inquiry_id` と食い違えば 400
4. `version` は `1` のみ。`version` があって `1` 以外なら 400
5. body は 64KB まで
6. `click_ids` は制限項目として保存し、一覧・通知・エクスポートに出さない

### PM の応答

| 状態 | 応答 |
|---|---|
| 新規に取り込んだ | `201`（`duplicate: false`） |
| 同じ inquiry_id 等の再送 | `200`（`duplicate: true`） |
| 入力不正（version・Idempotency-Key 不一致など） | `400` |
| 署名不正・時刻ずれ | `401` |
| body が 64KB 超 | `413` |
| PM 側の秘密鍵が未設定 | `503` |

- 応答に click ID の値は含まれない（`hasClickIds` の有無だけ）
- HP は 2xx を成功とみなす。再送するのは 5xx・429・ネットワークエラー・タイムアウトのときだけ（下の「送るタイミング・再送」）。
  400/401/413 は再送しても直らないので再送しない。PM の鍵未設定（503）は1回再送したうえで `pm_ingest_failed` になる

### PM 側での保存

- 項目は camelCase に写す: `source_site`→`sourceSite` など。
  `gad_campaignid`→`campaignId`、`captured_at`→`capturedAt`、`has_budget`→`hasBudget`、`has_schedule`→`hasSchedule`、
  `relay_verified`→`relayVerified`（真偽値以外は `null`）
- `click_ids` は制限項目 `clickIds` にだけ保存する。個人情報は保存しない（そもそも body に無い）
- `channel` は HP が送った値をそのまま使わず、PM が body から**再判定**する。`source_site` / `form_name` だけ、
  または `ad_platform:"none"` だけでは着地の記録なしとみなして `unknown`。着地等の記録があり参照元が無ければ `direct`
  （HP 側の判定規則「channel 判定」と同じ考え方）
- `classification:"valid"` → 台帳の status `new`。`classification:"spam"` → status `spam` で記録し、案件は作らない

### 送るタイミング・再送

- 有効な問い合わせ: 通知メールが送れたあと（自動返信の成否は問わない）。通知メールが失敗したら（502）PMにも送らない
- スパム・ハニーポット: `classification:"spam"` で送る。ただし同じIPから10分5件を超えたら送らない（増幅防止。
  本物の問い合わせのレート制限とは別の入れ物で数えるので、スパムの回数で本物が429になることはない）
- 1回あたり約2.5秒でタイムアウト。ネットワークエラー・タイムアウト・5xx・429 のときだけ約400ms後に**1回だけ**再送（署名は作り直す）
- 最終的に失敗しても、問い合わせの受付・通知は成功のまま。最小ログだけ残す:
  `{"event":"pm_ingest_failed","inquiry_id":"…","status":503}` または `{"event":"pm_ingest_failed","inquiry_id":"…","reason":"timeout|network"}`

### 取りこぼしの復旧（日次照合）

Vercel のサーバーレス関数には永続キューを置けない（関数はリクエストごとに終わり、メモリもインスタンスをまたがない）。
そのため「失敗したら後で送り直す」仕組みはこのリポジトリには無い。代わりに次の3つで照合する。

1. **通知メールの機械可読ブロック**: 有効な問い合わせは必ず通知メールに載る（通知が失敗した問い合わせはそもそも受付失敗）
2. **`pm_ingest_failed` ログ**: どの inquiry_id が PM に届かなかったか
3. **inquiry_id**: PM 側は Idempotency-Key で重複排除するので、同じものを何度取り込んでもよい

運用: 1日1回、前日分の通知メールから `MIRASISONE_LEAD_V1` ブロックを抜き出し、
PM に無い inquiry_id を取り込む。通知メールの宛先は環境変数 `CONTACT_TO_EMAIL`（カンマ区切りで複数可。
未設定なら既定の `company@mirasisone.com`）なので、照合はその受信箱のどれか1つで行う（複数宛先に同じ通知が届くが、
inquiry_id で重複排除されるので二重に取り込んでも1件になる）。click ID はブロックに無いため、復旧分は click ID なしになる
（広告のオフラインコンバージョンに使う場合は、その件だけ手動で補うか諦める）。

## 4. LP中継署名（Turnstile の抜け道対策）

LP（`https://indoor.mirasisone.com` / `https://outdoor.mirasisone.com`）からの送信は CORS で許可しており、
Turnstile を通らない。Origin ヘッダーはサーバー間送信なら偽れるので、LP を名乗るスパムはこの関門を抜けられる。
これを塞ぐため、LP 側のサーバーで署名してもらい `/api/contact` で確かめる。

| 環境変数 | 値 |
|---|---|
| `LP_RELAY_SIGNATURE_MODE` | `off`（既定）/ `monitor` / `enforce` |
| `LP_RELAY_HMAC_SECRET` | LP のサーバー側と共有する秘密鍵 |

- 対象: Origin が LP の送信、または `source_site`（トップレベルか `attribution_json` の中）が `indoor_lp` / `outdoor_lp` の送信
- ヘッダー: `x-mirasisone-relay-timestamp: <unix秒>`、`x-mirasisone-relay-signature: sha256=<HMAC-SHA256 hex of "<timestamp>.<生のbody>">`。時刻ずれは5分まで
- `off`: 検証しない（`relay_verified: null`）
- `monitor`: 検証する。失敗しても通し、`{"event":"relay_signature_invalid","mode":"monitor","reason":"missing_signature|bad_timestamp|stale_timestamp|bad_signature","source_site":"…"}` を残す（`relay_verified: false`）
- `enforce`: 署名なし・不正・時刻ずれを **403** で拒否
- **`enforce` なのに `LP_RELAY_HMAC_SECRET` が無い場合は拒否しない**（警告 `relay_signature_misconfigured` だけ残して通す）。
  理由: 環境変数の入れ忘れひとつで LP の問い合わせが全部止まる。2026-09〜12 に LP の通知が届かず実案件6件を取りこぼした経緯があり、
  「止まる」ほうがスパムを受けるより損が大きい。
- CORS プリフライトの `Access-Control-Allow-Headers` に2つのヘッダーを追加済み

### 前提: LP のブラウザJSには秘密鍵を置けない

LP は静的サイトで、送信はブラウザの `js/main.js` から直接 `/api/contact` へ飛んでいる。
ブラウザに配るJSに秘密鍵を入れても、誰でも読めるので署名の意味が無い。`enforce` にする前に、LP 側で次のどちらかが必要:

- **A. サーバー側で署名する**: Netlify Function（例 `/.netlify/functions/contact-relay`）でフォームを受け、
  そこで署名して `/api/contact` へ転送する。秘密鍵は Netlify の環境変数に置く
  （この場合 Origin は付かないので、`source_site` を必ず送ること。対象判定は `source_site` で行われる）
- **B. LP に Turnstile を入れる**: その場合は route.ts の「LPオリジンは Turnstile 対象外」の扱いを見直す別作業になる

### 有効化の手順

1. 秘密鍵を作る（下の「秘密鍵の作り方」）
2. Vercel（このリポジトリ）に `LP_RELAY_HMAC_SECRET` を設定し、`LP_RELAY_SIGNATURE_MODE=monitor` にする
3. LP 側（A の Netlify Function）に同じ値を設定し、署名して転送するように切り替える
4. 数日 `relay_signature_invalid` ログを見て、本物の LP 送信で失敗が出ていないことを確かめる
5. `LP_RELAY_SIGNATURE_MODE=enforce` にする。戻すときは `monitor` か `off` にするだけ（再デプロイで反映）

## 5. 環境変数と設定手順

| 変数 | 置き場所 | 用途 |
|---|---|---|
| `PM_INQUIRY_INGEST_URL` | Vercel | PM の取り込みエンドポイント。`https://<PMホスト>/api/inquiries/ingest` とパスまで含める |
| `PM_INQUIRY_INGEST_HMAC_SECRET` | Vercel | PM 送信の署名。下の PM 側の変数と**同じ値** |
| `PM_INQUIRY_INGEST_SECRET` | PM サーバー | PM 側の検証用の秘密鍵（正式名）。互換で `PM_INQUIRY_INGEST_HMAC_SECRET` / `INQUIRY_INGEST_HMAC_SECRET` も読む。名前は HP と違うが値は同じにする。未設定だと PM は 503 を返す |
| `LP_RELAY_HMAC_SECRET` | Vercel と LP のサーバー側（Netlify Function）に**同じ値** | LP中継の署名 |
| `LP_RELAY_SIGNATURE_MODE` | Vercel | `off` / `monitor` / `enforce` |

### 秘密鍵の作り方（一般手順）

- 32バイト以上の乱数を16進かbase64にする。例: `openssl rand -hex 32` または
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- PM 用と LP 中継用は**別の値**にする（片方が漏れても、もう片方に波及させない）
- 生成した値は、Vercel のプロジェクト設定（Environment Variables・Production）と、相手側のサーバーの環境変数にだけ入れる
- **GitHub・このdocs・チャット・メール・issue に書かない**。`.env.local` を使うならコミットしない
- 入れ替えるとき: 相手側（PM / LP）を新旧どちらも受け付ける状態にしてから Vercel を切り替え、旧い値を消す

## 6. HP 側の実装（画面）

- `AdAttribution.tsx`:
  - `buildStructuredAttribution(record)` — 保存済みの着地記録を `attribution_json` の形にする。記録が無ければ `null`（`unknown` と `direct` を区別するため）。
    参照元はホスト名だけ、`gad_source` は Google 広告の判定にだけ使い項目には出さない
  - `newInquiryId()` — `crypto.randomUUID`、無ければ `getRandomValues`、それも無ければ `Math.random` で UUID v4
- `StaticHtmlPage.tsx`: 送信ごとに inquiry_id を作り、トップレベルの構造化項目と `attribution_json`（JSON文字列）を添える。
  click ID はトップレベルに出さない。`lead_meta` はレスポンスが `accepted === true` のときだけ保存し、
  inquiry_id（レスポンスのものを正とする）・source_site・form_name を含める
- `LeadEvent.tsx`: GA4 の `generate_lead` / `qualified_lead` に `inquiry_id` と `source_site` を足す（click ID・個人情報は送らない）。
  二重計上は、inquiry_id があれば同じIDの再送だけを止め（`lead_sent_ids`）、無い場合だけ従来の10分の時間窓を使う

## 7. ロールアウト順序

済んでいること:

- HP: このブランチに実装済み（未マージ）
- 屋内LP（`49874b3`）・屋外LP（`f558545`）: トップレベル12項目（`inquiry_id` / `source_site` / `form_name` / `landing_page` / `referrer_host` /
  `utm_*` 5つ / `ad_platform` / `gad_campaignid`）と `attribution_json` 文字列（`version:1`、click_ids はその中だけ）を送る形に実装済み。
  HP が受け付ける形式であることはコード上で確認済み（LP の `ad_platform` 空文字は HP で導出または `none` に正規化）
- PM: 問い合わせ台帳と `POST /api/inquiries/ingest` を PM branch `feat/lead-tracking-attribution` に実装済み（本番未デプロイ）。
  HP の実際の送信形式との突合で、PM 側に互換の受け付けを追加済み

残り（それぞれ承認を取ってから、この順で）:

1. HP のこのブランチを main にマージ＝本番公開（環境変数なしでは PM 送信も署名検証もしない。通知メールに受付番号と機械可読ブロックが増えるだけ）
2. PM を main にマージして本番デプロイ
3. 秘密鍵を作り、PM サーバー（`PM_INQUIRY_INGEST_SECRET`）→ Vercel（`PM_INQUIRY_INGEST_URL` / `PM_INQUIRY_INGEST_HMAC_SECRET`）の順に設定
   （先に PM 側を入れておけば、HP が送り始めた時点で 503 にならない）
4. 本番でテスト送信を1件行い、PM に 201 で入る・再送で 200（duplicate）になる・click ID が一覧に出ないことを確認
5. 日次照合（通知メールのブロック × PM）を回し始める。導入前・導入直後に取りこぼした分の backfill もここで行う
6. LP中継署名: LP 側のサーバー署名（または Turnstile）を用意 → `monitor` → `enforce`

## 8. 未検証事項

- 本番の Resend・PM・LP との結合は未検証。HP↔PM は、HP のロジックで生成した body と署名を PM の検証・ingest（ローカルのテストクライアント）に通す結合確認まで済みで、本番の HTTP 送受信は未確認
- 本番の環境変数は変更していない。PM 送信用の秘密鍵は未作成・未設定（HP・PM とも）。PM の ingest は本番未デプロイ
- 屋内LP・屋外LPの送信形式はコード上の確認のみ。実ブラウザからの送信、Netlify 上の LP、GA4 の `generate_lead` 計上は未検証
- 日次照合・backfill は未実行（手順は「取りこぼしの復旧」にあるが、まだ回していない）
- LP中継署名を使う LP 側のサーバー署名（Netlify Function 等）は未実装。`monitor` / `enforce` はそれができてから
- 約2.5秒×2回の PM 送信は応答を待ってから返すため、PM が落ちているときは問い合わせの応答が最大約5.5秒遅くなる
  （画面のタイムアウトは45秒なので送信失敗にはならない）
- `Origin` を付けない LP のサーバー間中継で `source_site` を送らなかった場合、HP の問い合わせとして扱われる
- **source_site の信頼規則により、Origin を付けない LP 送信は署名が検証できるまで `hp` として記録される。**
  署名モードが `off`（既定）の間に LP をサーバー中継（A案）へ切り替えると、その LP の問い合わせは `hp`・`main_contact` として
  通知・PM に入る。A案へ切り替えるときは先に `LP_RELAY_HMAC_SECRET` を入れて `monitor` 以上にすること
  （署名が正しければ `monitor` でも `relay_verified: true` になり申告が採用される）。現行の LP（ブラウザから Origin 付きで送信）は影響なし
- 信頼規則は実機未検証（テストはモックのリクエストのみ）。本番の LP 送信に実際に `Origin` が付いているかは未確認
- 検索エンジンの判定はホスト名の一覧による近似（一覧にない検索サービスは `referral` になる）
- レート制限（スパムのPM送信制限も含む）はインスタンス単位のベストエフォート
