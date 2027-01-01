import { NextResponse } from "next/server";
// テストハーネスで差し替えられるよう、エイリアス（@/）ではなく相対パスで読む
import {
  LP_ORIGIN_SITES,
  buildPmIngestBody,
  classifyChannel,
  formatLeadBlock,
  parseAttribution,
  publicAttributionBlock,
  resolveInquiryId,
  signHmac,
  verifySignedRequest,
  type Channel,
  type LeadAttribution,
  type PublicLeadBlock,
  type SourceSite,
} from "../../../lib/lead-tracking";

/**
 * 2027-01 追加。流入元の構造化項目（docs/lead-tracking.md）。
 * 屋内LPは実装済みで、HP（StaticHtmlPage）も同じ形で送る。どれも任意項目。
 * attribution_json が正で、トップレベルは欠落の補完に使う。
 */
type StructuredAttributionFields = {
  inquiry_id?: string;
  source_site?: string;
  form_name?: string;
  landing_page?: string;
  referrer_host?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  ad_platform?: string;
  gad_campaignid?: string;
  /** JSON文字列またはオブジェクト（version:1）。click ID はこの中の click_ids にだけ入る */
  attribution_json?: string | Record<string, unknown>;
};

/** 構造化項目のキー。迷惑判定（本文のURL検査）の対象にはしない */
const STRUCTURED_KEYS = new Set<string>([
  "inquiry_id", "source_site", "form_name", "landing_page", "referrer_host",
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "ad_platform", "gad_campaignid", "attribution_json",
]);

type ContactPayload = StructuredAttributionFields & {
  consultation?: string;
  overview?: string;
  status?: string;
  schedule?: string;
  budget?: string;
  location?: string;
  /** 会社名・団体名。個人からの相談もあるため任意（必須判定には入れない） */
  company?: string;
  /** 企業HPのURL。任意。URLを入れる欄なので NO_URL_FIELDS には入れない */
  company_url?: string;
  name?: string;
  kana?: string;
  email?: string;
  privacy?: string;
  /**
   * 着地時に拾った流入元を1行にしたもの（src/components/AdAttribution.tsx が作る）。
   * 画面の入力項目ではないため必須判定にも入れない。通知メールにだけ載せる。
   */
  attribution?: string;
  /** ハニーポット。人間には見えない項目なので、埋まっていればボット */
  company_website?: string;
};

// 2026-10-29: 初回の問い合わせで必須9項目は重く、離脱の主因と判断したため
// overview / name / email の3つ（＋別途検証している privacy）だけを必須にした。
// 画面側（src/content/contact.ts）の required とバッジ表記も同じ内容に合わせてある。
// 片方だけ変えると、画面では送れてもここで400になるので必ず両方そろえること。
const requiredFields: Array<keyof ContactPayload> = [
  "overview",
  "name",
  "email",
];

/** 会社の受信先。環境変数 CONTACT_TO_EMAIL が未設定でも正しい宛先に届くようにする */
const FALLBACK_TO_EMAIL = "company@mirasisone.com";

/**
 * 通知の宛先。CONTACT_TO_EMAIL はカンマ区切りで複数指定できる。
 * Resend は複数宛先を配列で受け取る仕様のため、ここで配列に分解する
 * （company@ が迷惑メールに振り分けられても気づけるよう、Gmail にも同時に送る運用）。
 */
function notificationRecipients() {
  const list = (process.env.CONTACT_TO_EMAIL ?? FALLBACK_TO_EMAIL)
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
  return list.length > 0 ? list : [FALLBACK_TO_EMAIL];
}
/**
 * 自動投稿（スパム）判定。2026-12-27 夜から share.google のリンクを貼る投稿が
 * 10分間隔で届き、12-28 には本物の相談が受信箱で完全に埋もれていた。
 * ハニーポット（company_website）は埋められず、1件ずつ間隔を空けてくるので
 * レート制限にも掛からない。
 *
 * 本物を落とさないことを優先し、人間ならまず書かない形だけを対象にする。
 *   0. どこかに share.google のリンクがある
 *   1. お名前・ふりがな・実施場所・会社名にURLが入っている
 *   2. プロジェクト概要にURLがあり、かつ入力全体に日本語が1文字も無い
 * 2027-01: 落とした内容の全文ログは廃止した（本文・個人情報をログに残さない）。
 * 理由の分類と inquiry_id だけを1行JSONで残し、PM にも spam として送る。
 */
const NO_URL_FIELDS: Array<keyof ContactPayload> = ["name", "kana", "location", "company"];
/**
 * スキーム付きURL・裸の www.・「ドメイン/パス」の3つを見る。
 * 3つめが無いと `share.google/xxx` と書き換えるだけで素通りする。
 * 「.com」単体（スラッシュなし）は会社名に出てくるので対象にしない。
 */
const URL_PATTERN = /https?:\/\/|\bwww\.|[a-z0-9][a-z0-9-]*\.[a-z]{2,}\//i;
/** この連続投稿が使っているリンク短縮。どの項目にあっても自動投稿とみなす */
const BLOCKED_HOSTS = /share\.google/i;
/** ひらがな・カタカナ・漢字のいずれか */
const JAPANESE_PATTERN = /[\u3041-\u3096\u30A1-\u30FA\u4E00-\u9FFF]/;

/** 破棄理由の分類。ログと PM にはこの分類だけを出す（項目名や本文は出さない） */
type SpamReasonCode = "honeypot" | "blocked_host" | "url_in_field" | "url_no_japanese";

/** 自動投稿なら理由の分類、そうでなければ null */
function spamReason(payload: ContactPayload): SpamReasonCode | null {
  // 構造化項目（流入元）は人が書く欄ではないので見ない。
  // 参照元が share.google の本物の訪問者を落とさないため。
  const typed = Object.entries(payload).filter(([key]) => !STRUCTURED_KEYS.has(key));
  if (typed.some(([, entry]) => BLOCKED_HOSTS.test(String(entry ?? "")))) {
    return "blocked_host";
  }

  for (const key of NO_URL_FIELDS) {
    if (URL_PATTERN.test(value(payload, key))) return "url_in_field";
  }

  const overview = value(payload, "overview");
  const everything = NO_URL_FIELDS.map((key) => value(payload, key)).join("") + overview;
  if (URL_PATTERN.test(overview) && !JAPANESE_PATTERN.test(everything)) return "url_no_japanese";

  return null;
}

/** 1項目あたりの最大文字数（極端に長い投稿を弾く） */
const MAX_FIELD_LENGTH = 5000;

function value(payload: ContactPayload, key: keyof ContactPayload) {
  return String(payload[key] ?? "").trim();
}

/** 任意項目が空のとき、通知メールの欄が空白にならないようにする表示用 */
function display(payload: ContactPayload, key: keyof ContactPayload) {
  return value(payload, key) || "未記入";
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

/** 同一IPからの連投を抑える簡易レート制限（インスタンス単位・ベストエフォート） */
const recentSubmissions = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;

/**
 * 破棄したスパムを PM へ送る回数の制限。仕組みは上と同じだが、入れ物は分ける
 * （スパムの回数で、同じIPから来る本物の問い合わせを429にしないため）。
 */
const recentSpamForwards = new Map<string, number[]>();

function isRateLimited(ip: string, bucket: Map<string, number[]> = recentSubmissions) {
  const now = Date.now();
  const history = (bucket.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  history.push(now);
  bucket.set(ip, history);

  if (bucket.size > 500) {
    for (const [key, times] of bucket) {
      if (times.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) bucket.delete(key);
    }
  }

  return history.length > RATE_LIMIT_MAX;
}

function clientIp(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

/**
 * Cloudflare Turnstile（人かどうかの確認）。
 *
 * 2026-12-28 に追加。12/27 から機械的なスパムが始まり、12/27 だけで34件、
 * 12月の送信100件のうち56件がスパムだった（本文に share.google のリンクと英文の
 * 釣り文句が入る同じ型）。ハニーポットは埋めずに素通りし、10〜11分おきに1件ずつ
 * 送ってくるのでレート制限（10分5件）にも引っかかっていない。
 *
 * TURNSTILE_SECRET_KEY が未設定のあいだは検証そのものを行わない。
 * キーを入れるまでフォームが止まることはない。
 */
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** Turnstile のウィジェットが作る入力項目の名前（固定） */
const TURNSTILE_FIELD = "cf-turnstile-response";

async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  // 画面にウィジェットが出ていなければトークンは作られない。
  // 秘密鍵だけ先に設定されるとフォームが全部弾かれてしまうので、
  // サイトキーと秘密鍵の両方がそろっているときだけ検証する。
  if (!secret || !process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return true;
  if (!token) return false;

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip !== "unknown") body.set("remoteip", ip);
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
    });
    const data = (await response.json()) as { success?: boolean };
    return data?.success === true;
  } catch {
    // Cloudflare に届かないときは通す。スパムを1件受けるより、
    // 本物の問い合わせを1件落とすほうが損が大きい
    return true;
  }
}

/**
 * 送信内容からトークンだけを取り出す。
 * 本体の処理（handleJsonPost）は中身を知らないままにしたいので、
 * clone したほうを読んで、元のリクエストには手をつけない。
 */
async function readTurnstileToken(request: Request, native: boolean) {
  try {
    const copy = request.clone();
    if (native) {
      const raw = (await copy.formData()).get(TURNSTILE_FIELD);
      return typeof raw === "string" ? raw : "";
    }
    const json = (await copy.json()) as Record<string, unknown> | null;
    const raw = json?.[TURNSTILE_FIELD];
    return typeof raw === "string" ? raw : "";
  } catch {
    return "";
  }
}

/**
 * 稼働中のキャンペーンID。通知メールで「どのキャンペーン由来か」をその場で読めるようにする。
 * ここに無いIDはそのまま数字で表示する（新しいキャンペーンを作っても壊れない）。
 */
const CAMPAIGN_NAMES: Record<string, string> = {
  "23907107518": "プロジェクションマッピング_検索（主力）",
  "24247049403": "屋内_プロジェクションマッピング_検索",
};

/** 流入元の文字列に含まれるキャンペーンIDを、読める名前に置き換える */
function withCampaignName(attribution: string) {
  return attribution.replace(/キャンペーンID (\d+)/, (whole, id: string) => {
    const name = CAMPAIGN_NAMES[id];
    return name ? `キャンペーン ${name}（${id}）` : whole;
  });
}

/**
 * 通知メールの件名に、仕分けに必要な事実だけを並べる。
 *
 * 2026-12-06 まで件名は「【MIRASISONE】お問い合わせ: ○○ 様」で固定だった。
 * 実際の相談も、制作会社からの営業の売り込みも、受信箱では見分けがつかない。
 * 2026-11-05〜12-04 の30日で form@ 宛ての送信は34件あり、その多くが営業だった
 * （12/1に3件、12/3に1件、12/4に3件、12/5に1件）。
 * その結果、11/25に届いた広告由来の相談が11日間気づかれないままになっていた。
 *
 * ここでは「営業かどうか」の判定はしない。判定を誤ると本物の相談を
 * 埋もれさせてしまい、いま起きている問題をかえって悪くする。
 * 代わりに、営業の送信にはまず入っていない項目（ご予算・実施予定時期・流入元）が
 * 入っているかどうかを、件名にそのまま出す。判断は人がする。
 */
function buildSubject(payload: ContactPayload) {
  /** 件名は受信箱で途中までしか見えないので、1項目を短く切る */
  const brief = (text: string, max = 14) =>
    text.length > max ? `${text.slice(0, max)}…` : text;

  const marks: string[] = [];
  // 広告クリック（gclid など）が残っているときだけ「広告」と付ける。
  // 2026-12-15: 12/7 から直接流入も流入元として記録するようになり、
  // 「流入元がある＝広告」では全件に付いてしまっていたので、広告の識別子で判定する。
  if (/^(Google|Microsoft|Meta)広告/.test(value(payload, "attribution"))) marks.push("広告");
  const budget = value(payload, "budget");
  const schedule = value(payload, "schedule");
  if (budget) marks.push(brief(budget));
  if (schedule) marks.push(brief(schedule));

  const name = value(payload, "name");
  const detail = marks.length > 0 ? marks.join("｜") : "必須項目のみ";
  return `【MIRASISONE】${name} 様｜${detail}`;
}
/**
 * 通知メールの本文。
 * 2027-01: 先頭に「受付番号」（inquiry_id）、末尾に機械可読ブロックを足した。
 * ブロックは PM の日次照合・復旧に使う（docs/lead-tracking.md）。click ID と個人情報は入れない。
 */
function buildMessage(payload: ContactPayload, lead: PublicLeadBlock) {
  const attribution = value(payload, "attribution");
  const rows = [
    ["受付番号", lead.inquiry_id],
    ["ご相談内容", display(payload, "consultation")],
    ["プロジェクト概要", value(payload, "overview")],
    ["ご相談ステータス", display(payload, "status")],
    ["実施予定時期", display(payload, "schedule")],
    ["ご予算", display(payload, "budget")],
    ["実施場所", value(payload, "location") || "未入力"],
    // 2026-12-22 追加。案件管理で会社ごとにまとめられるようにする
    ["会社名", display(payload, "company")],
    // 企業HPのURL（任意）。会社の事業内容を事前に確認するために載せる
    ["企業HPのURL", display(payload, "company_url")],
    ["お名前", value(payload, "name")],
    ["ふりがな", display(payload, "kana")],
    ["メールアドレス", value(payload, "email")],
    // 2026-11-02 追加。広告由来かどうかを後から追いかけられるようにする
    ["流入元", attribution ? withCampaignName(attribution) : "記録なし"],
  ];

  const block = formatLeadBlock(lead);
  const text = rows.map(([label, rowValue]) => `${label}: ${rowValue}`).join("\n") + `\n\n${block}\n`;
  const html = `
    <h2>MIRASISONE お問い合わせ</h2>
    <table cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:720px">
      ${rows
        .map(
          ([label, rowValue]) => `
            <tr>
              <th align="left" style="border:1px solid #d7e3ec;background:#f6fbff;width:180px">${escapeHtml(label)}</th>
              <td style="border:1px solid #d7e3ec;white-space:pre-wrap">${escapeHtml(rowValue)}</td>
            </tr>
          `,
        )
        .join("")}
    </table>
    <pre style="margin-top:24px;font-size:11px;color:#667085;white-space:pre-wrap;word-break:break-all">${escapeHtml(block)}</pre>
  `;

  return { text, html };
}

/** 送信者への自動返信メール。受付番号だけを足す（流入元・click ID は入れない） */
function buildAutoReply(payload: ContactPayload, inquiryId: string) {
  const name = value(payload, "name");
  const text = `${name} 様

このたびはMIRASISONEへお問い合わせいただき、誠にありがとうございます。
以下の内容で承りました。内容を確認のうえ、2営業日以内に担当者よりご連絡いたします。

──────────────────
受付番号: ${inquiryId}
ご相談内容: ${display(payload, "consultation")}
実施予定時期: ${display(payload, "schedule")}
ご予算: ${display(payload, "budget")}
実施場所: ${value(payload, "location") || "未入力"}

プロジェクト概要:
${value(payload, "overview")}
──────────────────

※このメールは自動送信です。ご返信いただいても対応いたしかねます。
　お急ぎの場合は ${FALLBACK_TO_EMAIL} までご連絡ください。

MIRASISONE
${FALLBACK_TO_EMAIL}
`;

  const html = `
    <p>${escapeHtml(name)} 様</p>
    <p>このたびはMIRASISONEへお問い合わせいただき、誠にありがとうございます。<br>
    以下の内容で承りました。内容を確認のうえ、2営業日以内に担当者よりご連絡いたします。</p>
    <table cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:640px">
      <tr><th align="left" style="border:1px solid #d7e3ec;background:#f6fbff;width:150px">受付番号</th><td style="border:1px solid #d7e3ec">${escapeHtml(inquiryId)}</td></tr>
      <tr><th align="left" style="border:1px solid #d7e3ec;background:#f6fbff">ご相談内容</th><td style="border:1px solid #d7e3ec">${escapeHtml(display(payload, "consultation"))}</td></tr>
      <tr><th align="left" style="border:1px solid #d7e3ec;background:#f6fbff">実施予定時期</th><td style="border:1px solid #d7e3ec">${escapeHtml(display(payload, "schedule"))}</td></tr>
      <tr><th align="left" style="border:1px solid #d7e3ec;background:#f6fbff">ご予算</th><td style="border:1px solid #d7e3ec">${escapeHtml(display(payload, "budget"))}</td></tr>
      <tr><th align="left" style="border:1px solid #d7e3ec;background:#f6fbff">実施場所</th><td style="border:1px solid #d7e3ec">${escapeHtml(value(payload, "location") || "未入力")}</td></tr>
      <tr><th align="left" style="border:1px solid #d7e3ec;background:#f6fbff">プロジェクト概要</th><td style="border:1px solid #d7e3ec;white-space:pre-wrap">${escapeHtml(value(payload, "overview"))}</td></tr>
    </table>
    <p style="color:#667085;font-size:13px">※このメールは自動送信です。ご返信いただいても対応いたしかねます。<br>
    お急ぎの場合は ${FALLBACK_TO_EMAIL} までご連絡ください。</p>
    <p style="color:#233f86"><strong>MIRASISONE</strong><br>${FALLBACK_TO_EMAIL}</p>
  `;

  return { text, html };
}

type SendArgs = {
  apiKey: string;
  from: string;
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
};

async function sendEmail({ apiKey, from, to, subject, text, html, replyTo }: SendArgs) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to, subject, text, html, reply_to: replyTo }),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`Resend ${response.status}: ${await response.text()}`);
  }

  return response;
}

/** ログは1行JSON。本文・個人情報・click ID は決して入れない */
function logEvent(level: "warn" | "error", event: Record<string, unknown>) {
  console[level](JSON.stringify(event));
}

/**
 * PM（案件管理）への送信。docs/lead-tracking.md の「PM ingest 契約」。
 *
 * PM_INQUIRY_INGEST_URL と PM_INQUIRY_INGEST_HMAC_SECRET が両方そろったときだけ送る。
 * 両方無い＝導入前なので何もしない。片方だけ＝設定不備なので inquiry_id だけ警告に残す。
 * 失敗しても問い合わせの受付・通知には影響させない（通知メールの機械可読ブロックで復旧できる）。
 */
const PM_TIMEOUT_MS = 2500;
const PM_RETRY_DELAY_MS = 400;

type PmConfig = { url: string; secret: string };

function pmConfig(inquiryId: string): PmConfig | null {
  const url = process.env.PM_INQUIRY_INGEST_URL?.trim();
  const secret = process.env.PM_INQUIRY_INGEST_HMAC_SECRET?.trim();
  if (!url && !secret) return null;
  if (!url || !secret) {
    logEvent("warn", { event: "pm_ingest_misconfigured", inquiry_id: inquiryId, reason: "partial_env" });
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    logEvent("warn", { event: "pm_ingest_misconfigured", inquiry_id: inquiryId, reason: "invalid_url" });
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    logEvent("warn", { event: "pm_ingest_misconfigured", inquiry_id: inquiryId, reason: "insecure_url" });
    return null;
  }
  return { url: parsed.toString(), secret };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 1回だけ再送する（ネットワークエラー・タイムアウト・5xx・429）。成功したら true */
async function sendToPm(config: PmConfig, body: ReturnType<typeof buildPmIngestBody>): Promise<boolean> {
  const bodyText = JSON.stringify(body);
  let failure: Record<string, unknown> = {};

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(PM_RETRY_DELAY_MS);
    // 再送でも時刻ずれ許容に収まるよう、署名は毎回作り直す
    const timestamp = String(Math.floor(Date.now() / 1000));
    let retryable = false;
    try {
      const response = await fetch(config.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": body.inquiry_id,
          "X-Mirasisone-Timestamp": timestamp,
          "X-Mirasisone-Signature": signHmac(config.secret, timestamp, bodyText),
        },
        body: bodyText,
        signal: AbortSignal.timeout(PM_TIMEOUT_MS),
      });
      if (response.ok) return true;
      failure = { status: response.status };
      retryable = response.status >= 500 || response.status === 429;
    } catch (error) {
      // instanceof は実行環境（realm）をまたぐと外れるので、name だけを見る
      const name = typeof error === "object" && error !== null && "name" in error
        ? String((error as { name: unknown }).name)
        : "";
      failure = { reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
      retryable = true;
    }
    if (!retryable) break;
  }

  logEvent("error", { event: "pm_ingest_failed", inquiry_id: body.inquiry_id, ...failure });
  return false;
}

/**
 * LP中継の署名（Turnstile の抜け道対策）。docs/lead-tracking.md の「LP中継署名」。
 *
 * LP（許可オリジン）からの送信は Turnstile を通らない。Origin は偽れるので、
 * LP のサーバー側で署名してもらい、ここで確かめる。既定は off（従来どおり）。
 *   monitor: 検証して、失敗は分類だけログに残して通す
 *   enforce: 署名なし・不正・時刻ずれを403で拒否する
 * enforce なのに秘密鍵が無いときは、拒否せず警告だけ残す。
 * 環境変数の入れ忘れで LP の問い合わせが全部止まるほうが、スパムを受けるより損が大きいため。
 */
const RELAY_TIMESTAMP_HEADER = "x-mirasisone-relay-timestamp";
const RELAY_SIGNATURE_HEADER = "x-mirasisone-relay-signature";

type RelayResult = { verified: boolean | null; reject: boolean };

function relaySignatureMode(): "off" | "monitor" | "enforce" {
  const mode = process.env.LP_RELAY_SIGNATURE_MODE?.trim().toLowerCase();
  return mode === "monitor" || mode === "enforce" ? mode : "off";
}

/** 送信本文が LP を名乗っているか（トップレベルまたは attribution_json の source_site） */
function claimsLpSite(rawBody: string, native: boolean): boolean {
  const isLp = (site: unknown) => site === "indoor_lp" || site === "outdoor_lp";
  try {
    if (native) return isLp(new URLSearchParams(rawBody).get("source_site"));
    const parsed = JSON.parse(rawBody) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return false;
    if (isLp(parsed.source_site)) return true;
    const nested = typeof parsed.attribution_json === "string"
      ? (JSON.parse(parsed.attribution_json) as Record<string, unknown> | null)
      : (parsed.attribution_json as Record<string, unknown> | null | undefined);
    return Boolean(nested && typeof nested === "object" && isLp(nested.source_site));
  } catch {
    return false;
  }
}

async function checkRelaySignature(request: Request, native: boolean, originSite: SourceSite | undefined): Promise<RelayResult> {
  const mode = relaySignatureMode();
  if (mode === "off") return { verified: null, reject: false };

  let rawBody = "";
  try {
    rawBody = await request.clone().text();
  } catch {
    rawBody = "";
  }
  if (!originSite && !claimsLpSite(rawBody, native)) return { verified: null, reject: false };

  const secret = process.env.LP_RELAY_HMAC_SECRET?.trim();
  if (!secret) {
    logEvent("warn", { event: "relay_signature_misconfigured", mode, reason: "missing_secret" });
    return { verified: null, reject: false };
  }

  const check = verifySignedRequest({
    secret,
    timestamp: request.headers.get(RELAY_TIMESTAMP_HEADER),
    signature: request.headers.get(RELAY_SIGNATURE_HEADER),
    body: rawBody,
  });
  if (check.ok) return { verified: true, reject: false };

  logEvent("warn", { event: "relay_signature_invalid", mode, reason: check.reason, source_site: originSite ?? "claimed_lp" });
  return { verified: false, reject: mode === "enforce" };
}

/** handleJsonPost に渡す、リクエスト単位の付帯情報 */
type RequestMeta = {
  origin: string | null;
  relayVerified: boolean | null;
};

const CONTACT_PATH = "/contact";
const THANKS_PATH = "/thanks";

/**
 * 2026-12-16: 屋内・屋外LPからの問い合わせを、このAPIでも受けられるようにする。
 *
 * 経緯：LPのフォームは Netlify Forms に保存されるが、通知メールが
 * company@mirasisone.com にも mirasisone@gmail.com にも1通も届いていなかった
 * （設定は両方とも入っていてエラー表示も無いのに配信されない。2026-12-16に本人と確認）。
 * そのため実案件6件が2026-09-04以降ずっと気づかれないままだった。
 * うち3件は広告由来（屋内24247049403が2件、主力23907107518が1件）。
 * この経路は form@mirasisone.com から実際に届くことが確認できている唯一の経路。
 *
 * 許可するのはLPの2オリジンだけ。ワイルドカードは使わない。
 * Originヘッダーが無い＝同一オリジンからの従来どおりの送信では、何も変わらない。
 */
const ALLOWED_CROSS_ORIGINS = new Set([
  "https://indoor.mirasisone.com",
  "https://outdoor.mirasisone.com",
]);

function corsHeaders(request: Request): Record<string, string> | null {
  const origin = request.headers.get("origin");
  if (!origin || !ALLOWED_CROSS_ORIGINS.has(origin)) return null;
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
}

/** 既存のレスポンスに CORS ヘッダーだけを足して返す（本文・ステータスはそのまま） */
function withCors(response: Response, cors: Record<string, string> | null) {
  if (!cors) return response;
  const headers = new Headers(response.headers);
  for (const [key, val] of Object.entries(cors)) headers.set(key, val);
  return new NextResponse(response.body, { status: response.status, headers });
}

/** プリフライト。許可していないオリジンには CORS ヘッダーを返さない。 */
export async function OPTIONS(request: Request) {
  const cors = corsHeaders(request);
  if (!cors) return new NextResponse(null, { status: 204 });
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...cors,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": `content-type, ${RELAY_TIMESTAMP_HEADER}, ${RELAY_SIGNATURE_HEADER}`,
      "Access-Control-Max-Age": "86400",
    },
  });
}

/**
 * JavaScript が動かなかったときに飛んでくる素のフォーム送信かどうか。
 * /contact のフォームは <form method="post" action="/api/contact"> で、
 * 通常は StaticHtmlPage の useEffect が preventDefault して fetch に差し替える。
 * ハイドレーション前の送信・JSエラー・スクリプト遮断ではその差し替えが効かず、
 * urlencoded の素のPOSTがここに来る。従来はそれを JSON として読もうとして失敗し、
 * 400 を返していた（＝問い合わせが届かず、訪問者には生のJSONが見えていた）。
 */
function isNativeFormPost(request: Request) {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  return (
    type.startsWith("application/x-www-form-urlencoded") ||
    type.startsWith("multipart/form-data")
  );
}

/** 素のフォーム送信が失敗したときに返す、それだけで完結した最小のページ */
function nativeFormErrorPage(message: string) {
  const safe = message
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const body = [
    "<!doctype html>",
    '<html lang="ja"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="robots" content="noindex">',
    "<title>送信できませんでした｜MIRASISONE</title>",
    "<style>body{font-family:system-ui,sans-serif;margin:0;padding:48px 20px;background:#0b0b0d;color:#f2f2f4;line-height:1.8}",
    "main{max-width:36rem;margin:0 auto}h1{font-size:1.25rem;margin:0 0 1rem}",
    "a{color:#9fd3ff}</style></head><body><main>",
    "<h1>送信できませんでした</h1>",
    `<p>${safe}</p>`,
    `<p><a href="${CONTACT_PATH}">お問い合わせフォームに戻る</a></p>`,
    "<p>お急ぎの場合は company@mirasisone.com までご連絡ください。</p>",
    "</main></body></html>",
  ].join("");
  return new NextResponse(body, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function POST(request: Request) {
  const cors = corsHeaders(request);
  const native = isNativeFormPost(request);
  const origin = cors ? request.headers.get("origin") : null;
  const originSite = origin ? LP_ORIGIN_SITES[origin] : undefined;

  // LP中継の署名（既定 off）。enforce のときだけ、署名の無い・不正な LP 送信を止める。
  const relay = await checkRelaySignature(request, native, originSite);
  if (relay.reject) {
    const message = "送信を確認できませんでした。";
    return native
      ? nativeFormErrorPage(message)
      : withCors(NextResponse.json({ message }, { status: 403 }), cors);
  }
  const meta: RequestMeta = { origin, relayVerified: relay.verified };

  // Turnstile は /contact の画面からの送信にだけ要求する。
  // 屋内・屋外LPは通知をここへ中継しているが（各LPの js/main.js）、
  // LP 側にウィジェットが無いため、許可済みオリジン（cors あり）は対象外にする。
  // 逆に言えば、Origin を偽ったサーバー間の送信はこの関門を抜けられる。
  // いま届いているスパムはブラウザでフォームを送る型なので、まずここを塞ぐ。
  if (cors === null) {
    const token = await readTurnstileToken(request, native);
    if (!(await verifyTurnstile(token, clientIp(request)))) {
      const message =
        "送信を確認できませんでした。お手数ですが、ページを再読み込みしてから、もう一度お試しください。";
      return native
        ? nativeFormErrorPage(message)
        : NextResponse.json({ message }, { status: 400 });
    }
  }

  // JSON（通常の fetch 経路）はこれまでと完全に同じ処理を通す。
  // 同一オリジンからの送信では cors が null になり、従来とまったく同じ結果になる。
  if (!native) return withCors(await handleJsonPost(request, meta), cors);

  let fields: Record<string, string>;
  try {
    const form = await request.formData();
    fields = {};
    for (const [key, raw] of form.entries()) {
      if (typeof raw === "string") fields[key] = raw;
    }
  } catch {
    return nativeFormErrorPage("送信内容を読み取れませんでした。お手数ですが、もう一度お試しください。");
  }

  // レート制限が x-forwarded-for を見ているので、ヘッダーはそのまま引き継ぐ。
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");

  const result = await handleJsonPost(
    new Request(request.url, { method: "POST", headers, body: JSON.stringify(fields) }),
    meta,
  );

  if (result.ok) {
    // 303 で GET /thanks に送る。参照元は /contact のままなので、
    // thanks/LeadEvent.tsx の発火条件（同一オリジン・パスが /contact）を満たす。
    return NextResponse.redirect(new URL(THANKS_PATH, request.url), 303);
  }

  let message = "送信できませんでした。お手数ですが、もう一度お試しください。";
  try {
    const data = (await result.json()) as { message?: unknown };
    if (typeof data?.message === "string" && data.message) message = data.message;
  } catch {
    // 本文が読めなければ既定の文面のまま返す
  }
  return nativeFormErrorPage(message);
}

function isPlainObject(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

/** 受付1件ぶんの追跡情報（inquiry_id・受付時刻・流入元・チャネル） */
type LeadContext = {
  inquiryId: string;
  receivedAt: string;
  attribution: LeadAttribution;
  channel: Channel;
};

/**
 * 成功を装って破棄する（ハニーポット・自動投稿）。
 * accepted と inquiry_id は返さない（画面側が GA4 に数えないようにするため）。
 * ログは分類だけの1行。PM にも spam として送るが、同じIPから続く場合は送らない。
 */
async function discardAsSpam(payload: ContactPayload, lead: LeadContext, reason: SpamReasonCode, ip: string, meta: RequestMeta) {
  logEvent("warn", {
    event: "contact_spam_discarded",
    inquiry_id: lead.inquiryId,
    source_site: lead.attribution.source_site,
    reason_code: reason,
    at: lead.receivedAt,
  });

  const config = pmConfig(lead.inquiryId);
  if (config && !isRateLimited(ip, recentSpamForwards)) {
    await sendToPm(config, buildPmIngestBody({
      ...lead,
      classification: "spam",
      spamReason: reason,
      hasBudget: Boolean(value(payload, "budget")),
      hasSchedule: Boolean(value(payload, "schedule")),
      relayVerified: meta.relayVerified,
    }));
  }

  return NextResponse.json({ message: "送信しました。" });
}

/**
 * 旧 POST の本体（JSON を受けて JSON を返す）。
 * 上の POST から、JSON のときはそのまま、素のフォームのときは積み替えて呼ばれる。
 * 2027-01: inquiry_id・流入元の構造化・PM連携を足した。従来の検証と順番は変えていない。
 */
async function handleJsonPost(request: Request, meta: RequestMeta) {
  let payload: ContactPayload;

  try {
    payload = (await request.json()) as ContactPayload;
  } catch {
    return NextResponse.json({ message: "送信内容を読み取れませんでした。" }, { status: 400 });
  }

  // attribution_json だけはオブジェクトも受け付ける。それ以外は従来どおり文字列のみ
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.entries(payload).some(([key, entry]) =>
        key === "attribution_json"
          ? !(typeof entry === "string" || isPlainObject(entry))
          : typeof entry !== "string")) {
    return NextResponse.json({ message: "入力内容の形式をご確認ください。" }, { status: 400 });
  }

  // 受付の時点で inquiry_id を確定する（送られてきた UUID があればそれを使う）
  const attribution = parseAttribution(payload, {
    origin: meta.origin,
    relayVerified: meta.relayVerified,
    legacyRecord: Boolean(value(payload, "attribution")),
  });
  const lead: LeadContext = {
    inquiryId: resolveInquiryId(payload.inquiry_id),
    receivedAt: new Date().toISOString(),
    attribution,
    channel: classifyChannel(attribution),
  };
  const ip = clientIp(request);

  // ハニーポットが埋まっていればボット。成功したように見せて黙って破棄する
  if (value(payload, "company_website")) {
    return discardAsSpam(payload, lead, "honeypot", ip, meta);
  }

  // 2026-12-28 追加。ハニーポットをすり抜ける自動投稿（share.google のリンク貼り）を弾く。
  // ボットに学習させないよう、ハニーポットと同じく成功したように見せて破棄する。
  const spam = spamReason(payload);
  if (spam) {
    return discardAsSpam(payload, lead, spam, ip, meta);
  }

  const missing = requiredFields.filter((field) => !value(payload, field));

  if (missing.length > 0) {
    return NextResponse.json({ message: "必須項目を入力してください。", missing }, { status: 400 });
  }

  if (Object.values(payload).some((entry) =>
    (typeof entry === "string" ? entry : JSON.stringify(entry)).length > MAX_FIELD_LENGTH)) {
    return NextResponse.json({ message: "入力内容が長すぎます。" }, { status: 400 });
  }

  if (value(payload, "privacy") !== "accepted") {
    return NextResponse.json({ message: "プライバシーポリシーへの同意を確認してください。", missing: ["privacy"] }, { status: 400 });
  }

  const senderEmail = value(payload, "email");

  if (!isValidEmail(senderEmail)) {
    return NextResponse.json(
      { message: "メールアドレスの形式をご確認ください。", missing: ["email"] },
      { status: 400 },
    );
  }

  if (isRateLimited(ip)) {
    return NextResponse.json({ message: "送信回数の上限に達しました。しばらく時間をおいてお試しください。" }, { status: 429 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const to = notificationRecipients();
  const from = process.env.CONTACT_FROM_EMAIL ?? "MIRASISONE <onboarding@resend.dev>";

  const { text, html } = buildMessage(payload, publicAttributionBlock({ ...lead, classification: "valid" }));
  const subject = buildSubject(payload);

  if (!apiKey) {
    // 設定漏れで問い合わせを失わないよう、内容をログに残す（Vercel のログから復旧できる）
    console.error("[contact] RESEND_API_KEY 未設定のため送信できませんでした。内容:\n" + text);
    return NextResponse.json(
      {
        message: `送信に失敗しました。お手数ですが ${FALLBACK_TO_EMAIL} まで直接ご連絡ください。`,
      },
      { status: 500 },
    );
  }

  try {
    await sendEmail({ apiKey, from, to, subject, text, html, replyTo: senderEmail });
  } catch (error) {
    // 送信失敗時も内容を失わないようログに残す
    console.error("[contact] 通知メールの送信に失敗しました:", error);
    console.error("[contact] 失われた問い合わせ内容:\n" + text);
    return NextResponse.json(
      {
        message: `送信に失敗しました。お手数ですが ${FALLBACK_TO_EMAIL} まで直接ご連絡ください。`,
      },
      { status: 502 },
    );
  }

  // 自動返信は補助的な機能。失敗しても問い合わせ自体は成功として扱う
  try {
    const autoReply = buildAutoReply(payload, lead.inquiryId);
    await sendEmail({
      apiKey,
      from,
      to: senderEmail,
      subject: "【MIRASISONE】お問い合わせありがとうございます",
      text: autoReply.text,
      html: autoReply.html,
      replyTo: to[0],
    });
  } catch (error) {
    console.error("[contact] 自動返信メールの送信に失敗しました（通知メールは送信済み）:", error);
  }

  // PM 連携は通知メールが届いたあとに送る。失敗しても受付は成功のまま
  // （通知メールの機械可読ブロックと inquiry_id で日次照合・復旧する）。
  const config = pmConfig(lead.inquiryId);
  if (config) {
    await sendToPm(config, buildPmIngestBody({
      ...lead,
      classification: "valid",
      hasBudget: Boolean(value(payload, "budget")),
      hasSchedule: Boolean(value(payload, "schedule")),
      relayVerified: meta.relayVerified,
    }));
  }

  return NextResponse.json({ message: "送信しました。", inquiry_id: lead.inquiryId, accepted: true });
}
