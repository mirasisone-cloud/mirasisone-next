import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import { APP_ORIGIN, BASE_OPEN_GRAPH, DEFAULT_OG_IMAGE } from "@/content/site";
import { jsonLdScript, organizationJsonLd, websiteJsonLd } from "@/content/structured-data";
import AdAttribution from "@/components/AdAttribution";

export const metadata: Metadata = {
  metadataBase: new URL(APP_ORIGIN),
  title: {
    default: "MIRASISONE",
    template: "%s | MIRASISONE",
  },
  description:
    "MIRASISONEは、プロジェクションマッピング、3DCG、AR・XRを活用し、空間体験の企画から制作、実装まで支援します。",
  // canonical はここに置かない。置くと、指定を忘れたページ（404 など）まで
  // すべて「正規URL = トップ」と宣言してしまう。公開ページは各 page.tsx で自分のURLを指定している。
  openGraph: {
    ...BASE_OPEN_GRAPH,
    // 既定のOG画像。これが無いと、個別に指定しているTOPと記事以外のページは
    // SNSやLINEで共有したとき画像なしのテキストリンクになり、
    // Twitterカードも summary_large_image から summary に落ちる（2026-11-26 に実測）。
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <head>
        {/*
          Inter と Oswald は自前ホストに切り替えた（2026-11-29）。
          以前はここに fonts.googleapis.com への link があり、それ1本が描画を止めていた。
          本番のHTMLを書き換えて実測（Pixel 7 / 4G相当 / CPU 4倍スロットル）:
            link あり        FCP 7,312ms / LCP 7,312ms
            link を全部外す  FCP 1,440ms / LCP 5,100ms
          Noto Sans JP / Noto Serif JP は Google 側が CJK を約120個の unicode-range に
          分割して返すため CSS 自体が大きく、しかも第三者ドメインの DNS・TLS・取得を
          待ってから描画が始まっていた。
          日本語は下の jp-subset.css が受け持つ。収録外の文字は端末の日本語フォントに落ちる。
          記事を追加したら scripts/subset-jp-fonts.mjs を回す運用は変わらない。
        */}
        <link rel="stylesheet" href="/fonts/latin-subset.css" />
        {/*
          サイトで実際に使う文字だけを収録した自前の日本語フォント。
          Google Fonts をやめたので、ここが日本語の唯一の供給元になった。
          収録外の文字は端末の日本語フォント（Hiragino / Yu Gothic 等）に落ちる。
          記事を追加して新しい漢字が出たら scripts/subset-jp-fonts.mjs で作り直す。
        */}
        <link rel="stylesheet" href="/fonts/jp-subset.css" />
        {/*
          アイコンは使っている32種類だけを収録した自前ホストのフォントを読む。
          以前は CDN から全アイコン(約1,500種)のフォントとCSSを3セット落としていて、
          それだけで約660KBあった。作り直す手順は scratchpad/subset-icons.mjs。
        */}
        <link rel="stylesheet" href="/fonts/phosphor-subset.css" />
      </head>
      <body>
        {/* 会社情報とサイト情報。検索結果での表示に使われる */}
        <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(organizationJsonLd)} />
        <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(websiteJsonLd)} />
        {/* 着地時の広告パラメータを拾う。問い合わせの流入元判別に使う */}
        <AdAttribution />
        {children}

        <Script src="https://www.googletagmanager.com/gtag/js?id=G-37LHBTLMGH" strategy="afterInteractive" />
        {/* GA4: G-37LHBTLMGH は既存のタグ（過去データ継続のため残す）。G-3TVCRYEEPG が正しい測定ID。
            gtag.js の読み込みと初期化は1回だけにして、config を2つ並べる（各IDへ1回ずつ送信） */}
        <Script id="ga4-init" strategy="afterInteractive">{`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', 'G-37LHBTLMGH');
          gtag('config', 'G-3TVCRYEEPG');
        `}</Script>
        {/* Microsoft Clarity（ヒートマップ・セッション録画） */}
        <Script id="microsoft-clarity" strategy="afterInteractive">{`
          (function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window, document, "clarity", "script", "1024ag3f3tz");
        `}</Script>
      </body>
    </html>
  );
}
