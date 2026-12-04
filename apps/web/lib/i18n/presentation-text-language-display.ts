import {
  presentationTextLanguageLabel,
  type PresentationTextLanguage,
  type SupportedLocale,
} from "@openround/contracts";

export function presentationTextLanguageDisplay(
  language: PresentationTextLanguage,
  locale: SupportedLocale = "en-CA",
) {
  const fallback = { text: presentationTextLanguageLabel(language), lang: "en-CA" };
  if (locale === "en-CA") return fallback;
  try {
    const text = new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(
      language,
    );
    return text ? { text, lang: locale } : fallback;
  } catch {
    return fallback;
  }
}
