import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LegacyPageShell } from "@/components/LegacyPageLayout";
import { APP_ORIGIN, appUrl, BASE_OPEN_GRAPH, postCanonicalUrl } from "@/content/site";
import { jsonLdScript } from "@/content/structured-data";
import { getWorkCase, workCasePath, workCases, workVideoHref } from "@/content/work-cases";

type WorkCasePageProps = {
  params: Promise<{ slug: string }>;
};

/** 実績は work-cases.ts にあるものだけ。それ以外の slug は 404 にする */
export const dynamicParams = false;

export function generateStaticParams() {
  return workCases.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: WorkCasePageProps): Promise<Metadata> {
  const { slug } = await params;
  const workCase = getWorkCase(slug);
  if (!workCase) return { title: "実績が見つかりません" };
  const path = workCasePath(workCase.slug);
  return {
    // "| MIRASISONE" は layout.tsx の title.template が付ける
    title: `${workCase.title}｜制作実績`,
    description: workCase.description,
    alternates: { canonical: path },
    openGraph: {
      ...BASE_OPEN_GRAPH,
      title: `${workCase.title}｜制作実績 | MIRASISONE`,
      description: workCase.description,
      url: path,
      images: [{ url: workCase.image.src, width: workCase.image.width, height: workCase.image.height, alt: workCase.image.alt }],
    },
  };
}

export default async function WorkCasePage({ params }: WorkCasePageProps) {
  const { slug } = await params;
  const workCase = getWorkCase(slug);
  if (!workCase) notFound();

  const path = workCasePath(workCase.slug);
  const videoHref = workVideoHref(workCase);
  const videoExternal = videoHref?.startsWith("http") ?? false;
  const others = workCases.filter((c) => c.slug !== workCase.slug);

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "ホーム", item: APP_ORIGIN },
      { "@type": "ListItem", position: 2, name: "実績・サービス", item: appUrl("/works") },
      { "@type": "ListItem", position: 3, name: workCase.title, item: appUrl(path) },
    ],
  };
  const creativeWork = {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    "@id": `${appUrl(path)}#work`,
    name: workCase.title,
    description: workCase.answer,
    genre: workCase.category,
    image: appUrl(workCase.image.src),
    url: appUrl(path),
    creator: { "@id": `${APP_ORIGIN}/#organization` },
    ...(videoHref && videoExternal ? { sameAs: [videoHref] } : {}),
  };

  return (
    <LegacyPageShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(breadcrumb)} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(creativeWork)} />

      <nav className="case-breadcrumb" aria-label="パンくずリスト">
        <Link href="/">ホーム</Link>
        <span aria-hidden="true">/</span>
        <Link href="/works">実績・サービス</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{workCase.title}</span>
      </nav>

      <section className="case-hero">
        <p className="legacy-kicker">WORKS / {workCase.category}</p>
        <h1>{workCase.title}</h1>
        <p className="case-place">{workCase.place}</p>
        <figure className="case-photo">
          <Image
            src={workCase.image.src}
            alt={workCase.image.alt}
            width={workCase.image.width}
            height={workCase.image.height}
            sizes="(max-width: 1120px) 100vw, 1120px"
            priority
          />
        </figure>
      </section>

      {/* 直接回答ブロック。検索結果・AIの回答に引用されやすいよう、何をしたかを冒頭に平文で置く */}
      <section className="legacy-section case-answer" aria-labelledby="case-answer-title">
        <h2 id="case-answer-title" className="case-answer-title">
          この実績で何をしたか
        </h2>
        <p>{workCase.answer}</p>
        {videoHref ? (
          <a
            className="case-video-link"
            href={videoHref}
            {...(videoExternal ? { target: "_blank", rel: "noopener" } : {})}
          >
            映像を見る{videoExternal ? "（新しいタブで開きます）" : ""}
          </a>
        ) : null}
      </section>

      <section className="legacy-section legacy-two-column">
        <div>
          <p className="legacy-kicker">CHALLENGE</p>
          <h2>課題</h2>
        </div>
        <ul className="case-list">
          {workCase.challenges.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section className="legacy-section legacy-two-column">
        <div>
          <p className="legacy-kicker">WHAT WE DID</p>
          <h2>MIRASISONEがやったこと</h2>
        </div>
        <ul className="case-list">
          {workCase.did.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section className="legacy-section legacy-two-column">
        <div>
          <p className="legacy-kicker">POINTS</p>
          <h2>演出のポイント</h2>
        </div>
        <ul className="case-list">
          {workCase.points.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section className="legacy-section">
        <p className="legacy-kicker">MORE DETAILS</p>
        <h2 className="case-small-heading">くわしい制作の記録</h2>
        <ul className="case-links">
          {workCase.sources.map((source) => (
            <li key={source.slug}>
              <a href={postCanonicalUrl(source.slug)}>{source.title}</a>
            </li>
          ))}
        </ul>
      </section>

      <section className="legacy-section price-cta">
        <h2>同じような演出を、あなたの空間でも。</h2>
        <p>
          空間・目的・ご予算をお聞きして、実現できる演出と規模の目安をお伝えします。
          構想段階・概算だけのご相談も歓迎です。オンラインでのご相談も可能で、この段階で費用は発生しません。
        </p>
        <Link className="site-chrome-cta" href="/contact">
          無料で相談する
        </Link>
        <ul className="case-cta-links">
          <li>
            <Link href="/price">費用の目安を見る</Link>
          </li>
          <li>
            <Link href="/works">実績一覧に戻る</Link>
          </li>
          <li>
            <Link href="/">トップへ</Link>
          </li>
        </ul>
      </section>

      <section className="legacy-section">
        <p className="legacy-kicker">OTHER WORKS</p>
        <h2 className="case-small-heading">ほかの実績</h2>
        <ul className="case-others">
          {others.map((c) => (
            <li key={c.slug}>
              <Link href={workCasePath(c.slug)}>
                <Image src={c.image.src} alt="" width={c.image.width} height={c.image.height} sizes="(max-width: 760px) 50vw, 260px" />
                <span className="case-others-category">{c.category}</span>
                <span className="case-others-title">{c.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </LegacyPageShell>
  );
}
