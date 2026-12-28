import { useLocation } from "react-router";
import { useTranslation } from "../../i18n/LanguageContext";
import { LOCALES, type Locale } from "../../i18n/locales";
import { stripLocale } from "../../i18n/stripLocale";
import { useDocumentHead } from "../../hooks/useDocumentHead";

interface SEOProps {
  title: string;
  description?: string;
  /** Overrides the active locale. Only needed for content in a fixed language. */
  lang?: Locale;
  themeColor?: string;
  themeColorDark?: string;
  image?: string;
  url?: string;
}

const SITE_METADATA = {
  title: "Lucferbux",
  description: "Lucferbux Personal Webpage",
  author: "@lucferbux",
  url: "https://lucferbux.dev",
  twitterUsername: "@lucferbux",
  // Share cards need a raster image: most platforms will not render SVG.
  image: "/icons/icon-512x512.png",
};

/** Social crawlers reject relative URLs, so everything is resolved to absolute. */
function absolute(pathOrUrl: string): string {
  return /^https?:\/\//.test(pathOrUrl)
    ? pathOrUrl
    : `${SITE_METADATA.url}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

/**
 * Head tags for a public page. React 19 moves `<meta>` and `<link>` elements
 * into `<head>` wherever they are rendered, and removes them on unmount.
 *
 * It does not de-duplicate them, so render exactly one `SEO` per page.
 */
export default function SEO({
  title,
  description,
  lang,
  themeColor = "#c98c31",
  themeColorDark = "#a08153",
  image,
  url,
}: SEOProps) {
  const { pathname } = useLocation();
  const { locale } = useTranslation();
  const activeLocale = lang ?? locale;

  const metaDescription = description || SITE_METADATA.description;
  const metaImage = absolute(image || SITE_METADATA.image);
  // Default to the page actually being viewed; og:url previously always
  // pointed at the site root, so every shared link looked like the home page.
  const metaUrl = absolute(url || pathname);

  // Path without its locale segment, so the alternates can be rebuilt.
  const pathWithoutLocale = stripLocale(pathname) || "/";

  useDocumentHead(activeLocale, `${title} | ${SITE_METADATA.title}`);

  return (
    <>
      <link rel="canonical" href={metaUrl} />
      {LOCALES.map((alternate) => (
        <link
          key={alternate}
          rel="alternate"
          hrefLang={alternate}
          href={absolute(
            `/${alternate}${pathWithoutLocale === "/" ? "" : pathWithoutLocale}`
          )}
        />
      ))}
      <link
        rel="alternate"
        hrefLang="x-default"
        href={absolute(
          `/en${pathWithoutLocale === "/" ? "" : pathWithoutLocale}`
        )}
      />

      <meta
        property="og:locale"
        content={activeLocale === "es" ? "es_ES" : "en_US"}
      />
      <meta name="description" content={metaDescription} />

      <meta property="og:title" content={title} />
      <meta property="og:description" content={metaDescription} />
      <meta property="og:type" content="website" />
      <meta property="og:image" content={metaImage} />
      <meta property="og:url" content={metaUrl} />

      <meta name="twitter:card" content="summary" />
      <meta name="twitter:creator" content={SITE_METADATA.twitterUsername} />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={metaDescription} />
      <meta name="twitter:image" content={metaImage} />

      <meta
        name="apple-mobile-web-app-status-bar-style"
        content="black-translucent"
      />

      <meta
        name="theme-color"
        content={themeColor}
        media="(prefers-color-scheme: light)"
      />
      <meta
        name="theme-color"
        content={themeColorDark}
        media="(prefers-color-scheme: dark)"
      />
    </>
  );
}
