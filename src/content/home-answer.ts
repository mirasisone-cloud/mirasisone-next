/**
 * ヒーロー直下の「ひとことで言うと何の会社か」ブロック。
 * 検索結果やAIの回答に引用されやすいよう、社名・事業・費用・期間・対応範囲を冒頭に平文で置く。
 *
 * 数字はすべて既存の表記に合わせている。変えるときは出典も一緒に直すこと。
 *   費用   … src/content/price.ts（priceFaqs・priceNotes「表示は税抜です」）
 *   期間   … src/content/structured-data.ts（faqs「導入期間はどのくらいかかりますか？」）
 */
export const homeAnswerMarkup = `
<section class="home-answer" id="about-mirasisone" aria-labelledby="home-answer-title">
  <div class="container">
    <header class="refined-heading"><p>ABOUT MIRASISONE</p><h2 id="home-answer-title">MIRASISONE（ミラシスワン）<span>とは</span></h2></header>
    <p class="home-answer-lead">MIRASISONE（ミラシスワン）は、東京のプロジェクションマッピング・空間演出の企画制作会社です。企画から3DCG映像制作、機材の選定・設置、運用までを一貫して手がけます。</p>
    <dl class="home-answer-facts">
      <div><dt>費用の目安</dt><dd>屋内 200万円から／屋外 500万円から（税抜）</dd></div>
      <div><dt>導入期間</dt><dd>ご契約から本番稼働まで通常1.5〜3ヶ月程度。常設向けのシステム構築を伴う場合は4ヶ月〜半年程度</dd></div>
      <div><dt>対応範囲</dt><dd>企画・3DCG映像制作・機材・設置・運用まで一貫対応</dd></div>
    </dl>
    <ul class="home-answer-links">
      <li><a href="/works">制作実績を見る<span aria-hidden="true">→</span></a></li>
      <li><a href="/price">費用の目安を見る<span aria-hidden="true">→</span></a></li>
      <li><a href="/regional">自治体・地方の夜の集客<span aria-hidden="true">→</span></a></li>
      <li><a href="https://indoor.mirasisone.com">屋内プロジェクションマッピング（店舗・飲食店向け）<span aria-hidden="true">↗</span></a></li>
      <li><a href="https://outdoor.mirasisone.com">屋外プロジェクションマッピング（城郭・寺社・自治体イベント向け）<span aria-hidden="true">↗</span></a></li>
    </ul>
  </div>
</section>`;

/** ヒーローの直後に差し込む。ストーリー（PCのみ表示）より前なので、スマホでもヒーローの次に出る */
export function withHomeAnswer(body: string) {
  const anchor = '<div id="original-home-story">';
  return body.includes(anchor) ? body.replace(anchor, homeAnswerMarkup + anchor) : body;
}

/** 見出しは home-refinements.ts の .refined-heading をそのまま使い、色・線・角丸もそちらに合わせる */
export const homeAnswerStyles = String.raw`
body #home-page .home-answer { padding: 72px 0 !important; background: linear-gradient(135deg,#f5f3fbea,#edf7f7ea) !important; border-bottom: 1px solid #d8dfe8; }
body #home-page .home-answer .refined-heading { margin-bottom: 28px; }
body #home-page .home-answer-lead { max-width: 46em; margin: 0 0 32px !important; font: 400 16px/2 "Noto Sans JP",sans-serif !important; letter-spacing: .02em; color: #35445d !important; -webkit-text-fill-color: #35445d !important; }
body #home-page .home-answer-facts { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 16px; margin: 0 0 32px; padding: 0; }
body #home-page .home-answer-facts > div { padding: 20px 22px; border: 1px solid #cbd3df; border-radius: 4px; background: #ffffff70; }
body #home-page .home-answer-facts dt { margin: 0 0 8px; font: 500 12px/1.8 "Noto Sans JP",sans-serif !important; letter-spacing: .08em; color: #6a5b91 !important; -webkit-text-fill-color: #6a5b91 !important; }
body #home-page .home-answer-facts dd { margin: 0; font: 400 15px/1.9 "Noto Serif JP",serif !important; color: #27364e !important; -webkit-text-fill-color: #27364e !important; }
body #home-page .home-answer-links { display: flex; flex-wrap: wrap; gap: 12px; margin: 0; padding: 0; list-style: none; }
body #home-page .home-answer-links a { display: inline-flex; align-items: center; gap: 10px; min-height: 48px; padding: 10px 18px; border: 1px solid #9c9fb8; border-radius: 3px; background: #ffffff80; text-decoration: none; font: 400 13px/1.6 "Noto Sans JP",sans-serif !important; color: #42667a !important; -webkit-text-fill-color: #42667a !important; }
body #home-page .home-answer-links a > span { color: inherit !important; -webkit-text-fill-color: currentColor !important; }
body #home-page .home-answer-links a:focus-visible { outline: 2px solid #7663ad; outline-offset: 3px; }
@media (hover:hover) {
  body #home-page .home-answer-links a:hover { background: #e4edf5; }
}
@media (max-width: 1000px) {
  body #home-page .home-answer-facts { grid-template-columns: minmax(0,1fr); gap: 12px; }
}
@media (max-width: 768px), (max-width: 1024px) and (max-height: 520px) {
  body #home-page .home-answer { padding: 40px 0 !important; }
  body #home-page .home-answer-lead { font-size: 14px !important; line-height: 1.9 !important; margin-bottom: 24px !important; }
  body #home-page .home-answer-facts > div { padding: 16px 18px; }
  body #home-page .home-answer-facts dd { font-size: 14px !important; }
  body #home-page .home-answer-links { flex-direction: column; gap: 8px; }
  body #home-page .home-answer-links a { display: flex; justify-content: space-between; width: 100%; }
}
`;
