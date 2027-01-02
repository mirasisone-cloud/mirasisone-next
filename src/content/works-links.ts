import works from "./home-works-data.json";

/**
 * /works の実績カードを、映像が見られるページへのリンクにする。
 *
 * 2026-11-25: クライアントから「ホームページから動画が見れるページに飛べない」と指摘があった。
 * 実際このページのカードは <article> のままで、どこにも飛べなかった。映像へ行く手段は
 * 構造化データの中に書かれたポートフォリオURLだけで、画面上には出ていなかった。
 *
 * 各作品の視聴URLはTOPと同じ home-works-data.json に入っているので、見出し（h3）で
 * 突き合わせてリンクにする。URLが無い作品はこれまでどおりリンクにしない。
 */

// /works 側の見出しと home-works-data.json のタイトルで表記が違うもの
const TITLE_ALIASES: Record<string, string> = {
  "小人シェフのレストラン @渋谷 Whitely": "小人レストラン Whitely",
  "KEN by Kamatsuda @Dubai": "KEN by Kamatsuda",
  "コスメCG": "コスメCG / クリエイター作品",
};

const HREF_BY_TITLE = new Map(works.map((w) => [w.title, w.href]));

const findHref = (title: string) => {
  const t = title.trim();
  return HREF_BY_TITLE.get(TITLE_ALIASES[t] ?? t);
};

const decode = (s: string) =>
  s.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">");

export function withWorkLinks(body: string) {
  return body.replace(/<article class="work-card"([^>]*)>([\s\S]*?)<\/article>/g, (tag, attrs: string, inner: string) => {
    const title = (inner.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1];
    if (!title) return tag;
    const href = findHref(decode(title.replace(/<[^>]*>/g, "")));
    if (!href) return tag;
    const external = href.startsWith("http");
    const label = `${decode(title.replace(/<[^>]*>/g, ""))}の映像を見る${external ? "（新しいタブで開きます）" : ""}`;
    return `<article class="work-card is-linked"${attrs}><a class="work-card-link" href="${href}"${
      external ? ' target="_blank" rel="noopener"' : ""
    } aria-label="${label}">${inner}<span class="work-card-play" aria-hidden="true">映像を見る</span></a></article>`;
  });
}

export const workLinkStyles = `
  .work-card-link { display: block; height: 100%; color: inherit; text-decoration: none; }
  .work-card-link:focus-visible { outline: 2px solid var(--purple, #7B6CF6); outline-offset: 3px; }
  /*
    常に見える位置に置く。ホバーで初めて出る作りだと、そもそも押せることに気づけない
    （今回の指摘はまさにそれ）。カード下部の説明文とは重ならないよう右上に出す。
  */
  .work-card-play {
    position: absolute; z-index: 3; top: 12px; right: 12px;
    display: inline-flex; align-items: center; gap: 5px;
    border-radius: 100px; padding: 6px 11px;
    background: rgba(255,255,255,0.92);
    font: 700 10px/1 "Noto Sans JP", sans-serif; letter-spacing: .06em;
    color: #17182c; white-space: nowrap;
    box-shadow: 0 4px 14px rgba(11,13,28,.28);
    transition: background .25s ease, transform .25s ease;
  }
  .work-card-play::before { content: "▶"; font-size: 8px; }
  .work-card-link:hover .work-card-play,
  .work-card-link:focus-visible .work-card-play { background: #fff; transform: scale(1.05); }
  .work-card-link:hover h3 { text-decoration: underline; text-underline-offset: 3px; }
  .work-note { margin-top: 6px; color: rgba(255,255,255,0.6) !important; font-size: 11px; line-height: 1.5; }
  @media (max-width: 640px) {
    .work-card-play { top: 9px; right: 9px; padding: 5px 9px; font-size: 9px; }
  }
`;

/**
 * 実績詳細ページ（/works/[slug]）と自治体・地方向けページへの導線。2027-01-02 追加。
 * 実績カードはすでに映像へのリンクになっている（上の withWorkLinks）ので、カードの中に
 * リンクを重ねず（a の入れ子になる）、実績一覧の下に別のセクションとして置く。
 */
const escapeHtml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function withCaseLinks(body: string, cases: readonly { slug: string; title: string; category: string }[]) {
  const items = cases
    .map(
      (c) =>
        `<li><a href="/works/${encodeURIComponent(c.slug)}"><span class="case-index-category">${escapeHtml(c.category)}</span><span class="case-index-title">${escapeHtml(c.title)}</span><span class="case-index-more" aria-hidden="true">→</span></a></li>`,
    )
    .join("");
  const section = `
    <section id="case-studies" class="case-index" aria-labelledby="case-index-title">
      <div class="container">
        <p class="kicker font-en">Case Studies</p>
        <h2 id="case-index-title" class="section-title font-serif case-index-heading">実績をくわしく見る</h2>
        <p class="case-index-lead">課題と、MIRASISONEがやったことを1件ずつまとめています。</p>
        <ul class="case-index-list">${items}</ul>
        <p class="case-index-regional"><a href="/regional">自治体・地方の夜の集客について<span aria-hidden="true">→</span></a></p>
      </div>
    </section>
  `;
  return body.includes("</main>") ? body.replace("</main>", `${section}</main>`) : body + section;
}

export const caseLinkStyles = `
  .case-index { padding: 24px 0 96px; }
  .case-index-heading { font-size: clamp(26px, 3.6vw, 42px) !important; }
  .case-index-lead { margin: 14px 0 28px; color: var(--muted, #687592); font-size: 14px; line-height: 1.9; }
  .case-index-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
  .case-index-list a {
    display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px 16px;
    height: 100%; padding: 18px 20px; border: 1px solid #dbe3ee; border-radius: 4px;
    background: rgba(255,255,255,0.78); color: var(--ink, #253058); text-decoration: none;
    transition: background .2s ease, border-color .2s ease;
  }
  .case-index-category { grid-column: 1; color: #6a5b91; font-size: 11px; letter-spacing: .08em; }
  .case-index-title { grid-column: 1; font-size: 15px; font-weight: 500; line-height: 1.6; }
  .case-index-more { grid-column: 2; grid-row: 1 / span 2; color: var(--purple, #7B6CF6); }
  .case-index-list a:hover { background: #fff; border-color: #b9c3d6; }
  .case-index-list a:hover .case-index-title { text-decoration: underline; text-underline-offset: 3px; }
  .case-index-list a:focus-visible, .case-index-regional a:focus-visible { outline: 2px solid var(--purple, #7B6CF6); outline-offset: 3px; }
  .case-index-regional { margin-top: 24px; }
  .case-index-regional a { display: inline-flex; gap: 10px; color: #42667a; font-size: 14px; text-underline-offset: 3px; }
  @media (max-width: 760px) {
    .case-index { padding: 8px 0 64px; }
    .case-index-list { grid-template-columns: minmax(0, 1fr); }
  }
`;
