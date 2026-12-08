'use client';

import { useEffect } from 'react';

type GtagWindow = Window & {
  gtag?: (...args: unknown[]) => void;
};

const DEDUPE_KEY = 'lead_sent_at';
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
/** 送信処理（StaticHtmlPage）が /thanks へ飛ぶ直前に置く印 */
const SUBMIT_TOKEN_KEY = 'lead_submit_token';

export default function LeadEvent() {
  useEffect(() => {
    /**
     * このページに来たこと自体は、問い合わせが起きた証拠にならない。
     *
     * 以前は「同一オリジンで /contact 以外から来たときだけ数えない」としていて、
     * 参照元が空のとき（ブックマーク、履歴、クローラ、参照元を送らないブラウザ）は
     * すべて送信として数えていた。取りこぼしを嫌ったための作りだったが、
     * 2026-12-08 の GA4 実測で 28日 generate_lead 45件（うち direct 33件）に対し、
     * Google広告側のコンバージョンは 7件、実際の有効問い合わせはさらに少なかった。
     * 参照元が空の経路がそのまま水増しになっていた。
     *
     * 数えるのは次の2つだけにする。実際の送信経路はどちらかに必ず当たる。
     *   1. 送信処理が置いた印がある（fetch 経由の通常送信）
     *   2. 同一オリジンの /contact から来た（JSが動かず素のPOST→303で来た場合。
     *      参照元はフォームのあるページのまま残る）
     */
    const FRESH_MS = 5 * 60 * 1000;

    let hasToken = false;
    try {
      const raw = window.sessionStorage.getItem(SUBMIT_TOKEN_KEY);
      if (raw) {
        // 一度使ったら消す。再読み込みで二重に数えないため
        window.sessionStorage.removeItem(SUBMIT_TOKEN_KEY);
        hasToken = Date.now() - Number(raw) < FRESH_MS;
      }
    } catch {
      // sessionStorage が使えない環境。下の参照元判定に任せる
    }

    let fromContact = false;
    const referrer = document.referrer;
    if (referrer.startsWith(window.location.origin)) {
      try {
        fromContact = new URL(referrer).pathname.startsWith('/contact');
      } catch {
        fromContact = false;
      }
    }

    if (!hasToken && !fromContact) return;

    // 再読み込みでの二重計上を防ぐ。間を空けた本当の2回目は数える
    try {
      const last = Number(window.sessionStorage.getItem(DEDUPE_KEY) || 0);
      if (last && Date.now() - last < DEDUPE_WINDOW_MS) return;
      window.sessionStorage.setItem(DEDUPE_KEY, String(Date.now()));
    } catch {
      // sessionStorage が使えないときは重複防止だけ諦めて送る
    }
    const send = () => {
      const w = window as unknown as GtagWindow;
      if (typeof w.gtag !== 'function') return false;
      w.gtag('event', 'generate_lead');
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
