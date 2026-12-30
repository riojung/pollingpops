import type { SupportedLocale } from "@openround/contracts";

const english = {
  title: "Published slide",
  back: "Back to Library",
  unavailable: "This published slide is unavailable.",
  error: "The published slide could not be loaded.",
};

const copyByLocale: Record<SupportedLocale, typeof english> = {
  "en-CA": english,
  "fr-FR": {
    title: "Diapositive publiée",
    back: "Retour à la bibliothèque",
    unavailable: "Cette diapositive publiée n’est pas disponible.",
    error: "Impossible de charger la diapositive publiée.",
  },
  "de-DE": {
    title: "Veröffentlichte Folie",
    back: "Zurück zur Bibliothek",
    unavailable: "Diese veröffentlichte Folie ist nicht verfügbar.",
    error: "Die veröffentlichte Folie konnte nicht geladen werden.",
  },
  "es-ES": {
    title: "Diapositiva publicada",
    back: "Volver a la biblioteca",
    unavailable: "Esta diapositiva publicada no está disponible.",
    error: "No se ha podido cargar la diapositiva publicada.",
  },
  "it-IT": {
    title: "Diapositiva pubblicata",
    back: "Torna alla libreria",
    unavailable: "Questa diapositiva pubblicata non è disponibile.",
    error: "Impossibile caricare la diapositiva pubblicata.",
  },
  "pt-PT": {
    title: "Diapositivo publicado",
    back: "Voltar à biblioteca",
    unavailable: "Este diapositivo publicado não está disponível.",
    error: "Não foi possível carregar o diapositivo publicado.",
  },
  "ja-JP": {
    title: "公開済みスライド",
    back: "ライブラリに戻る",
    unavailable: "この公開済みスライドは利用できません。",
    error: "公開済みスライドを読み込めませんでした。",
  },
  "ko-KR": {
    title: "게시된 슬라이드",
    back: "라이브러리로 돌아가기",
    unavailable: "이 게시된 슬라이드를 볼 수 없습니다.",
    error: "게시된 슬라이드를 불러올 수 없습니다.",
  },
  "zh-CN": {
    title: "已发布的幻灯片",
    back: "返回资料库",
    unavailable: "此已发布的幻灯片无法查看。",
    error: "无法加载已发布的幻灯片。",
  },
  "zh-TW": {
    title: "已發佈的投影片",
    back: "返回資料庫",
    unavailable: "無法查看這張已發佈的投影片。",
    error: "無法載入已發佈的投影片。",
  },
};

export function publishedSlideCopy(locale: SupportedLocale) {
  return copyByLocale[locale] ?? english;
}
