import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    turbopack: {
          root: __dirname,
    },
    images: {
          remotePatterns: [
            { protocol: "https", hostname: "static.wixstatic.com" },
            { protocol: "https", hostname: "images.microcms-assets.io" },
                ],
    },
    // 最低限のセキュリティヘッダー。別サイトへの埋め込みや MIME 推測を防ぐ
    async headers() {
          return [
            {
                      source: "/:path*",
                      headers: [
                                { key: "X-Content-Type-Options", value: "nosniff" },
                                { key: "X-Frame-Options", value: "SAMEORIGIN" },
                                { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                                { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
                      ],
            },
                ];
    },
    async redirects() {
          return [
            {
                      source: "/home",
                      destination: "/",
                      permanent: true,
            },
            {
                      source: "/services-works",
                      destination: "/works",
                      permanent: true,
            },
            {
                      source: "/privacy-polic",
                      destination: "/privacy-policy",
                      permanent: true,
            },
            // 旧広告のリンク先。アクセスはあるのに 404 だった
            {
                      source: "/privacy",
                      destination: "/privacy-policy",
                      permanent: true,
            },
            {
                      source: "/corporate",
                      destination: "/company",
                      permanent: true,
            },
            // よくある綴りで来たときに 404 にしない
            ...["/about", "/kaisha", "/outline", "/company-profile"].map((source) => ({
                      source,
                      destination: "/company",
                      permanent: true,
            })),
            ...["/inquiry", "/contact-us"].map((source) => ({
                      source,
                      destination: "/contact",
                      permanent: true,
            })),
            // 削除済みの旧記事。Search Console が 404 を検出していた（2026-11-01 以降、12日間）。
            // 内容が最も近い費用ガイドへ恒久リダイレクトする。
            {
                      source: "/post/immersive-space-production-cost-guide",
                      destination: "/post/projection-mapping-cost-guide",
                      permanent: true,
            },
                          // 削除済みの旧記事。新しいURLで再公開した（2026-11-22）
            {
                      source: "/post/corporate-pr-video-3dcg-cost-guide",
                      destination: "/post/corporate-pr-video-3dcg-guide",
                      permanent: true,
            },
            // 屋外の記事2本がほぼ同じ内容で評価が割れていたため、1本に統合した（2026-11-30）
            {
                      source: "/post/outdoor-pm-cost-and-ordering-guide-2026",
                      destination: "/post/outdoor-projection-mapping-guide-2026",
                      permanent: true,
            },
            // 費用ガイドと内容が重なる2025年版の記事を、費用ガイドに統合した（2026-11-30）。
            // 日本語のURLは、エンコードした形とそのままの形の両方で受ける
            ...[
                      "/post/%E3%80%902025%E5%B9%B4%E7%89%88%E3%80%91%E3%83%97%E3%83%AD%E3%82%B8%E3%82%A7%E3%82%AF%E3%82%B7%E3%83%A7%E3%83%B3%E3%83%9E%E3%83%83%E3%83%94%E3%83%B3%E3%82%B0%E5%B0%8E%E5%85%A5%E8%B2%BB%E7%94%A8%E3%81%A8%E6%88%90%E5%8A%9F%E3%83%91%E3%82%BF%E3%83%BC%E3%83%B3-%E7%84%A1%E6%96%99%E8%A6%8B%E7%A9%8D%E3%82%82%E3%82%8A%E3%82%AC%E3%82%A4%E3%83%89",
                      "/post/【2025年版】プロジェクションマッピング導入費用と成功パターン-無料見積もりガイド",
            ].map((source) => ({
                      source,
                      destination: "/post/projection-mapping-cost-guide",
                      permanent: true,
            })),
            // 同じタイトル・ほぼ同じ本文の記事が2つのURLで公開されていた（2026-12-06 に発見）。
            // -1 側は Q&A と STEP が1段落に潰れた劣化版だったので、そちらを本体へ寄せる。
            {
                      source: "/post/projection-mapping-seisaku-guide-1",
                      destination: "/post/projection-mapping-seisaku-guide",
                      permanent: true,
            },
            {
                      source: "/news",
                      destination: "/blog",
                      permanent: true,
            },
            {
                      source: "/service",
                      destination: "/works",
                      permanent: true,
            },
                ];
    },
};

export default nextConfig;
