import type { SupportedLocale } from "@openround/contracts";

const keys = [
  "consent",
  "approve",
  "generating",
  "failed",
  "retry",
  "browserPreview",
  "summary",
  "summaryDescription",
] as const;

type CopyRow<T extends readonly unknown[]> = { [Index in keyof T]: string };
const values: Record<SupportedLocale, CopyRow<typeof keys>> = {
  "en-CA": [
    "After you approve, Polling Pops sends the prompt, language, and any selected excerpts shown here to its local Ollama model.",
    "Approve and generate",
    "Generating the Round brief…",
    "Couldn’t generate the Round brief. Try again.",
    "Retry generation",
    "Preview in this browser",
    "Source summary",
    "Check this AI-generated summary against the quoted excerpts.",
  ],
  "fr-FR": [
    "Après votre approbation, Polling Pops envoie la description, la langue et les éventuels extraits sélectionnés affichés ici à son modèle Ollama local.",
    "Approuver et générer",
    "Génération du plan du Round…",
    "Impossible de générer le plan du Round. Réessayez.",
    "Réessayer la génération",
    "Prévisualiser dans ce navigateur",
    "Résumé des sources",
    "Vérifiez ce résumé généré par l’IA en le comparant aux extraits cités.",
  ],
  "de-DE": [
    "Nach deiner Bestätigung sendet Polling Pops die hier gezeigte Beschreibung, Sprache und gegebenenfalls ausgewählte Auszüge an sein lokales Ollama-Modell.",
    "Bestätigen und erstellen",
    "Round-Plan wird erstellt…",
    "Der Round-Plan konnte nicht erstellt werden. Versuche es erneut.",
    "Erstellung erneut versuchen",
    "Vorschau in diesem Browser öffnen",
    "Zusammenfassung der Quellen",
    "Prüfe diese KI-generierte Zusammenfassung anhand der zitierten Auszüge.",
  ],
  "es-ES": [
    "Cuando apruebes el envío, Polling Pops enviará a su modelo local de Ollama la descripción, el idioma y los fragmentos seleccionados que se muestran aquí.",
    "Aprobar y generar",
    "Generando el plan del Round…",
    "No se ha podido generar el plan del Round. Inténtalo de nuevo.",
    "Reintentar la generación",
    "Ver vista previa en este navegador",
    "Resumen de las fuentes",
    "Comprueba este resumen generado por IA con los fragmentos citados.",
  ],
  "it-IT": [
    "Dopo la tua approvazione, Polling Pops invierà al suo modello Ollama locale la descrizione, la lingua e gli eventuali estratti selezionati mostrati qui.",
    "Approva e genera",
    "Generazione del piano del Round…",
    "Impossibile generare il piano del Round. Riprova.",
    "Riprova a generare",
    "Visualizza l’anteprima in questo browser",
    "Riepilogo delle fonti",
    "Confronta questo riepilogo generato dall’IA con gli estratti citati.",
  ],
  "pt-PT": [
    "Após a sua aprovação, o Polling Pops envia a descrição, o idioma e os excertos selecionados apresentados aqui para o seu modelo Ollama local.",
    "Aprovar e gerar",
    "A gerar o plano do Round…",
    "Não foi possível gerar o plano do Round. Tente novamente.",
    "Tentar gerar novamente",
    "Pré-visualizar neste navegador",
    "Resumo das fontes",
    "Compare este resumo gerado por IA com os excertos citados.",
  ],
  "ja-JP": [
    "承認すると、ここに表示されている説明、言語、選択した抜粋が Polling Pops のローカル Ollama モデルに送信されます。",
    "承認して生成",
    "ラウンドの概要を生成中…",
    "ラウンドの概要を生成できませんでした。もう一度お試しください。",
    "生成を再試行",
    "このブラウザーでプレビュー",
    "出典の要約",
    "引用された抜粋と照らし合わせて、AI が生成した要約を確認してください。",
  ],
  "ko-KR": [
    "승인하면 Polling Pops가 여기에 표시된 설명, 언어, 선택한 발췌문을 로컬 Ollama 모델로 전송합니다.",
    "승인하고 생성",
    "라운드 계획 생성 중…",
    "라운드 계획을 생성하지 못했습니다. 다시 시도하세요.",
    "생성 다시 시도",
    "이 브라우저에서 미리보기",
    "출처 요약",
    "인용된 발췌문과 비교해 AI가 생성한 요약을 확인하세요.",
  ],
  "zh-CN": [
    "批准后，Polling Pops 会将此处显示的描述、语言和选中的摘录发送给本地 Ollama 模型。",
    "批准并生成",
    "正在生成轮次计划…",
    "无法生成轮次计划。请重试。",
    "重试生成",
    "在此浏览器中预览",
    "来源摘要",
    "请对照引用的摘录核对这份由 AI 生成的摘要。",
  ],
  "zh-TW": [
    "核准後，Polling Pops 會將此處顯示的描述、語言和選取的摘錄傳送給本機 Ollama 模型。",
    "核准並產生",
    "正在產生回合計畫…",
    "無法產生回合計畫。請再試一次。",
    "重試產生",
    "在此瀏覽器中預覽",
    "來源摘要",
    "請對照引用的摘錄核對這份由 AI 產生的摘要。",
  ],
};

export function roundBriefGenerationCopy(locale: SupportedLocale) {
  return Object.fromEntries(keys.map((key, index) => [key, values[locale][index]])) as Record<
    (typeof keys)[number],
    string
  >;
}
