import { useTranslation } from "../../../../i18n/LanguageContext";

/** A simulator's own strings, which load with it and not with the site. */
export function useLocaleText<T>(text: { en: T; es: T }) {
  const { locale } = useTranslation();
  return { t: text[locale], locale };
}
