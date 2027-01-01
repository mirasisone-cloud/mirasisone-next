'use client';

import { useEffect } from 'react';

type GtagWindow = Window & {
  gtag?: (...args: unknown[]) => void;
};

const DEDUPE_KEY = 'lead_sent_at';
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
/** 送信済みの inquiry_id（同じ問い合わせを二重に数えないため）。直近のものだけ残す */
const SENT_IDS_KEY = 'lead_sent_ids';
const SENT_IDS_MAX = 20;
const INQUIRY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 二重計上の防止。inquiry_id があれば同じIDの再送だけを止める
 * （10分以内に本物の2件目が来ても数えられる）。無ければ従来の時間窓を使う。
 * 数えてよければ true。sessionStorage が使えなければ数える。
 */
function shouldSend(inquiryId: string | null): boolean {
  try {
    if (inquiryId) {
      let sent: string[] = [];
      try {
        const parsed = JSON.parse(window.sessionStorage.getItem(SENT_IDS_KEY) || '[]') as unknown;
        if (Array.isArray(parsed)) sent = parsed.filter((id): id is string => typeof id === 'string');
      } catch {
        sent = [];
      }
      if (sent.includes(inquiryId)) return false;
      window.sessionStorage.setItem(SENT_IDS_KEY, JSON.stringify([...sent, inquiryId].slice(-SENT_IDS_MAX)));
      return true;
    }

    // Guard against reloads, but let a genuine later enquiry still count.
    const last = Number(window.sessionStorage.getItem(DEDUPE_KEY) || 0);
    if (last && Date.now() - last < DEDUPE_WINDOW_MS) return false;
    window.sessionStorage.setItem(DEDUPE_KEY, String(Date.now()));
    return true;
  } catch {
    // sessionStorage is unavailable (private mode etc.); still send the event.
    return true;
  }
}

export default function LeadEvent() {
  useEffect(() => {
    // 2026-12-15: 送信が成功したタブだけで数える。
    // 以前は「参照元が空・外部」でも送信とみなしていたため、/thanks を直接開いた訪問
    // （ブックマーク、タブの復元、リンクのプレビューやクローラーなど）まで問い合わせに
    // 数えていた。送信成功時に StaticHtmlPage が残す lead_meta がなければ何もしない。
    let hasMarker = false;
    try {
      hasMarker = window.sessionStorage.getItem('lead_meta') !== null;
    } catch {
      // sessionStorage が使えない環境では送信の目印も残せないので数えない
    }
    if (!hasMarker) return;

    // フォーム送信時に残した目印を読む（StaticHtmlPage が保存する）。
    // 中身が壊れていても送信自体は成功しているので、generate_lead は送る。
    type LeadMeta = {
      inquiry_id?: string;
      source_site?: string;
      form_name?: string;
      has_budget?: boolean;
      has_schedule?: boolean;
      ad_click?: boolean;
      campaign_id?: string;
    };
    let meta: LeadMeta | null = null;
    try {
      const raw = window.sessionStorage.getItem('lead_meta');
      if (raw) meta = JSON.parse(raw) as LeadMeta;
    } catch {
      meta = null;
    }
    try {
      // 再読み込みや後からの再訪で二重に数えないよう、目印は1回で消す
      window.sessionStorage.removeItem('lead_meta');
    } catch {
      // 消せなくても続ける
    }

    const inquiryId =
      typeof meta?.inquiry_id === 'string' && INQUIRY_ID_PATTERN.test(meta.inquiry_id)
        ? meta.inquiry_id.toLowerCase()
        : null;
    if (!shouldSend(inquiryId)) return;

    // ご予算か実施予定時期が入っている問い合わせ＝営業の売り込みではない可能性が高いもの。
    // GA4 で qualified_lead をキーイベントにし、Google広告にはこちらを取り込む想定。
    const qualified = Boolean(meta && (meta.has_budget || meta.has_schedule));

    const send = () => {
      const w = window as unknown as GtagWindow;
      if (typeof w.gtag !== 'function') return false;
      // click ID・個人情報は送らない。inquiry_id はランダムなUUIDで、PM の案件と突き合わせる用
      const params: Record<string, string> = {
        form_name: 'main_contact',
        // この /thanks は HP のフォームからしか来ない（LP は各LPの完了ページ）
        source_site: 'hp',
        lead_quality: meta ? (qualified ? 'qualified' : 'basic') : 'unknown',
        ad_click: meta?.ad_click ? 'yes' : 'no',
        campaign_id: meta?.campaign_id || '(none)',
      };
      if (inquiryId) params.inquiry_id = inquiryId;
      w.gtag('event', 'generate_lead', params);
      if (qualified) w.gtag('event', 'qualified_lead', params);
      return true;
    };

    if (send()) return;

    // The GA4 script is loaded with afterInteractive, so it can still be
    // pending when this effect runs. Retry for a few seconds before giving up.
    let tries = 0;
    const timer = window.setInterval(() => {
      if (send() || (tries += 1) > 50) window.clearInterval(timer);
    }, 200);

    return () => window.clearInterval(timer);
  }, []);

  return null;
}
