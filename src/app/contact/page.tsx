import type { Metadata } from "next";
import { StaticHtmlPage } from "@/components/StaticHtmlPage";
import { contactPage } from "@/content/contact";
import { appUrl, BASE_OPEN_GRAPH, DEFAULT_OG_IMAGE } from "@/content/site";
import { breadcrumbJsonLd, jsonLdScript } from "@/content/structured-data";

export const metadata: Metadata = {
  title: "お問い合わせ・無料相談｜費用のお見積りも",
  description:
    "空間演出、プロジェクションマッピング、3DCGコンテンツ制作のご相談はこちら。企画・設計から実装まで、MIRASISONEがご対応します。",
  alternates: {
    // www 側に /contact は存在しない（404）ため apex の絶対URLを正規URLにする
    canonical: appUrl("/contact"),
  },
  openGraph: {
    ...BASE_OPEN_GRAPH,
    title: "CONTACT | MIRASISONE",
    description:
      "空間演出、プロジェクションマッピング、3DCGコンテンツ制作のご相談はこちら。企画・設計から実装まで、MIRASISONEがご対応します。",
    url: appUrl("/contact"),
    images: [DEFAULT_OG_IMAGE],
  },
};

// Cloudflare Turnstile のサイトキー（公開してよい値）。
// 未設定のあいだはウィジェットを出さない＝API 側も検証しないので、従来どおり送信できる。
const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

export default function ContactPage() {
  const turnstileWidget = turnstileSiteKey
    ? `<div class="cf-turnstile" data-sitekey="${turnstileSiteKey}" data-language="ja"></div>`
    : "";
  const body = contactPage.body
    .replace('onsubmit="return handleContactPageSubmit(event)"', 'method="post" action="/api/contact"')
    .replace('<input type="checkbox" required>', '<input type="checkbox" name="privacy" value="accepted" required>')
    .replace('id="company" name="company"', 'id="company" name="company" autocomplete="organization" maxlength="5000"')
    .replace('id="company_url" name="company_url"', 'id="company_url" name="company_url" autocomplete="url" inputmode="url" maxlength="500"')
    .replace('id="name" name="name"', 'id="name" name="name" autocomplete="name" maxlength="5000"')
    .replace('id="kana" name="kana"', 'id="kana" name="kana" maxlength="5000"')
    .replace('id="email" name="email"', 'id="email" name="email" autocomplete="email" inputmode="email" maxlength="254"')
    .replace('id="overview" name="overview"', 'id="overview" name="overview" maxlength="5000"')
    .replace('id="location" name="location"', 'id="location" name="location" maxlength="5000"')
    .replace('<button class="form-submit"', `${turnstileWidget}<p class="contact-feedback" role="alert" tabindex="-1" hidden></p><button class="form-submit"`);
  const style = contactPage.style + `
    .contact-feedback:not([hidden]) { display: block; margin: 20px 0; padding: 16px; border: 1px solid #b54747; background: #fff4f4; color: #8d2525; font: 400 15px/1.8 "Noto Sans JP",sans-serif; overflow-wrap: anywhere; }
    .contact-form :is(.form-input,.form-select,.form-textarea) { font-size: 16px; }
    .contact-form .form-submit:disabled { cursor: wait; opacity: .7; }
    .contact-form .cf-turnstile { margin: 20px 0 4px; }
    .nav-drawer { max-height: calc(100dvh - 64px); overflow-y: auto; }
  `;
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(breadcrumbJsonLd("お問い合わせ", "/contact"))} />
      {/* StaticHtmlPage のスクリプト注入は requestIdleCallback のあとなので、
          Turnstile はここで直に読む。フォームを埋め終わる前にトークンを用意させる。 */}
      {turnstileSiteKey ? (
        <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
      ) : null}
      <StaticHtmlPage page={{ ...contactPage, body, style }} />
    </>
  );
}
