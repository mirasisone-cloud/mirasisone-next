/**
 * 問い合わせの追跡（inquiry_id・流入元・PM連携）の純粋ロジック。
 *
 * HP（/contact）・屋内LP・屋外LPの問い合わせを共通の inquiry_id（UUID）で追い、
 * 流入元ごとに「案件になったか」を後から照合できるようにする。
 * 契約・運用手順は docs/lead-tracking.md を参照。
 *
 * ここは next に依存させない（テストから直接読み込み、route.ts からは相対 import する）。
 *
 * 守ること:
 * - click ID（gclid など）は PM 送信の body にだけ入れる。通知メール・自動返信・
 *   GA4・ログには出さない。publicAttributionBlock() は click ID を持たない。
 * - 個人名・メール・電話・会社名・本文はここでは一切扱わない。
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const SOURCE_SITES = ["hp", "indoor_lp", "outdoor_lp"] as const;
export type SourceSite = (typeof SOURCE_SITES)[number];

export const FORM_NAMES = ["main_contact", "lp-contact", "outdoor-contact"] as const;
export type FormName = (typeof FORM_NAMES)[number];

/** source_site ごとの既定フォーム名 */
export const FORM_FOR_SITE: Record<SourceSite, FormName> = {
  hp: "main_contact",
  indoor_lp: "lp-contact",
  outdoor_lp: "outdoor-contact",
};

/** CORS を許可している LP のオリジンと、その source_site */
export const LP_ORIGIN_SITES: Readonly<Record<string, SourceSite>> = {
  "https://indoor.mirasisone.com": "indoor_lp",
  "https://outdoor.mirasisone.com": "outdoor_lp",
};

export const AD_PLATFORMS = ["google_ads", "microsoft_ads", "meta_ads", "none", "unknown"] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];

export const CLICK_ID_KEYS = ["gclid", "gbraid", "wbraid", "msclkid", "fbclid"] as const;
export type ClickIdKey = (typeof CLICK_ID_KEYS)[number];
export type ClickIds = Partial<Record<ClickIdKey, string>>;

export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
export type UtmKey = (typeof UTM_KEYS)[number];

export type Channel = "paid" | "campaign" | "organic_search" | "referral" | "direct" | "unknown";
export type Classification = "valid" | "spam";

/** サニタイズ済みの流入元。欠けている文字列項目は "" にそろえる */
export type LeadAttribution = {
  /** 着地時の記録があったか。false なら channel は unknown（direct と区別する） */
  has_record: boolean;
  source_site: SourceSite;
  form_name: FormName;
  landing_page: string;
  referrer_host: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
  ad_platform: AdPlatform;
  gad_campaignid: string;
  captured_at: string;
  click_ids: ClickIds;
};

export type AttributionContext = {
  /** リクエストの Origin ヘッダー（許可済みのもの）。LP のオリジンなら source_site の正とする */
  origin?: string | null;
  /** LP中継署名の検証結果。true のときだけ、Origin なしの LP 申告を採用する */
  relayVerified?: boolean | null;
  /** 旧形式の1行の流入元（attribution）が届いているか。has_record の判定に使う */
  legacyRecord?: boolean;
  /** テスト用。captured_at の妥当範囲の基準時刻 */
  now?: Date;
};

const MAX_TEXT_LENGTH = 500;
const MAX_HOST_LENGTH = 253;
const CAPTURED_AT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const CAPTURED_AT_MAX_FUTURE_MS = 24 * 60 * 60 * 1000;

/**
 * 制御文字・改行・ゼロ幅文字・双方向制御文字。
 * 機械可読ブロックを1行に保ち、表示を偽装されないよう、どの項目からも取り除く。
 * 見えない文字をソースに直接書かないよう、コードポイントの範囲から組み立てる。
 */
const CONTROL_RANGES: Array<[number, number]> = [
  [0x0000, 0x001f], // C0 制御文字・改行
  [0x007f, 0x009f], // DEL・C1 制御文字
  [0x200b, 0x200f], // ゼロ幅・LRM/RLM
  [0x2028, 0x2029], // 行区切り・段落区切り
  [0x202a, 0x202e], // 双方向埋め込み
  [0x2060, 0x2069], // 単語結合子・双方向分離
  [0xfeff, 0xfeff], // BOM
];
const CONTROL_CLASS = `[${CONTROL_RANGES.map(([from, to]) =>
  from === to ? `\\u{${from.toString(16)}}` : `\\u{${from.toString(16)}}-\\u{${to.toString(16)}}`,
).join("")}]`;
const CONTROL_CHARS = new RegExp(CONTROL_CLASS, "gu");
const HAS_CONTROL_CHARS = new RegExp(CONTROL_CLASS, "u");

function isPlainObject(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

function stripControl(text: string) {
  return text.replace(CONTROL_CHARS, "");
}

/** utm_* など自由文字列。制御文字除去・trim・500文字で切り捨て */
export function sanitizeText(input: unknown): string {
  if (typeof input !== "string") return "";
  return stripControl(input).trim().slice(0, MAX_TEXT_LENGTH);
}

/** 着地ページ。pathname だけを残す。フルURLなら pathname を取り出す */
export function sanitizeLandingPage(input: unknown): string {
  if (typeof input !== "string") return "";
  let text = stripControl(input).trim();
  if (!text) return "";

  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith("//")) {
    try {
      text = new URL(text.startsWith("//") ? `https:${text}` : text).pathname;
    } catch {
      return "";
    }
  }

  text = text.split(/[?#]/)[0]
    .replace(/\\/g, "")
    .replace(/\s+/g, "")
    .replace(/\/{2,}/g, "/");
  if (!text.startsWith("/")) return "";
  return text.slice(0, MAX_TEXT_LENGTH);
}

/** 参照元。hostname だけを残す（小文字・ポートなし） */
export function sanitizeReferrerHost(input: unknown): string {
  if (typeof input !== "string") return "";
  let text = stripControl(input).trim();
  if (!text) return "";

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.startsWith("//")) {
    try {
      text = new URL(text.startsWith("//") ? `https:${text}` : text).hostname;
    } catch {
      return "";
    }
  } else {
    text = text.split(/[/?#]/)[0];
    text = text.slice(text.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  }

  text = text.toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!text || text.length > MAX_HOST_LENGTH) return "";
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(text)) return "";
  return text;
}

/** Google 広告のキャンペーンID。数字のみ・20桁以内 */
export function sanitizeGadCampaignId(input: unknown): string {
  if (typeof input !== "string") return "";
  const text = input.trim();
  return /^\d{1,20}$/.test(text) ? text : "";
}

/** click ID は形が崩れていれば丸ごと捨てる（途中で切った ID は照合に使えない） */
function sanitizeClickId(input: unknown): string {
  if (typeof input !== "string") return "";
  if (HAS_CONTROL_CHARS.test(input)) return "";
  const text = input.trim();
  if (!text || text.length > MAX_TEXT_LENGTH) return "";
  return /^[A-Za-z0-9._~=-]+$/.test(text) ? text : "";
}

export function sanitizeClickIds(input: unknown): ClickIds {
  const result: ClickIds = {};
  if (!isPlainObject(input)) return result;
  for (const key of CLICK_ID_KEYS) {
    const clean = sanitizeClickId(input[key]);
    if (clean) result[key] = clean;
  }
  return result;
}

/** 着地時刻。ISO形式で、現在+1日以内・90日以内のものだけ */
export function sanitizeCapturedAt(input: unknown, now: Date = new Date()): string {
  if (typeof input !== "string") return "";
  const text = input.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/.test(text)) return "";
  const time = Date.parse(text);
  if (Number.isNaN(time)) return "";
  const diff = time - now.getTime();
  if (diff > CAPTURED_AT_MAX_FUTURE_MS || -diff > CAPTURED_AT_MAX_AGE_MS) return "";
  return new Date(time).toISOString();
}

function pickEnum<T extends string>(allowed: readonly T[], input: unknown): T | null {
  return typeof input === "string" && (allowed as readonly string[]).includes(input) ? (input as T) : null;
}

/** click ID / キャンペーンID から広告媒体を導く。何も無ければ null */
export function deriveAdPlatform(clickIds: ClickIds, gadCampaignId: string): AdPlatform | null {
  if (clickIds.gclid || clickIds.gbraid || clickIds.wbraid) return "google_ads";
  if (clickIds.msclkid) return "microsoft_ads";
  if (clickIds.fbclid) return "meta_ads";
  if (gadCampaignId) return "google_ads";
  return null;
}

/** attribution_json（文字列またはオブジェクト）を読む。壊れていれば null */
function readAttributionJson(input: unknown): Record<string, unknown> | null {
  if (isPlainObject(input)) return input;
  if (typeof input !== "string" || !input.trim()) return null;
  try {
    const parsed = JSON.parse(input) as unknown;
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * source_site の信頼規則。送信本文の source_site は自己申告なので、LP を名乗る申告は
 * (a) Origin がその LP と一致する、または (b) LP中継署名が検証済み（relayVerified === true）
 * のときだけ採用する。Origin が LP のときは申告より Origin を正とする。
 * それ以外は Origin が LP ならその LP、そうでなければ hp。
 */
export function resolveSourceSite(claimed: SourceSite | null, context: AttributionContext = {}): SourceSite {
  const originSite = context.origin ? LP_ORIGIN_SITES[context.origin] : undefined;
  if (originSite) return originSite;
  if (claimed && claimed !== "hp" && context.relayVerified === true) return claimed;
  return "hp";
}

/** 着地の記録があったとみなす項目（source_site / form_name は送信元が常に付けるので含めない） */
const RECORD_KEYS = ["landing_page", "referrer_host", ...UTM_KEYS, "gad_campaignid", "ad_platform", "captured_at"] as const;

/**
 * 問い合わせの payload から、検証・サニタイズ済みの流入元を組み立てる。
 * attribution_json が正、トップレベルの項目は欠落の補完。許可していないキーは捨て、
 * 型が違う値も捨てる（問い合わせそのものは落とさない）。
 */
export function parseAttribution(input: unknown, context: AttributionContext = {}): LeadAttribution {
  const top = isPlainObject(input) ? input : {};
  const json = readAttributionJson(top.attribution_json);
  const now = context.now ?? new Date();

  /** json を優先し、サニタイズ後に空ならトップレベルを使う */
  const pick = (key: string, sanitize: (raw: unknown) => string) =>
    (json ? sanitize(json[key]) : "") || sanitize(top[key]);

  const sourceSite = resolveSourceSite(
    pickEnum(SOURCE_SITES, json?.source_site) ?? pickEnum(SOURCE_SITES, top.source_site),
    context,
  );
  // form_name は採用した source_site にそろえる。各サイトのフォームは1つなので、申告と
  // 食い違っていても（例: source_site が hp に落ちたのに lp-contact）対応するものにする
  const formName = FORM_FOR_SITE[sourceSite];

  // click ID は attribution_json の中だけを見る（トップレベルには受け付けない）
  const clickIds = sanitizeClickIds(json?.click_ids);
  const gadCampaignId = pick("gad_campaignid", sanitizeGadCampaignId);
  const derived = deriveAdPlatform(clickIds, gadCampaignId);
  const claimed =
    pickEnum(AD_PLATFORMS, json?.ad_platform) ?? pickEnum(AD_PLATFORMS, top.ad_platform);
  const hasClickIds = Object.keys(clickIds).length > 0;
  const adPlatform: AdPlatform = (hasClickIds ? derived : claimed ?? derived) ?? "none";

  const attribution: LeadAttribution = {
    has_record: false,
    source_site: sourceSite,
    form_name: formName,
    landing_page: pick("landing_page", sanitizeLandingPage),
    referrer_host: pick("referrer_host", sanitizeReferrerHost),
    utm_source: pick("utm_source", sanitizeText),
    utm_medium: pick("utm_medium", sanitizeText),
    utm_campaign: pick("utm_campaign", sanitizeText),
    utm_term: pick("utm_term", sanitizeText),
    utm_content: pick("utm_content", sanitizeText),
    ad_platform: adPlatform,
    gad_campaignid: gadCampaignId,
    captured_at: pick("captured_at", (raw) => sanitizeCapturedAt(raw, now)),
    click_ids: clickIds,
  };

  const topHasRecord = RECORD_KEYS.some((key) => typeof top[key] === "string" && String(top[key]).trim() !== "");
  attribution.has_record = json !== null || topHasRecord || hasClickIds || Boolean(context.legacyRecord);
  return attribution;
}

/**
 * 検索エンジンの参照元。サブドメイン違い（www.google.co.jp など）もまとめて拾う。
 * Google の検索以外のサービス（mail / docs など）は除外する。
 */
const SEARCH_ENGINE_HOSTS: RegExp[] = [
  /(^|\.)google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/,
  /^com\.google\.android\.googlequicksearchbox$/,
  /(^|\.)bing\.com$/,
  /(^|\.)search\.yahoo\.(com|co\.jp)$/,
  /^(www\.)?yahoo\.(com|co\.jp)$/,
  /(^|\.)duckduckgo\.com$/,
  /(^|\.)ecosia\.org$/,
  /^search\.brave\.com$/,
  /(^|\.)baidu\.com$/,
  /(^|\.)yandex\.(ru|com|[a-z]{2})$/,
  /(^|\.)naver\.com$/,
  /(^|\.)startpage\.com$/,
  /(^|\.)qwant\.com$/,
];
const NON_SEARCH_GOOGLE = /^(mail|docs|drive|sites|groups|calendar|accounts|play|photos|meet|chat|share|support|myaccount|news)\.google\./;

export function isSearchEngineHost(host: string): boolean {
  if (!host || NON_SEARCH_GOOGLE.test(host)) return false;
  return SEARCH_ENGINE_HOSTS.some((pattern) => pattern.test(host));
}

/** 流入チャネル。上から順に評価する（docs/lead-tracking.md の表と同じ） */
export function classifyChannel(attribution: LeadAttribution): Channel {
  if (Object.keys(attribution.click_ids).length > 0 || attribution.gad_campaignid) return "paid";
  if (UTM_KEYS.some((key) => attribution[key])) return "campaign";
  if (attribution.referrer_host) {
    return isSearchEngineHost(attribution.referrer_host) ? "organic_search" : "referral";
  }
  if (attribution.has_record) return "direct";
  return "unknown";
}

/** UUID（バージョン1〜8・RFC 4122 バリアント） */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidInquiryId(input: unknown): input is string {
  return typeof input === "string" && UUID_PATTERN.test(input.trim());
}

/** 送られてきた inquiry_id が UUID なら小文字で採用、そうでなければ新しく作る */
export function resolveInquiryId(input: unknown): string {
  return isValidInquiryId(input) ? input.trim().toLowerCase() : randomUUID();
}

export type PublicLeadBlock = {
  version: 1;
  inquiry_id: string;
  received_at: string;
  source_site: SourceSite;
  form_name: FormName;
  landing_page: string;
  referrer_host: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
  ad_platform: AdPlatform;
  gad_campaignid: string;
  channel: Channel;
  classification: Classification;
};

type LeadCore = {
  inquiryId: string;
  receivedAt: string;
  attribution: LeadAttribution;
  channel: Channel;
  classification: Classification;
};

/**
 * 通知メールに載せる機械可読ブロックの中身。
 * click ID と個人情報は持たない（キーを列挙して組み立て、スプレッドで混ぜ込まない）。
 */
export function publicAttributionBlock({ inquiryId, receivedAt, attribution, channel, classification }: LeadCore): PublicLeadBlock {
  return {
    version: 1,
    inquiry_id: inquiryId,
    received_at: receivedAt,
    source_site: attribution.source_site,
    form_name: attribution.form_name,
    landing_page: attribution.landing_page,
    referrer_host: attribution.referrer_host,
    utm_source: attribution.utm_source,
    utm_medium: attribution.utm_medium,
    utm_campaign: attribution.utm_campaign,
    utm_term: attribution.utm_term,
    utm_content: attribution.utm_content,
    ad_platform: attribution.ad_platform,
    gad_campaignid: attribution.gad_campaignid,
    channel,
    classification,
  };
}

export const LEAD_BLOCK_START = "--- MIRASISONE_LEAD_V1 ---";
export const LEAD_BLOCK_END = "--- END MIRASISONE_LEAD_V1 ---";

/** 機械可読ブロックを3行の文字列にする（JSONは必ず1行） */
export function formatLeadBlock(block: PublicLeadBlock): string {
  return [LEAD_BLOCK_START, JSON.stringify(block), LEAD_BLOCK_END].join("\n");
}

export type PmIngestBody = {
  version: 1;
  inquiry_id: string;
  received_at: string;
  classification: Classification;
  spam_reason_category?: string;
  source_site: SourceSite;
  form_name: FormName;
  landing_page: string;
  referrer_host: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
  ad_platform: AdPlatform;
  gad_campaignid: string;
  channel: Channel;
  captured_at: string;
  click_ids?: ClickIds;
  has_budget: boolean;
  has_schedule: boolean;
  relay_verified: boolean | null;
};

/**
 * PM へ送る body。個人名・メール・電話・会社名・本文は入れない。
 * click ID は有効な問い合わせのときだけ入れる（スパムには入れない）。
 */
export function buildPmIngestBody(
  core: LeadCore & {
    spamReason?: string;
    hasBudget: boolean;
    hasSchedule: boolean;
    relayVerified: boolean | null;
  },
): PmIngestBody {
  const { attribution, classification } = core;
  const body: PmIngestBody = {
    version: 1,
    inquiry_id: core.inquiryId,
    received_at: core.receivedAt,
    classification,
    source_site: attribution.source_site,
    form_name: attribution.form_name,
    landing_page: attribution.landing_page,
    referrer_host: attribution.referrer_host,
    utm_source: attribution.utm_source,
    utm_medium: attribution.utm_medium,
    utm_campaign: attribution.utm_campaign,
    utm_term: attribution.utm_term,
    utm_content: attribution.utm_content,
    ad_platform: attribution.ad_platform,
    gad_campaignid: attribution.gad_campaignid,
    channel: core.channel,
    captured_at: attribution.captured_at,
    has_budget: core.hasBudget,
    has_schedule: core.hasSchedule,
    relay_verified: core.relayVerified,
  };
  if (classification === "spam") {
    body.spam_reason_category = core.spamReason ?? "unknown";
  } else {
    body.click_ids = { ...attribution.click_ids };
  }
  return body;
}

/** HMAC-SHA256 署名。対象は `${timestamp}.${body}`、形式は `sha256=<hex>` */
export function signHmac(secret: string, timestamp: string | number, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** 署名の照合（定数時間比較） */
export function verifyHmac(secret: string, timestamp: string | number, body: string, signature: unknown): boolean {
  if (typeof signature !== "string" || !signature) return false;
  const expected = Buffer.from(signHmac(secret, timestamp, body));
  const actual = Buffer.from(signature.trim());
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export type SignatureCheck =
  | { ok: true }
  | { ok: false; reason: "missing_signature" | "bad_timestamp" | "stale_timestamp" | "bad_signature" };

/** 時刻ずれ許容付きの署名検証（LP中継・PM受信で共用） */
export function verifySignedRequest({
  secret,
  timestamp,
  signature,
  body,
  nowMs = Date.now(),
  toleranceSeconds = 300,
}: {
  secret: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  body: string;
  nowMs?: number;
  toleranceSeconds?: number;
}): SignatureCheck {
  if (!timestamp || !signature) return { ok: false, reason: "missing_signature" };
  if (!/^\d{1,12}$/.test(timestamp.trim())) return { ok: false, reason: "bad_timestamp" };
  const seconds = Number(timestamp.trim());
  if (Math.abs(nowMs / 1000 - seconds) > toleranceSeconds) return { ok: false, reason: "stale_timestamp" };
  return verifyHmac(secret, timestamp.trim(), body, signature)
    ? { ok: true }
    : { ok: false, reason: "bad_signature" };
}
