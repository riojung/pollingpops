import type { SupportedLocale } from "@openround/contracts";

type CopyRow = readonly [label: string, noTemplate: string, guide: string, unavailable: string];

const translations = {
  "en-CA": [
    "Private Idea Board template",
    "No template",
    "Reuse participant identity, moderation and voting settings. The new Board uses your approved suggestions.",
    "This Idea Board template is unavailable. Choose another template or continue without one.",
  ],
  "fr-FR": [
    "Modèle privé de tableau d’idées",
    "Aucun modèle",
    "Réutilisez les paramètres d’identité, de modération et de vote. Le nouveau tableau utilise les suggestions que vous avez approuvées.",
    "Ce modèle de tableau d’idées est indisponible. Choisissez un autre modèle ou continuez sans modèle.",
  ],
  "de-DE": [
    "Private Ideenboard-Vorlage",
    "Keine Vorlage",
    "Übernehmen Sie die Einstellungen für Identität, Moderation und Abstimmung. Das neue Board verwendet Ihre genehmigten Vorschläge.",
    "Diese Ideenboard-Vorlage ist nicht verfügbar. Wählen Sie eine andere Vorlage oder fahren Sie ohne Vorlage fort.",
  ],
  "es-ES": [
    "Plantilla privada de tablón de ideas",
    "Sin plantilla",
    "Reutiliza los ajustes de identidad, moderación y votación. El nuevo tablón utiliza las sugerencias que has aprobado.",
    "Esta plantilla de tablón de ideas no está disponible. Elige otra plantilla o continúa sin ella.",
  ],
  "it-IT": [
    "Modello privato di bacheca delle idee",
    "Nessun modello",
    "Riutilizza le impostazioni di identità, moderazione e voto. La nuova bacheca usa i suggerimenti che hai approvato.",
    "Questo modello di bacheca delle idee non è disponibile. Scegli un altro modello o continua senza.",
  ],
  "pt-PT": [
    "Modelo privado de quadro de ideias",
    "Sem modelo",
    "Reutilize as definições de identidade, moderação e votação. O novo quadro usa as sugestões que aprovou.",
    "Este modelo de quadro de ideias está indisponível. Escolha outro modelo ou continue sem um.",
  ],
  "ja-JP": [
    "非公開のアイデアボードテンプレート",
    "テンプレートなし",
    "参加者の表示名、モデレーション、投票の設定を再利用します。新しいボードには承認した提案が反映されます。",
    "このアイデアボードテンプレートは利用できません。別のテンプレートを選ぶか、テンプレートなしで続けてください。",
  ],
  "ko-KR": [
    "비공개 아이디어 보드 템플릿",
    "템플릿 없음",
    "참가자 이름 표시, 검토 및 투표 설정을 재사용합니다. 새 보드에는 승인한 제안이 반영됩니다.",
    "이 아이디어 보드 템플릿을 사용할 수 없습니다. 다른 템플릿을 선택하거나 템플릿 없이 계속하세요.",
  ],
  "zh-CN": [
    "私有创意板模板",
    "不使用模板",
    "沿用参与者身份、审核和投票设置。新的创意板使用您已批准的建议。",
    "此创意板模板不可用。请选择其他模板，或不使用模板继续。",
  ],
  "zh-TW": [
    "私人點子板範本",
    "不使用範本",
    "沿用參與者身分、審核和投票設定。新的點子板使用您已核准的建議。",
    "此點子板範本無法使用。請選擇其他範本，或不使用範本繼續。",
  ],
} satisfies Record<SupportedLocale, CopyRow>;

export function reviewedIdeaBoardTemplateCopy(locale: SupportedLocale) {
  const [label, noTemplate, guide, unavailable] = translations[locale];
  return { label, noTemplate, guide, unavailable };
}
