import type { SupportedLocale } from "@openround/contracts";

type CopyRow = readonly [
  label: string,
  noTemplate: string,
  guide: string,
  unavailable: string,
  noMatchingQuestions: string,
];

const translations = {
  "en-CA": [
    "Private Survey template",
    "No template",
    "Reuse page grouping and required responses for up to three question positions. Choose No template to adjust these settings yourself.",
    "This Survey template is unavailable. Choose another template or continue without one.",
    "Include a question that matches a template position, or choose No template.",
  ],
  "fr-FR": [
    "Modèle d’enquête privé",
    "Aucun modèle",
    "Réutilisez la répartition par page et les réponses obligatoires pour les trois premières questions. Choisissez Aucun modèle pour régler ces paramètres vous-même.",
    "Ce modèle d’enquête est indisponible. Choisissez un autre modèle ou continuez sans modèle.",
    "Incluez une question qui correspond à une position du modèle ou choisissez Aucun modèle.",
  ],
  "de-DE": [
    "Private Umfragevorlage",
    "Keine Vorlage",
    "Übernehmen Sie die Seitenaufteilung und Antwortpflicht für bis zu drei Fragepositionen. Wählen Sie Keine Vorlage, um diese Einstellungen selbst festzulegen.",
    "Diese Umfragevorlage ist nicht verfügbar. Wählen Sie eine andere Vorlage oder fahren Sie ohne Vorlage fort.",
    "Nehmen Sie eine Frage an einer passenden Vorlagenposition auf oder wählen Sie Keine Vorlage.",
  ],
  "es-ES": [
    "Plantilla de encuesta privada",
    "Sin plantilla",
    "Reutiliza la agrupación por páginas y la obligatoriedad de hasta tres posiciones de pregunta. Elige Sin plantilla para configurar estos ajustes manualmente.",
    "Esta plantilla de encuesta no está disponible. Elige otra plantilla o continúa sin ella.",
    "Incluye una pregunta cuya posición coincida con la plantilla o elige Sin plantilla.",
  ],
  "it-IT": [
    "Modello di sondaggio privato",
    "Nessun modello",
    "Riutilizza la suddivisione in pagine e l’obbligo di risposta per un massimo di tre posizioni. Scegli Nessun modello per configurare queste impostazioni manualmente.",
    "Questo modello di sondaggio non è disponibile. Scegli un altro modello o continua senza.",
    "Includi una domanda in una posizione prevista dal modello o scegli Nessun modello.",
  ],
  "pt-PT": [
    "Modelo de inquérito privado",
    "Sem modelo",
    "Reutilize o agrupamento por páginas e a obrigatoriedade de resposta em até três posições. Selecione Sem modelo para ajustar estas definições manualmente.",
    "Este modelo de inquérito está indisponível. Escolha outro modelo ou continue sem um.",
    "Inclua uma pergunta numa posição prevista pelo modelo ou selecione Sem modelo.",
  ],
  "ja-JP": [
    "非公開のアンケートテンプレート",
    "テンプレートなし",
    "最大3問分のページ構成と回答の必須設定を再利用します。自分で設定するには「テンプレートなし」を選択してください。",
    "このアンケートテンプレートは利用できません。別のテンプレートを選ぶか、テンプレートなしで続けてください。",
    "テンプレートの位置に対応する質問を含めるか、「テンプレートなし」を選択してください。",
  ],
  "ko-KR": [
    "비공개 설문 템플릿",
    "템플릿 없음",
    "최대 세 문항의 페이지 구성과 필수 응답 설정을 재사용합니다. 직접 설정하려면 ‘템플릿 없음’을 선택하세요.",
    "이 설문 템플릿을 사용할 수 없습니다. 다른 템플릿을 선택하거나 템플릿 없이 계속하세요.",
    "템플릿의 위치에 해당하는 문항을 포함하거나 ‘템플릿 없음’을 선택하세요.",
  ],
  "zh-CN": [
    "私有调查模板",
    "不使用模板",
    "沿用最多三个题目位置的分页和必答设置。选择“不使用模板”可自行调整这些设置。",
    "此调查模板不可用。请选择其他模板，或不使用模板继续。",
    "请纳入一道位置与模板匹配的题目，或选择“不使用模板”。",
  ],
  "zh-TW": [
    "私人問卷範本",
    "不使用範本",
    "沿用最多三個題目位置的分頁和必答設定。選擇「不使用範本」即可自行調整這些設定。",
    "此問卷範本無法使用。請選擇其他範本，或不使用範本繼續。",
    "請納入一道位置與範本相符的題目，或選擇「不使用範本」。",
  ],
} satisfies Record<SupportedLocale, CopyRow>;

export function reviewedSurveyTemplateCopy(locale: SupportedLocale) {
  const [label, noTemplate, guide, unavailable, noMatchingQuestions] = translations[locale];
  return { label, noTemplate, guide, unavailable, noMatchingQuestions };
}
