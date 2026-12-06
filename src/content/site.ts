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

export function appUrl(path: string) {
  return `${APP_ORIGIN}${path}`;
}

export function postCanonicalUrl(slug: string) {
  let decoded = slug;
  try { decoded = decodeURIComponent(slug); } catch { /* Keep literal slugs. */ }
  return appUrl(`/post/${encodeURIComponent(decoded)}`);
}
