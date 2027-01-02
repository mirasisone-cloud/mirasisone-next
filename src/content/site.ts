/** All public pages are served by the Next.js site after the Wix migration. */
export const APP_ORIGIN = "https://mirasisone.com";

/**
 * 既定のOG画像。openGraph は親子でマージされず、ページ側が openGraph を定義すると
 * layout.tsx の指定ごと上書きされる（Next の仕様。node_modules/next/dist/docs の
 * generate-metadata.md「Merging」を参照）。openGraph を持つページはこれを展開して
 * 必ず画像を入れること。入れ忘れると共有時に画像なしのテキストリンクになり、
 * Twitterカードも summary に落ちる。
 */
export const DEFAULT_OG_IMAGE = { url: "/top-hero-pm-poster.webp", width: 1600, height: 1000 };

/**
 * どのページにも入れる og:site_name / og:locale / og:type。
 * DEFAULT_OG_IMAGE と同じ理由（openGraph は親子でマージされない）で、ページ側が openGraph を
 * 持つと layout.tsx の siteName・locale が消えていた。openGraph を持つページは先頭で展開すること。
 * 記事ページは後ろで type: "article" に上書きする。
 */
export const BASE_OPEN_GRAPH = {
  siteName: "MIRASISONE",
  locale: "ja_JP",
  type: "website",
} as const;

export function appUrl(path: string) {
  return `${APP_ORIGIN}${path}`;
}

export function postCanonicalUrl(slug: string) {
  let decoded = slug;
  try { decoded = decodeURIComponent(slug); } catch { /* Keep literal slugs. */ }
  return appUrl(`/post/${encodeURIComponent(decoded)}`);
}
