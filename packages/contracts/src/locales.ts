import { z } from "zod";

export const supportedLocales = [
  "en-CA",
  "fr-FR",
  "de-DE",
  "es-ES",
  "it-IT",
  "pt-PT",
  "ja-JP",
  "ko-KR",
  "zh-CN",
  "zh-TW",
] as const;

export const LOCALE_COOKIE_NAME = "openround-locale" as const;
export const LOCALE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
export const SupportedLocaleSchema = z.enum(supportedLocales);
export type SupportedLocale = z.infer<typeof SupportedLocaleSchema>;
