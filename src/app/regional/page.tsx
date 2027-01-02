import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { LegacyPageShell } from "@/components/LegacyPageLayout";
import { appUrl, BASE_OPEN_GRAPH, DEFAULT_OG_IMAGE, postCanonicalUrl } from "@/content/site";
import { breadcrumbJsonLd, jsonLdScript } from "@/content/structured-data";
import { getWorkCase, workCasePath } from "@/content/work-cases";

/**
 * 自治体・地方向けページ。2027-01-02 追加。
 *
 * 【数字の出どころ】新しい数字は書かない。
 *   費用 … src/content/price.ts（屋外500万円〜・屋内200万円〜・表示は税抜）
 *   期間 … src/content/structured-data.ts の FAQ「導入期間はどのくらいかかりますか？」
 *   遠方対応 … 同 FAQ「地方や海外への対応は可能ですか？」
 * 自治体案件の実績名・成果は、公開可否を確認できていないので載せない。
 */

const PATH = "/regional";
const TITLE = "自治体・地方の夜の集客｜プロジェクションマッピング";
const DESCRIPTION =
  "自治体・観光協会・地域の方へ。城郭・寺社・歴史的建造物・まちなかの夜を、プロジェクションマッピングで「行きたくなる場所」にする進め方を紹介します。屋外は500万円から（税抜）。構想段階の無料相談も受け付けています。";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: PATH },
  openGraph: {
    ...BASE_OPEN_GRAPH,
    title: "日本の夜から、面白くしていく。｜自治体・地方の方へ | MIRASISONE",
    description: DESCRIPTION,
    url: PATH,
    images: [DEFAULT_OG_IMAGE],
  },
};

const challenges: readonly { title: string; body: string }[] = [
  {
    title: "夜に、行く場所がない",
    body: "日が暮れると人の流れが止まり、観光客が宿や飲食店に留まらないまま帰ってしまう。「日本の夜はやることがない」と言われる理由の多くはここにあります。",
  },
  {
    title: "単発で終わってしまう",
    body: "イベントを一度開いても、翌年に続かなければまちの印象は変わりません。季節ごとの更新や常設化まで見据えて組み立てる必要があります。",
  },
  {
    title: "地域らしさが映像にならない",
    body: "どこでも見られる映像では、わざわざ訪れる理由になりません。その土地の歴史・文化・建物そのものを題材にすることが出発点です。",
  },
  {
    title: "許可と現場の条件が多い",
    body: "文化財保護法、屋外広告物条例、景観条例、道路使用、騒音など、屋外の投影には確認すべきことが多くあります。天候・電源・防雨対策も事前の計画が欠かせません。",
  },
];

const steps: readonly { title: string; body: string }[] = [
  {
    title: "ご相談・ヒアリング",
    body: "目的（誘客・回遊・周年・季節行事など）、候補の場所、時期、ご予算の考え方をお聞きします。構想段階でもかまいません。",
  },
  {
    title: "現地の確認",
    body: "投影面・観覧位置・電源・周辺の明るさを確認します。遠方の場合は、図面・写真の共有によるリモート検証のあと、必要最低限の日程で現地に入ります。",
  },
  {
    title: "企画・演出設計",
    body: "地域の歴史・文化・建物の形を読み込み、その場所でしか成立しない映像と観覧体験を設計します。",
  },
  {
    title: "許可・関係者との調整",
    body: "必要な許可と申請の段取りを整理し、担当部署・施設・地域の方々との調整を進めます。",
  },
  {
    title: "映像制作・機材計画",
    body: "3DCGを含む映像を自社で制作し、投影幅や観覧距離に合った機材の台数・輝度・電源を計画します。",
  },
  {
    title: "設置・試写・当日運用",
    body: "設置、投影テスト、当日の運用、撤去まで対応します。常設の場合は運用と映像更新の設計まで行います。",
  },
];

const targets = ["城郭・天守", "神社・寺院", "歴史的建造物・庁舎", "建物外壁・まちなか", "滝・自然物", "季節行事・周年イベント"];

const faqs: readonly (readonly [string, string])[] = [
  [
    "自治体・地方のプロジェクションマッピングの費用はどれくらいですか。",
    "屋外は、建物1面・投影幅10〜20m・1〜3日間の小〜中規模で500万円からが目安です（税抜）。屋内の展示・施設であれば200万円からです。映像の制作量、開催日数、機材の台数と輝度、許可・仮設電源・防雨対策で変動します。",
  ],
  [
    "準備期間はどのくらい必要ですか。",
    "規模やコンテンツの内容により異なりますが、ご契約から本番まで通常1.5ヶ月〜3ヶ月程度です。常設向けのシステム構築を伴う場合は、4ヶ月〜半年程度を見込む場合もあります。",
  ],
  [
    "東京から離れた地域でも対応できますか。",
    "対応できます。遠方の場合は、事前の図面・写真共有によるリモート検証を行った後、必要最低限の日程でエンジニアが現地入りする等、コストを抑えた進行もご提案できます。",
  ],
  [
    "まだ場所も予算も決まっていませんが、相談できますか。",
    "できます。目的や候補地をお聞きして、実現できる演出と規模の目安をお伝えします。オンラインでのご相談も可能で、この段階で費用は発生しません。",
  ],
];

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "@id": `${appUrl(PATH)}#faq`,
  mainEntity: faqs.map(([name, text]) => ({
    "@type": "Question",
    name,
    acceptedAnswer: { "@type": "Answer", text },
  })),
};

/** 関連する解説記事（このサイトで公開済み） */
const guides: readonly { slug: string; title: string }[] = [
  { slug: "nighttime-economy-projection-mapping-tourism-guide", title: "ナイトタイムエコノミー×プロジェクションマッピング｜夜間観光の設計方法" },
  { slug: "regional-revitalization-projection-mapping-historic-buildings", title: "地方創生イベントのプロジェクションマッピング｜城郭・寺社・歴史的建造物への投影と注意点" },
  { slug: "projection-mapping-subsidy-municipality-2026", title: "プロジェクションマッピングに使える補助金・交付金｜自治体・観光協会向けの探し方" },
  { slug: "shrine-temple-projection-mapping-guide", title: "神社・お寺でプロジェクションマッピングを行うには｜寺社が気にする5つのこと" },
  { slug: "outdoor-vs-indoor-projection-mapping", title: "屋外プロジェクションマッピングと室内の違い｜明るさ・天気・許可・費用" },
];

/** 公共の場での制作例として見せる実績（/works に掲載済みのもの） */
const relatedCases = ["expo-osaka-healthcare-pavilion", "shin-okubo-sync-vision", "wanote-azabu"]
  .map((slug) => getWorkCase(slug))
  .filter((c) => c !== undefined);

export default function RegionalPage() {
  return (
    <LegacyPageShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(faqJsonLd)} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(breadcrumbJsonLd("自治体・地方の方へ", PATH))} />

      <section className="legacy-hero regional-hero">
        <p>FOR MUNICIPALITIES &amp; REGIONS</p>
        <h1 className="regional-title">
          日本の夜から、
          <br />
          面白くしていく。
        </h1>
        <p className="regional-sub">自治体・観光協会・地域の方へ</p>
      </section>

      {/* 直接回答ブロック */}
      <section className="legacy-section case-answer" aria-labelledby="regional-answer-title">
        <h2 id="regional-answer-title" className="case-answer-title">
          MIRASISONEが自治体・地方でできること
        </h2>
        <p>
          MIRASISONEは、城郭・寺社・歴史的建造物・まちなかの夜を、プロジェクションマッピングで「わざわざ訪れたくなる場所」にする企画制作会社です。
          地域の歴史や建物そのものを題材にした映像を自社で制作し、機材の選定・設置、当日の運用まで一貫して担当します。
        </p>
        <dl className="case-facts">
          <div>
            <dt>費用の目安</dt>
            <dd>屋外 500万円から／屋内 200万円から（税抜）</dd>
          </div>
          <div>
            <dt>準備期間</dt>
            <dd>ご契約から本番まで通常1.5〜3ヶ月程度。常設のシステム構築を伴う場合は4ヶ月〜半年程度</dd>
          </div>
          <div>
            <dt>対応範囲</dt>
            <dd>企画・映像制作・機材・設置・運用まで一貫対応。遠方・地方にも対応</dd>
          </div>
        </dl>
      </section>

      <section className="legacy-section legacy-two-column">
        <div>
          <p className="legacy-kicker">WHY NIGHT</p>
          <h2>
            夜が変わると、
            <br />
            まちの滞在が変わる。
          </h2>
        </div>
        <div className="legacy-copy">
          <p>
            昼に訪れて、夕方には帰ってしまう。夜に目的地がないと、宿泊にも、夜の飲食にもつながりません。
            反対に、夜にしか見られない景色があれば、滞在は一晩に延び、まちを歩く理由が生まれます。
          </p>
          <p>
            プロジェクションマッピングは、建物や自然の凹凸に合わせて映像を重ねる技術です。
            すでにある城や寺社、庁舎や外壁をそのまま舞台にできるため、新しい施設を建てずに「夜の目的地」をつくれます。
          </p>
        </div>
      </section>

      <section className="legacy-section">
        <p className="legacy-kicker">CHALLENGES</p>
        <h2>地域の夜が抱えている課題</h2>
        <div className="legacy-value-grid regional-grid">
          {challenges.map((item) => (
            <article key={item.title}>
              <h3 className="regional-card-title">{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="legacy-section">
        <p className="legacy-kicker">WHERE</p>
        <h2>舞台にできる場所</h2>
        <ul className="regional-targets">
          {targets.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>

      <section className="legacy-section">
        <p className="legacy-kicker">HOW WE WORK</p>
        <h2>進め方</h2>
        <ol className="regional-steps">
          {steps.map((step) => (
            <li key={step.title}>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
        <p className="price-section-lead">
          屋外の費用には、許可申請の実費・仮設電源・防雨対策の実費が別途かかる場合があります。
          規模ごとの金額は<Link href="/price">費用の目安</Link>にまとめています。
        </p>
      </section>

      {relatedCases.length > 0 ? (
        <section className="legacy-section">
          <p className="legacy-kicker">WORKS</p>
          <h2>制作実績</h2>
          <ul className="case-others">
            {relatedCases.map((c) => (
              <li key={c.slug}>
                <Link href={workCasePath(c.slug)}>
                  <Image src={c.image.src} alt="" width={c.image.width} height={c.image.height} sizes="(max-width: 760px) 50vw, 360px" />
                  <span className="case-others-category">{c.category}</span>
                  <span className="case-others-title">{c.title}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="price-section-lead">
            <Link href="/works">すべての実績を見る</Link>
          </p>
        </section>
      ) : null}

      <section className="legacy-section">
        <p className="legacy-kicker">FAQ</p>
        <h2>よくいただく質問</h2>
        <dl className="legacy-table">
          {faqs.map(([question, answer]) => (
            <div key={question}>
              <dt>{question}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="legacy-section">
        <p className="legacy-kicker">GUIDES</p>
        <h2 className="case-small-heading">自治体・観光の担当者向けの解説</h2>
        <ul className="case-links">
          {guides.map((g) => (
            <li key={g.slug}>
              <a href={postCanonicalUrl(g.slug)}>{g.title}</a>
            </li>
          ))}
          <li>
            <a href="https://outdoor.mirasisone.com">屋外プロジェクションマッピング（城郭・寺社・自治体イベント向けの専用ページ）</a>
          </li>
        </ul>
      </section>

      <section className="legacy-section price-cta">
        <h2>まずは、候補の場所の話から。</h2>
        <p>
          目的・候補地・時期をお聞きして、実現できる演出と規模の目安をお伝えします。
          予算化の前の情報収集や、庁内検討用の概算だけのご相談も歓迎です。オンラインでのご相談も可能で、この段階で費用は発生しません。
        </p>
        <Link className="site-chrome-cta" href="/contact">
          無料で相談する
        </Link>
        <ul className="case-cta-links">
          <li>
            <Link href="/price">費用の目安を見る</Link>
          </li>
          <li>
            <Link href="/works">実績一覧を見る</Link>
          </li>
          <li>
            <Link href="/">トップへ</Link>
          </li>
        </ul>
      </section>
    </LegacyPageShell>
  );
}
