import type { PresentationTextLanguage } from "@openround/contracts";

const latinLetter = /(?=\p{Letter})\p{Script=Latin}/u;
const hanLetter = /(?=\p{Letter})\p{Script=Han}/u;
const languageScripts = {
  en: latinLetter,
  fr: latinLetter,
  es: latinLetter,
  de: latinLetter,
  it: latinLetter,
  pt: latinLetter,
  nl: latinLetter,
  pl: latinLetter,
  ja: /(?=\p{Letter})[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko: /(?=\p{Letter})\p{Script=Hangul}/u,
  "zh-Hans": hanLetter,
  "zh-Hant": hanLetter,
} satisfies Record<PresentationTextLanguage, RegExp>;

/** Require a letter in the expected script while permitting names and quotes in other scripts. */
export function hasPresentationLanguageScript(text: string, language: PresentationTextLanguage) {
  return languageScripts[language].test(text);
}
