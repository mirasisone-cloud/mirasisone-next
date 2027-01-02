'use client';

import { useEffect } from 'react';

/**
 * 問い合わせの流入元を記録する。
 *
 * 2026-11-02: 屋内LPのフォーム送信は Netlify が referrer を自動で記録していたため、
 * 後から「どのキャンペーン由来か」を特定できた（リッツ・カールトン福岡の相談が
 * 屋内キャンペーン 24247049403 由来だと判明したのはこの記録のおかげ）。
 * 一方、本体サイトの /api/contact は IP しか記録しておらず、広告費の約6割を使う
 * 主力キャンペーン由来の問い合わせを、後から広告由来と判別する手段が無かった。
 *
 * 本体サイトはトップ →/contact と移動するため、送信時の document.referrer は
 * 自サイト内のページになる。着地した時点でパラメータを拾っておく必要がある。
 *
 * 保存は sessionStorage（その訪問のあいだだけ）。
 * 広告クリックの識別子を端末に長く残さないため、意図的に訪問単位にしている。
 * 「広告で着地 → 見て回る → 問い合わせ」という同一訪問内の流れは拾える。
 * 日をまたいで戻ってきた場合は拾えないが、その分を取るには保存期間の延長と
 * プライバシーポリシーの見直しが必要になるため、ここでは行わない。
 */

const STORAGE_KEY = 'mrs_attr';

/** 広告・計測の流入元として拾うクエリパラメータ */
const TRACKED_PARAMS = [
  'gclid',
  'gbraid',
  'wbraid',
  'gad_source',
  'gad_campaignid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'msclkid',
  'fbclid',
] as const;

/** 1項目あたりの保存上限。/api/contact 側の 5000 文字制限に余裕を持って収める */
const MAX_VALUE_LENGTH = 500;

export type AdAttributionRecord = {
  /** 着地時のクエリパラメータ（拾えたものだけ） */
  params: Record<string, string>;
  /** 外部サイトからの参照元。自サイト内や空の場合は undefined */
  referrer?: string;
  /** 着地したページのパス */
  landing: string;
  /** 記録した時刻（ISO8601） */
  at: string;
};

function truncate(text: string) {
  return text.length > MAX_VALUE_LENGTH ? text.slice(0, MAX_VALUE_LENGTH) : text;
}

/**
 * 保存済みの流入元を読む。保存が無い・壊れている・sessionStorage が使えない場合は null。
 * 問い合わせ送信時に呼ぶ。
 */
export function readAdAttribution(): AdAttributionRecord | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as AdAttributionRecord;
    if (typeof record.landing !== 'string' || typeof record.at !== 'string') return null;
    if (!record.params || typeof record.params !== 'object') return null;
    return record;
  } catch {
    // JSON が壊れている、または sessionStorage が使えない（プライベートモード等）
    return null;
  }
}

/**
 * 流入元を人が読める1行にする。通知メールに載せる用。
 * 問い合わせが来なかった場合に備えて、判定できない理由も文字にする。
 */
export function formatAdAttribution(record: AdAttributionRecord | null): string {
  if (!record) return '記録なし';

  const parts: string[] = [];
  const { params, referrer, landing } = record;

  if (params.gclid || params.gbraid || params.wbraid) {
    parts.push('Google広告');
  } else if (params.msclkid) {
    parts.push('Microsoft広告');
  } else if (params.fbclid) {
    parts.push('Meta広告');
  } else if (params.utm_source) {
    parts.push(`utm_source=${params.utm_source}`);
  } else if (referrer) {
    parts.push(`参照元 ${referrer}`);
  } else {
    parts.push('直接流入（広告パラメータなし）');
  }

  if (params.gad_campaignid) parts.push(`キャンペーンID ${params.gad_campaignid}`);
  if (params.utm_campaign) parts.push(`utm_campaign=${params.utm_campaign}`);
  if (params.utm_medium) parts.push(`utm_medium=${params.utm_medium}`);
  if (params.utm_term) parts.push(`検索語 ${params.utm_term}`);
  parts.push(`着地 ${landing}`);

  return parts.join(' / ');
}

/**
 * 2027-01 追加。/api/contact へ送る構造化した流入元（attribution_json の中身）。
 * 屋内LPと同じ形（docs/lead-tracking.md）。click ID は click_ids の中にだけ入れる。
 * サーバー側（src/lib/lead-tracking.ts）でも改めて検証・サニタイズする。
 */
export type StructuredAttribution = {
  version: 1;
  source_site: 'hp';
  form_name: 'main_contact';
  landing_page: string;
  referrer_host: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
  ad_platform: 'google_ads' | 'microsoft_ads' | 'meta_ads' | 'none';
  gad_campaignid: string;
  captured_at: string;
  click_ids: Partial<Record<'gclid' | 'gbraid' | 'wbraid' | 'msclkid' | 'fbclid', string>>;
};

const CLICK_ID_PARAMS = ['gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid'] as const;

/** 参照元のURLからホスト名だけを取り出す。読めなければ空文字 */
function referrerHost(referrer: string | undefined) {
  if (!referrer) return '';
  try {
    return new URL(referrer).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * 保存済みの記録を構造化する。記録が無ければ null
 * （サーバー側で「記録なし（unknown）」と「直接流入（direct）」を区別するため、空の記録は作らない）。
 */
export function buildStructuredAttribution(record: AdAttributionRecord | null): StructuredAttribution | null {
  if (!record) return null;
  const params = record.params ?? {};
  const text = (key: string) => (typeof params[key] === 'string' ? params[key] : '');

  const clickIds: StructuredAttribution['click_ids'] = {};
  for (const key of CLICK_ID_PARAMS) {
    if (text(key)) clickIds[key] = text(key);
  }

  // gad_source は Google 広告の判定にだけ使い、構造化項目には出さない
  let adPlatform: StructuredAttribution['ad_platform'] = 'none';
  if (clickIds.gclid || clickIds.gbraid || clickIds.wbraid || text('gad_source') || text('gad_campaignid')) {
    adPlatform = 'google_ads';
  } else if (clickIds.msclkid) {
    adPlatform = 'microsoft_ads';
  } else if (clickIds.fbclid) {
    adPlatform = 'meta_ads';
  }

  return {
    version: 1,
    source_site: 'hp',
    form_name: 'main_contact',
    landing_page: record.landing,
    referrer_host: referrerHost(record.referrer),
    utm_source: text('utm_source'),
    utm_medium: text('utm_medium'),
    utm_campaign: text('utm_campaign'),
    utm_term: text('utm_term'),
    utm_content: text('utm_content'),
    ad_platform: adPlatform,
    gad_campaignid: text('gad_campaignid'),
    captured_at: record.at,
    click_ids: clickIds,
  };
}

/** 送信ごとの受付番号（UUID v4）。crypto.randomUUID が無い環境では自前で組み立てる */
export function newInquiryId(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();

  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 着地時の流入元を拾って保存する。保存したレコード、または保存しなかった理由を返す。
 * 副作用は sessionStorage への書き込みだけなので、テストから直接呼べる。
 */
export function captureAdAttribution(): AdAttributionRecord | null {
  let existing: string | null = null;
  try {
    existing = window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    // sessionStorage が使えない環境。記録はあきらめる（問い合わせ自体には影響しない）
    return null;
  }

  const params: Record<string, string> = {};
  try {
    const search = new URLSearchParams(window.location.search);
    for (const key of TRACKED_PARAMS) {
      const found = search.get(key);
      if (found) params[key] = truncate(found);
    }
  } catch {
    // クエリが壊れている場合はパラメータ無しとして続ける
  }

  let referrer: string | undefined;
  const raw = document.referrer;
  if (raw && !raw.startsWith(window.location.origin)) {
    referrer = truncate(raw);
  }

  // first-touch を優先する。トップで広告パラメータを拾ったあと /contact へ移動しても、
  // そこで上書きして流入元を失わないようにする。
  // ただし広告パラメータを持たない記録なら、後から広告つきで着地し直したときに上書きする。
  if (existing) {
    let prevParams = 0;
    try {
      const prev = JSON.parse(existing) as AdAttributionRecord;
      prevParams = prev?.params ? Object.keys(prev.params).length : 0;
    } catch {
      prevParams = 0;      // 壊れている記録は上書きしてよい
    }
    if (prevParams > 0 || Object.keys(params).length === 0) return null;
  }

  // 2026-12-07: 以前は「拾えるものが何も無い訪問は記録しない」としていたため、
  // 直接流入やオーガニックの問い合わせが全部「流入元: 記録なし」になり、
  // 広告が効いていないのか計測できていないのかを区別できなかった
  // （60日で55件のうち流入元が入っていたのは8件だけ）。
  // パラメータも参照元も無い訪問も記録する。以後「記録なし」は
  // この処理が動かなかったこと（JS無効・古いセッション）だけを意味する。
  const record: AdAttributionRecord = {
    params,
    referrer,
    landing: truncate(window.location.pathname),
    at: new Date().toISOString(),
  };

  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    // 保存できなくても問い合わせ自体は成立させる
    return null;
  }

  return record;
}

export default function AdAttribution() {
  useEffect(() => {
    captureAdAttribution();
  }, []);

  return null;
}
