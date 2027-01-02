import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { blogNavCategories, blogPosts } from "@/content/blog";
import { appUrl, BASE_OPEN_GRAPH, DEFAULT_OG_IMAGE } from "@/content/site";
import { breadcrumbJsonLd, jsonLdScript } from "@/content/structured-data";

export const metadata: Metadata = {
  title: "プロジェクションマッピングの記事一覧｜事例・東京・屋外",
  description:
    "MIRASISONEのブログ記事一覧です。プロジェクションマッピング、3D映像制作、デジタルサイネージ、空間演出に関する記事を掲載しています。",
  alternates: {
    canonical: appUrl("/blog"),
  },
  openGraph: {
    ...BASE_OPEN_GRAPH,
    title: "TOPICS・NEWS | MIRASISONE",
    description:
      "MIRASISONEのブログ記事一覧です。プロジェクションマッピング、3D映像制作、デジタルサイネージ、空間演出に関する記事を掲載しています。",
    url: appUrl("/blog"),
    images: [DEFAULT_OG_IMAGE],
  },
};

type Props = {
  searchParams: Promise<{ category?: string }>;
};

export default async function BlogPage({ searchParams }: Props) {
  const { category } = await searchParams;

  const visiblePosts =
    category && category !== "All Posts"
      ? blogPosts.filter(
          (post) =>
            post.category === category ||
            (post.categories && post.categories.includes(category))
        )
      : blogPosts;

  return (
    <>
      <SiteHeader />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(breadcrumbJsonLd("記事一覧", "/blog"))} />
      <main className="wix-blog-page" id="top">
      <header className="wix-blog-head">
        <p className="wix-blog-kicker">TOPICS・NEWS</p>
        <h1>プロジェクションマッピング・空間演出のお役立ち記事</h1>
      </header>

      <nav className="wix-blog-nav" aria-label="Blog categories">
        {blogNavCategories.map((cat) => (
          <Link
            href={
              cat === "All Posts"
                ? "/blog"
                : `/blog?category=${encodeURIComponent(cat)}`
            }
            key={cat}
            className={
              (!category && cat === "All Posts") || category === cat
                ? "active"
                : undefined
            }
          >
            {cat}
          </Link>
        ))}
      </nav>

      <section className="wix-post-list" aria-label="ブログ記事一覧">
        {visiblePosts.map((post, index) => (
          <article className="wix-post-card" key={`${post.slug}-${index}`}>
            <Link className="wix-post-image" href={`/post/${encodeURIComponent(post.slug)}`}>
              <Image src={post.eyecatch} alt={post.title} fill sizes="(max-width: 900px) 100vw, 454px" priority={index === 0} />
            </Link>
            <div className="wix-post-body">
              <div className="wix-post-topline">
                <span>{post.publishedAt}</span>
              </div>
              <Link
                  className="wix-post-category"
                  href={`/blog?category=${encodeURIComponent(post.category)}`}
                >
                {post.category}
              </Link>
              {/* 記事名は見出しにする（検索エンジンと読み上げの手がかりになる） */}
              <h2 className="wix-post-heading">
                <Link className="wix-post-title" href={`/post/${encodeURIComponent(post.slug)}`}>
                  {post.title}
                </Link>
              </h2>
              <p>{post.description}</p>
            </div>
          </article>
        ))}
      </section>

      <a className="wix-page-top" href="#top" aria-label="ページ上部へ戻る">
        ⌃
      </a>
    </main>
      <SiteFooter />
    </>
  );
}
