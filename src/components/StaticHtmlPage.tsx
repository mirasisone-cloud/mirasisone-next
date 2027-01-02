"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  buildStructuredAttribution,
  formatAdAttribution,
  newInquiryId,
  readAdAttribution,
} from "@/components/AdAttribution";

type StaticPageData = {
  readonly title: string;
  readonly style: string;
  readonly body: string;
  readonly scripts: readonly string[];
  readonly scriptTags?: readonly StaticScript[];
};

type StaticScript = {
  readonly src?: string;
  readonly content?: string;
};

type StaticHtmlPageProps = {
  page: StaticPageData;
  contactLinks?: boolean;
  pageId?: string;
};

const pageLayoutOverrides = `
  body :is(#projection, #movie, #ar-xr, #immersive, #works, #services, #contact-form) {
    scroll-margin-top: 88px;
  }
  @media (max-width: 1180px) {
    body .str2-section .str2-layout {
      display: flex !important;
      flex-direction: column !important;
      gap: clamp(20px, 4vw, 36px) !important;
    }

    body .str2-section .str2-list {
      order: 1 !important;
      width: 100% !important;
    }

    body .str2-section .str2-image-wrap {
      order: 2 !important;
      position: relative !important;
      top: auto !important;
      display: flex !important;
      width: 100% !important;
      height: clamp(280px, 48vw, 460px) !important;
      margin-top: clamp(14px, 3vw, 28px) !important;
      border-radius: 16px !important;
      overflow: hidden !important;
    }

    body .str2-section .str2-images {
      width: 100% !important;
      height: 100% !important;
      flex: none !important;
    }
  }

  /* メニュー項目を足したぶん、狭い画面ではヘッダーが詰まるので整理する */
  @media (max-width: 1200px) {
    body #main-nav .nav-links { gap: 14px !important; font-size: 12px !important; }
    body #main-nav .nav-links .exp-designed { display: none !important; }
    body #main-nav .nav-logo-copy { display: none !important; }
  }
`;

/** ローカル画像を Next の画像最適化（自動リサイズ・webp 変換）経由で配信する */
function optimizeImages(html: string) {
  const url = (src: string, w: number) => `/_next/image?url=${encodeURIComponent(src)}&w=${w}&q=75`;
  return html.replace(/<img([^>]*?)src="(\/[^"]+\.(?:png|jpe?g|webp))"([^>]*?)>/gi, (tag, before, src, after) => {
    if (/srcset=/i.test(tag)) return tag;
    return `<img${before}src="${url(src, 1200)}" srcset="${url(src, 640)} 640w, ${url(src, 1200)} 1200w, ${url(src, 1920)} 1920w" sizes="(max-width: 768px) 100vw, 1200px"${after}>`;
  });
}

/**
 * 画面に入るまで画像を読まない。
 * 読み込み直後は全部の画像を取りに行っていて、下のほうの画像が最初の表示の帯域を奪っていた。
 * 先頭の数枚は最初の画面に出るので、そのまま先に読む。
 */
function lazyLoadImages(html: string, eagerCount = 2) {
  let seen = 0;
  return html.replace(/<img([^>]*)>/gi, (tag, attrs: string) => {
    seen += 1;
    if (seen <= eagerCount || /loading\s*=/i.test(attrs)) return tag;
    return `<img${attrs.replace(/\/\s*$/, "")} loading="lazy" decoding="async">`;
  });
}

function rewriteLinks(html: string, contactLinks = false) {
  let nextHtml = html
    .replaceAll("mirasisone-works-renewal.html#", "/#")
    .replaceAll("mirasisone-works-renewal.html", "/")
    .replaceAll("20260705_mirasisone-contact-page.html", "/contact")
    .replaceAll("mirasisone-contact-page.html", "/contact")
    .replaceAll("#works-projection", "#projection")
    .replaceAll("#works-movie", "#movie")
    .replace(/<a href="\/">(STORY|VALUE|FLOW|FAQ)<\/a>/g, (_, label: string) => {
      const sections: Record<string, string> = { STORY: "ss-p3", VALUE: "our-value", FLOW: "flow", FAQ: "faq" };
      return `<a href="/#${sections[label]}">${label}</a>`;
    });

  // 相対パスのままだと階層の深いURLで画像が見つからず、最適化も効かない
  nextHtml = nextHtml.replace(/src="(?!https?:|\/|data:)([^"]+\.(?:png|jpe?g|webp|svg))"/gi, 'src="/$1"');

  // 記事ページなどと同じ項目にそろえる（ページ内リンクだけの独自メニューをやめる）
  const commonNav = [
    ['/works', '実績・サービス'],
    // 費用ページは検索需要が太いのに、このナビにだけ入っていなかった（2026-11-26）
    ['/price', '費用'],
    ['/blog', '記事'],
    ['/company', '会社概要'],
    ['/recruit', '採用'],
  ];
  const commonNavHtml = commonNav.map(([href, label]) => `<a href="${href}">${label}</a>`).join("");
  nextHtml = nextHtml
    .replace(
      /(<div class="nav-links">)[\s\S]*?(<a [^>]*class="nav-cta[^"]*"[^>]*>[\s\S]*?<\/a>\s*<\/div>)/,
      `$1${commonNavHtml}$2`,
    )
    .replace(
      /(<div class="nav-drawer"[^>]*>)[\s\S]*?(<a [^>]*class="nav-drawer-cta[^"]*"[^>]*>[\s\S]*?<\/a>\s*<\/div>)/,
      `$1${commonNavHtml}$2`,
    );

  // 会社概要・採用はどのページからも辿れなかったので、フッターに足す
  nextHtml = nextHtml.replace(
    /(<nav class="footer-simple-nav[^>]*>[\s\S]*?)(<\/nav>)/,
    '$1<a href="/price">PRICING</a><a href="/blog">TOPICS</a><a href="/company">COMPANY</a><a href="/recruit">RECRUIT</a><a href="/privacy-policy">PRIVACY</a>$2',
  );

  if (contactLinks) {
    nextHtml = nextHtml
      .replaceAll('href="#contact"', 'href="/contact"')
      .replaceAll('href="#contact-form"', 'href="/contact"')
      .replace('class="contact-cta-card" href="mailto:company@mirasisone.com"', 'class="contact-cta-card" href="/contact"')
      .replace(/href="mailto:company@mirasisone.com"(?=[^>]*class="contact-cta-card)/g, 'href="/contact"');
  }

  return nextHtml;
}

export function StaticHtmlPage({ page, contactLinks = false, pageId }: StaticHtmlPageProps) {
  const body = useMemo(() => lazyLoadImages(optimizeImages(rewriteLinks(page.body, contactLinks))), [page.body, contactLinks]);
  const rootRef = useRef<HTMLDivElement>(null);
  const initializedScripts = useRef(new WeakMap<Element, Set<string>>());

  useEffect(() => {
    document.title = page.title;

    const injectedScripts: HTMLScriptElement[] = [];
    const cleanups: Array<() => void> = [];
    const timeouts: number[] = [];
    let cancelled = false;

    function ensureProjectionValueHover() {
      const items = Array.from(document.querySelectorAll<HTMLElement>(".str2-item"));
      const images = Array.from(document.querySelectorAll<HTMLElement>(".str2-img"));
      const bgNum = document.getElementById("str2BgNum");

      if (!items.length || !images.length) return;

      function playImageMotion(image: HTMLElement) {
        const sweepFilter = image.closest(".str2-images")?.querySelector<HTMLElement>(
          ":scope > .img-reveal-filter",
        );

        image.classList.remove("is-filtering");
        sweepFilter?.classList.remove("is-sweeping");

        void image.offsetWidth;
        if (sweepFilter) {
          void sweepFilter.offsetWidth;
        }

        image.classList.add("is-filtering");
        sweepFilter?.classList.add("is-sweeping");

        const timeout = window.setTimeout(() => {
          image.classList.remove("is-filtering");
          sweepFilter?.classList.remove("is-sweeping");
        }, 1000);
        timeouts.push(timeout);
      }

      function activate(index: string | undefined, motion = true) {
        if (!index) return;

        items.forEach((item) => {
          item.classList.toggle("is-default", item.dataset.img === index);
        });

        images.forEach((image) => {
          const active = image.dataset.index === index;
          image.classList.toggle("is-active", active);
          if (active) {
            image.classList.add("is-visible");
            if (motion) {
              playImageMotion(image);
            }
          }
        });

        if (bgNum) {
          bgNum.textContent = String(Number(index) + 1).padStart(2, "0");
        }
      }

      activate(items[0]?.dataset.img ?? "0", false);

      items.forEach((item) => {
        const onEnter = () => activate(item.dataset.img);
        item.addEventListener("mouseenter", onEnter);
        item.addEventListener("focusin", onEnter);
        cleanups.push(() => {
          item.removeEventListener("mouseenter", onEnter);
          item.removeEventListener("focusin", onEnter);
        });
      });
    }

    function ensureContactFormSubmit() {
      const submitting = new WeakSet<HTMLFormElement>();
      const submitHandler = async (event: SubmitEvent) => {
        event.preventDefault();

        const form = event.currentTarget;
        if (!(form instanceof HTMLFormElement) || submitting.has(form)) return;
        if (!form.reportValidity()) return;

        const button = form.querySelector<HTMLButtonElement>(".form-submit");
        const feedback = form.querySelector<HTMLElement>(".contact-feedback");
        const originalContent = button?.innerHTML ?? "送信する";
        const formData = new FormData(form);
        const payload: Record<string, unknown> = Object.fromEntries(formData.entries());

        // 2027-01: 送信ごとの受付番号。サーバーは UUID ならこれを採用する
        // （サーバーが返した inquiry_id があれば、そちらを正とする）。
        const inquiryId = newInquiryId();
        payload.inquiry_id = inquiryId;
        payload.source_site = "hp";
        payload.form_name = "main_contact";

        // 流入元を添付する。着地時に拾ったものがあれば通知メールに載る。
        // 1行の文字列（attribution）は従来どおり。構造化したもの（attribution_json）も添える。
        // click ID は attribution_json の中にだけ入れ、トップレベルには出さない。
        // 失敗しても問い合わせ自体は止めない（この行で throw させない）。
        try {
          const attribution = readAdAttribution();
          if (attribution) payload.attribution = formatAdAttribution(attribution);
          const structured = buildStructuredAttribution(attribution);
          if (structured) {
            payload.landing_page = structured.landing_page;
            payload.referrer_host = structured.referrer_host;
            payload.utm_source = structured.utm_source;
            payload.utm_medium = structured.utm_medium;
            payload.utm_campaign = structured.utm_campaign;
            payload.utm_term = structured.utm_term;
            payload.utm_content = structured.utm_content;
            payload.ad_platform = structured.ad_platform;
            payload.gad_campaignid = structured.gad_campaignid;
            payload.attribution_json = JSON.stringify(structured);
          }
        } catch {
          // 読めなければ添付しないだけ
        }
        submitting.add(form);
        form.setAttribute("aria-busy", "true");
        if (feedback) { feedback.hidden = true; feedback.textContent = ""; }

        if (button) {
          button.textContent = "送信中...";
          button.disabled = true;
          button.style.background = "";
        }

        try {
          const response = await fetch("/api/contact", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(45000),
          });
          const result = (await response.json().catch(() => ({}))) as {
            message?: string;
            inquiry_id?: unknown;
            accepted?: unknown;
          };

          if (!response.ok) {
            throw new Error(result.message || "送信に失敗しました。");
          }

          // 2026-12-15: /thanks で送る generate_lead に「どんな問い合わせか」を添えるための目印。
          // 営業の売り込みにはまず入らない項目（ご予算・実施予定時期）と広告クリックの有無だけを残す。
          // 名前やメールなど個人を特定する内容は入れない。
          // 2027-01: サーバーが受け付けた（accepted===true）ときだけ残す。
          // スパム判定で成功を装って破棄された送信を GA4 に数えないため。
          if (result.accepted === true) {
            try {
              const params = readAdAttribution()?.params ?? {};
              window.sessionStorage.setItem(
                "lead_meta",
                JSON.stringify({
                  inquiry_id: typeof result.inquiry_id === "string" && result.inquiry_id ? result.inquiry_id : inquiryId,
                  source_site: "hp",
                  form_name: "main_contact",
                  has_budget: Boolean(String(formData.get("budget") ?? "").trim()),
                  has_schedule: Boolean(String(formData.get("schedule") ?? "").trim()),
                  ad_click: Boolean(params.gclid || params.gbraid || params.wbraid),
                  campaign_id: params.gad_campaignid ?? "",
                }),
              );
            } catch {
              // 保存できなくても送信完了の流れは止めない
            }
          }

          form.reset();
          window.location.href = "/thanks";
        } catch (error) {
          const message = error instanceof Error && error.name !== "TimeoutError" && error.name !== "TypeError"
            ? error.message
            : "通信を完了できませんでした。入力内容は保持しています。時間をおいて再度お試しください。";
          if (feedback) {
            feedback.textContent = message;
            feedback.hidden = false;
            feedback.focus();
          }
        } finally {
          submitting.delete(form);
          form.removeAttribute("aria-busy");
          if (button) { button.innerHTML = originalContent; button.disabled = false; }
        }
      };

      document.querySelectorAll<HTMLFormElement>("form.contact-form").forEach((form) => {
        // Register independently of the imported demo scripts and external libraries.
        form.removeAttribute("onsubmit");
        form.addEventListener("submit", submitHandler);
        cleanups.push(() => form.removeEventListener("submit", submitHandler));
      });
    }

    async function runScripts() {
      const contentRoot = rootRef.current?.firstElementChild;
      if (!contentRoot) return;
      let initialized = initializedScripts.current.get(contentRoot);
      if (!initialized) {
        initialized = new Set<string>();
        initializedScripts.current.set(contentRoot, initialized);
      }
      const scriptTags: readonly StaticScript[] =
        page.scriptTags ?? page.scripts.map((content) => ({ content }));

      for (const script of scriptTags) {
        if (cancelled) return;
        const element = document.createElement("script");
        injectedScripts.push(element);

        if (script.src) {
          element.src = script.src;
          element.async = false;
          document.body.appendChild(element);
          await new Promise<void>((resolve) => {
            element.onload = () => resolve();
            element.onerror = () => resolve();
          });
          continue;
        }

        const content = script.content ?? "";
        // Strict Mode and Fast Refresh can restart effects without replacing the DOM.
        if (initialized.has(content)) continue;
        initialized.add(content);
        // Imported pages reuse names such as `hamburger`; keep declarations local.
        element.textContent = `(function () {\n${content}\n}).call(window);`;
        document.body.appendChild(element);
      }

      if (!cancelled) {
        ensureProjectionValueHover();
      }
    }

    // 問い合わせフォームの送信だけは待たせない。遅らせると、
    // ハイドレーション直後に送信した人の問い合わせが素のPOSTになってしまう。
    ensureContactFormSubmit();

    /**
     * Wix 由来のインラインスクリプトは、最初の描画が済んでから走らせる。
     *
     * 2026-12-02 の実測（Pixel 7 / 4G相当 / CPU 4倍スロットル）:
     *   ヒーロー画像の取得完了      733ms
     *   ヒーロー要素が可視・配置済み 1,200ms（opacity 1 / 372x209 / 画面内）
     *   実際に LCP が記録される     5,476ms
     * 画像もCSSもレイアウトも1.2秒で揃っているのに、4秒以上描画されない。
     * メインスレッドがJavaScriptで埋まっているのが原因だった。
     *
     * 内訳（2026-11-29・Long Animation Frame API）:
     *   alignServiceCards 系4関数  1,015ms（うち強制同期レイアウト 912ms）
     *   tick（rAFループ）            537ms（うち強制同期レイアウト 461ms）
     * カードの高さをJSで測って揃える処理が、毎回レイアウトを同期的に確定させている。
     *
     * 処理自体は消さず、順番だけ後ろにずらす。
     * 2フレーム待って最初の描画を通し、そのあとアイドル時間に実行する。
     * 見た目は変わらないが、カードの高さが揃うのが数百ms遅れる。
     * （HomeIntro の動画読み込みが既に同じやり方をしている）
     */
    let idleHandle = 0;
    let fallbackTimer = 0;
    const startScripts = () => {
      if (cancelled) return;
      void runScripts();
    };
    const scheduleScripts = () => {
      if (cancelled) return;
      const idle = window.requestIdleCallback;
      if (idle) idleHandle = idle(startScripts, { timeout: 1500 });
      else fallbackTimer = window.setTimeout(startScripts, 200);
    };
    // 1フレームでは描画が済まないことがあるので2フレーム待つ
    const raf1 = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(scheduleScripts);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      if (idleHandle && window.cancelIdleCallback) window.cancelIdleCallback(idleHandle);
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      timeouts.forEach((timeout) => window.clearTimeout(timeout));
      cleanups.forEach((cleanup) => cleanup());
      injectedScripts.forEach((script) => script.remove());
    };
  }, [page]);

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: page.style }} suppressHydrationWarning />
      <style dangerouslySetInnerHTML={{ __html: pageLayoutOverrides }} suppressHydrationWarning />
      <div ref={rootRef} id={pageId} dangerouslySetInnerHTML={{ __html: body }} suppressHydrationWarning />
    </>
  );
}
