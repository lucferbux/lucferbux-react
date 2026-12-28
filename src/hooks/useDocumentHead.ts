import { useLayoutEffect } from "react";
import type { Locale } from "../i18n/locales";

/**
 * Sets the two parts of the document React does not manage itself: `<html
 * lang>`, and the title. React 19 can render a `<title>`, but it would add a
 * second one after the static title in `index.html`, and browsers show the
 * first.
 *
 * Only `SEO` (public pages) and the admin boundary call this. Do not call it
 * from a provider as well: child effects run first, so the provider would
 * silently revert a page's own `lang`.
 */
export function useDocumentHead(lang: Locale, title?: string): void {
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useLayoutEffect(() => {
    if (title !== undefined) document.title = title;
  }, [title]);
}
