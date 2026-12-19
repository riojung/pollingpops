import type { SupportedLocale } from "@openround/contracts";

const keys = [
  "description",
  "recommended",
  "unavailable",
  "previewOnly",
  "followUpSurvey",
  "followUpGuide",
  "feedback",
] as const;
type CopyRow<T extends readonly unknown[]> = { [Index in keyof T]: string };
const values: Record<SupportedLocale, CopyRow<typeof keys>> = {
  "en-CA": [
    "Describe what you want to create, then review the suggested format and content before saving a private draft.",
    "Recommended format",
    "This format is currently unavailable in this workspace.",
    "Browser preview. AI generation was not used. The preview uses editable starter content.",
    "Review follow-up Survey",
    "The feedback Survey is a separate private draft with its own question review.",
    "Feedback",
  ],
  "fr-FR": [
    "Décrivez ce que vous souhaitez créer, puis vérifiez le format et le contenu proposés avant d’enregistrer un brouillon privé.",
    "Format recommandé",
    "Ce format est actuellement indisponible dans cet espace.",
    "Aperçu dans le navigateur. Le contenu de départ est modifiable et a été créé sans IA.",
    "Vérifier le sondage de suivi",
    "Vérifiez les questions du sondage de suivi dans un brouillon privé distinct.",
    "Commentaires",
  ],
  "de-DE": [
    "Beschreiben Sie Ihr Vorhaben und prüfen Sie Format und Inhalt, bevor Sie einen privaten Entwurf speichern.",
    "Empfohlenes Format",
    "Dieses Format ist in diesem Arbeitsbereich derzeit nicht verfügbar.",
    "Browservorschau. Die bearbeitbaren Startinhalte wurden ohne KI erstellt.",
    "Feedbackumfrage prüfen",
    "Prüfen Sie die Fragen der Feedbackumfrage in einem separaten privaten Entwurf.",
    "Feedback",
  ],
  "es-ES": [
    "Describe qué quieres crear y revisa el formato y el contenido sugeridos antes de guardar un borrador privado.",
    "Formato recomendado",
    "Este formato no está disponible en este espacio de trabajo.",
    "Vista previa del navegador. El contenido inicial es editable y se ha creado sin IA.",
    "Revisar la encuesta de seguimiento",
    "Revisa las preguntas de la encuesta de seguimiento en un borrador privado independiente.",
    "Comentarios",
  ],
  "it-IT": [
    "Descrivi cosa vuoi creare e verifica il formato e il contenuto suggeriti prima di salvare una bozza privata.",
    "Formato consigliato",
    "Questo formato non è disponibile in questo spazio di lavoro.",
    "Anteprima nel browser. Il contenuto iniziale è modificabile ed è stato creato senza IA.",
    "Rivedi il questionario di follow-up",
    "Rivedi le domande del questionario di feedback in una bozza privata separata.",
    "Feedback",
  ],
  "pt-PT": [
    "Descreva o que pretende criar e reveja o formato e o conteúdo sugeridos antes de guardar um rascunho privado.",
    "Formato recomendado",
    "Este formato não está disponível neste espaço de trabalho.",
    "Pré-visualização no navegador. O conteúdo inicial é editável e foi criado sem IA.",
    "Rever o inquérito de seguimento",
    "Reveja as perguntas do inquérito de feedback num rascunho privado separado.",
    "Feedback",
  ],
  "ja-JP": [
    "作成したい内容を説明し、提案された形式と内容を確認してから、非公開の下書きとして保存します。",
    "おすすめの形式",
    "このワークスペースでは現在この形式を利用できません。",
    "ブラウザーでのプレビューです。AI を使わずに用意した編集可能なひな型を表示しています。",
    "フォローアップアンケートを確認",
    "フィードバック用アンケートは別の非公開下書きで質問を確認します。",
    "フィードバック",
  ],
  "ko-KR": [
    "만들려는 내용을 설명하고 추천 형식과 내용을 검토한 후 비공개 초안으로 저장하세요.",
    "추천 형식",
    "이 워크스페이스에서는 현재 이 형식을 사용할 수 없습니다.",
    "브라우저 미리보기입니다. AI 없이 만든 기본 콘텐츠를 편집할 수 있습니다.",
    "후속 설문 검토",
    "피드백 설문 질문은 별도의 비공개 초안에서 검토합니다.",
    "피드백",
  ],
  "zh-CN": [
    "描述你想创建的内容，审核推荐的格式和内容后再保存为私有草稿。",
    "推荐格式",
    "此工作区目前不支持此格式。",
    "浏览器预览。初始内容可以编辑，由浏览器生成，未使用 AI。",
    "审核后续调查",
    "在单独的私有草稿中审核反馈调查的问题。",
    "反馈",
  ],
  "zh-TW": [
    "描述你想建立的內容，審閱建議的格式和內容後再儲存為私人草稿。",
    "建議格式",
    "此工作區目前不支援此格式。",
    "瀏覽器預覽。初始內容可編輯，由瀏覽器產生，未使用 AI。",
    "審閱後續問卷",
    "在個別的私人草稿中審閱意見調查的問題。",
    "意見回饋",
  ],
};

export function aiCreationDirectionCopy(locale: SupportedLocale) {
  return Object.fromEntries(keys.map((key, index) => [key, values[locale][index]])) as Record<
    (typeof keys)[number],
    string
  >;
}
