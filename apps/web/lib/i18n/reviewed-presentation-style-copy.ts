import type { SupportedLocale } from "@openround/contracts";

const values = {
  "en-CA": [
    "Private template style",
    "Default style",
    "Choose a saved template to preview its look on your new slides.",
    "This template style is unavailable. Choose another template or the default style.",
  ],
  "fr-FR": [
    "Style d’un modèle privé",
    "Style par défaut",
    "Choisissez un modèle enregistré pour voir son style sur vos nouvelles diapositives.",
    "Le style de ce modèle est indisponible. Choisissez un autre modèle ou le style par défaut.",
  ],
  "de-DE": [
    "Stil einer privaten Vorlage",
    "Standardstil",
    "Wähle eine gespeicherte Vorlage, um ihren Stil auf deinen neuen Folien zu sehen.",
    "Der Stil dieser Vorlage ist nicht verfügbar. Wähle eine andere Vorlage oder den Standardstil.",
  ],
  "es-ES": [
    "Estilo de plantilla privada",
    "Estilo predeterminado",
    "Elige una plantilla guardada para ver su estilo en tus nuevas diapositivas.",
    "El estilo de esta plantilla no está disponible. Elige otra plantilla o el estilo predeterminado.",
  ],
  "it-IT": [
    "Stile di un modello privato",
    "Stile predefinito",
    "Scegli un modello salvato per vedere il suo stile sulle nuove diapositive.",
    "Lo stile di questo modello non è disponibile. Scegli un altro modello o lo stile predefinito.",
  ],
  "pt-PT": [
    "Estilo de um modelo privado",
    "Estilo predefinido",
    "Escolhe um modelo guardado para ver o seu estilo nos novos diapositivos.",
    "O estilo deste modelo está indisponível. Escolhe outro modelo ou o estilo predefinido.",
  ],
  "ja-JP": [
    "プライベートテンプレートのスタイル",
    "既定のスタイル",
    "保存済みのテンプレートを選んで、新しいスライドの見た目を確認できます。",
    "このテンプレートのスタイルは利用できません。別のテンプレートか既定のスタイルを選んでください。",
  ],
  "ko-KR": [
    "비공개 템플릿 스타일",
    "기본 스타일",
    "저장한 템플릿을 선택해 새 슬라이드에 적용된 스타일을 미리 보세요.",
    "이 템플릿 스타일을 사용할 수 없습니다. 다른 템플릿이나 기본 스타일을 선택하세요.",
  ],
  "zh-CN": [
    "私有模板样式",
    "默认样式",
    "选择已保存的模板，预览它在新幻灯片上的效果。",
    "此模板样式不可用。请选择其他模板或默认样式。",
  ],
  "zh-TW": [
    "私人範本樣式",
    "預設樣式",
    "選取已儲存的範本，預覽它套用到新投影片後的效果。",
    "這個範本樣式無法使用。請選取其他範本或預設樣式。",
  ],
} as const satisfies Record<SupportedLocale, readonly [string, string, string, string]>;

export function reviewedPresentationStyleCopy(locale: SupportedLocale) {
  const [label, defaultStyle, guide, unavailable] = values[locale];
  return { label, defaultStyle, guide, unavailable };
}
