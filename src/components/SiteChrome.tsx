import Image from "next/image";
import Link from "next/link";

/**
 * ブログ・記事・404 用の共通ヘッダー／フッター。
 * これらのページは検索からの入口になるため、実績や問い合わせへ進める導線を必ず置く。
 */
export function SiteHeader() {
  return (
    <header className="site-chrome-header">
      {/* TOP と同じロゴ・同じ説明文にそろえる */}
      <Link className="site-chrome-logo" href="/">
        <Image src="/mirasisone_rogo_ol.png" alt="MIRASISONE" width={480} height={362} priority />
        <span className="site-chrome-logo-sub">
          MIRASISONE｜プロジェクションマッピング・
          <br />
          3DCG動画制作｜AR・VR制作｜東京
        </span>
      </Link>
      <nav className="site-chrome-nav" aria-label="サイト内の主なページ">
        <Link href="/works">実績・サービス</Link>
        <Link href="/price">費用</Link>
        <Link href="/blog">記事</Link>
        <Link href="/company">会社概要</Link>
        <Link href="/recruit">採用</Link>
        <Link className="site-chrome-cta" href="/contact">
          無料相談
        </Link>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-chrome-footer">
      <div className="site-chrome-footer-cta">
        <p>空間演出・プロジェクションマッピングのご相談は、構想段階からお気軽にどうぞ。</p>
        <Link href="/contact">無料で相談する</Link>
      </div>
      <nav className="site-chrome-footer-nav" aria-label="フッターのリンク">
        <Link href="/">トップ</Link>
        <Link href="/works">実績・サービス</Link>
        <Link href="/price">費用の目安</Link>
        <Link href="/regional">自治体・地方の方へ</Link>
        <Link href="/blog">記事一覧</Link>
        <Link href="/company">会社概要</Link>
        <Link href="/recruit">採用情報</Link>
        <Link href="/privacy-policy">プライバシーポリシー</Link>
      </nav>
      <p className="site-chrome-copy">© MIRASISONE Inc.</p>
    </footer>
  );
}
