import type { Metadata } from "next";
import { StaticHtmlPage } from "@/components/StaticHtmlPage";
import { worksPage } from "@/content/works";
import { caseLinkStyles, withCaseLinks, withWorkLinks, workLinkStyles } from "@/content/works-links";
import { workCases } from "@/content/work-cases";
import { BASE_OPEN_GRAPH, DEFAULT_OG_IMAGE } from "@/content/site";
import { breadcrumbJsonLd, jsonLdScript, servicesJsonLd } from "@/content/structured-data";

// 実績カードから映像のページへ飛べるようにする（2026-11-25。理由は works-links.ts に書いた）
// 実績一覧の下に、実績詳細ページと自治体・地方向けページへの導線を足す（2027-01-02）
const page = {
  ...worksPage,
  body: withCaseLinks(withWorkLinks(worksPage.body), workCases),
  style: worksPage.style + workLinkStyles + caseLinkStyles,
};

export const metadata: Metadata = {
  title: "制作実績・サービス｜プロジェクションマッピング / 3DCG",
  description:
    "プロジェクションマッピング、3DCG映像制作、AR・XRコンテンツ、イマーシブ空間演出の制作領域と実績を紹介します。",
  alternates: {
    canonical: "/works",
  },
  openGraph: {
    ...BASE_OPEN_GRAPH,
    title: "SERVICES & WORKS | MIRASISONE",
    description:
      "空間演出・3DCG・AR / XRコンテンツ制作のサービスと制作実績を紹介します。",
    url: "/works",
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function WorksPage() {
  return (
    <>
      {/* 提供サービスの一覧 */}
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(servicesJsonLd)} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(breadcrumbJsonLd("実績・サービス", "/works"))} />
      <StaticHtmlPage page={page} contactLinks />
    </>
  );
}
