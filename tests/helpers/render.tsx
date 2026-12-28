import { render, type RenderOptions } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReactElement, ReactNode } from "react";
import { LanguageProvider } from "@/i18n/LanguageContext";
import type { Locale } from "@/i18n/locales";

interface Options extends Omit<RenderOptions, "wrapper"> {
  /** Initial URL. Defaults to the English root. */
  route?: string;
  locale?: Locale;
}

/**
 * Renders a component inside the two providers the app needs: a router, and the
 * language context that every text-bearing component reads from.
 */
export function renderWithProviders(
  ui: ReactElement,
  { route = "/en", locale = "en", ...options }: Options = {}
) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[route]}>
        <LanguageProvider locale={locale}>{children}</LanguageProvider>
      </MemoryRouter>
    );
  }

  return render(ui, { wrapper: Wrapper, ...options });
}
