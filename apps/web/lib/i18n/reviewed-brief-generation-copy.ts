import type { SupportedLocale } from "@openround/contracts";

const translations = {
  "en-CA": [
    "After you approve, Polling Pops sends only the brief shown here to its local Ollama model. Generation uses one AI job.",
    "This draft uses your brief and has no source citations. Check the content before you save it.",
  ],
  "fr-FR": [
    "Après votre approbation, Polling Pops envoie seulement le plan affiché ici à son modèle Ollama local. La génération utilise une tâche IA.",
    "Ce brouillon s’appuie sur votre plan et ne contient aucune citation de source. Vérifiez le contenu avant de l’enregistrer.",
  ],
  "de-DE": [
    "Nach deiner Bestätigung sendet Polling Pops nur den hier angezeigten Plan an sein lokales Ollama-Modell. Die Erstellung nutzt einen KI-Auftrag.",
    "Dieser Entwurf basiert auf deinem Plan und enthält keine Quellenzitate. Prüfe den Inhalt vor dem Speichern.",
  ],
  "es-ES": [
    "Cuando confirmes, Polling Pops enviará solo el plan que ves aquí a su modelo local de Ollama. La generación utiliza una tarea de IA.",
    "Este borrador se basa en tu plan y no contiene citas de fuentes. Revisa el contenido antes de guardarlo.",
  ],
  "it-IT": [
    "Dopo la tua conferma, Polling Pops invia al suo modello Ollama locale solo il piano mostrato qui. La generazione utilizza un’attività IA.",
    "Questa bozza si basa sul tuo piano e non contiene citazioni delle fonti. Controlla il contenuto prima di salvarlo.",
  ],
  "pt-PT": [
    "Após a confirmação, o Polling Pops envia apenas o plano aqui apresentado para o seu modelo local Ollama. A geração utiliza uma tarefa de IA.",
    "Este rascunho baseia-se no seu plano e não contém citações de fontes. Verifique o conteúdo antes de o guardar.",
  ],
  "ja-JP": [
    "承認すると、Polling Pops はここに表示された概要だけをローカルの Ollama モデルに送信します。生成には AI ジョブを 1 件使用します。",
    "この下書きは概要に基づいており、出典の引用はありません。保存する前に内容を確認してください。",
  ],
  "ko-KR": [
    "승인하면 Polling Pops는 여기에 표시된 개요만 로컬 Ollama 모델로 전송합니다. 생성에는 AI 작업 1건이 사용됩니다.",
    "이 초안은 개요를 바탕으로 작성되었으며 출처 인용이 없습니다. 저장하기 전에 내용을 확인하세요.",
  ],
  "zh-CN": [
    "批准后，Polling Pops 只会将此处显示的提纲发送给本地 Ollama 模型。生成将使用一次 AI 任务。",
    "此草稿基于你的提纲，不含来源引用。请在保存前检查内容。",
  ],
  "zh-TW": [
    "核准後，Polling Pops 只會將此處顯示的大綱傳送給本機 Ollama 模型。產生草稿會使用一項 AI 工作。",
    "這份草稿以你的大綱為基礎，不含來源引文。請先檢查內容再儲存。",
  ],
} satisfies Record<SupportedLocale, readonly [string, string]>;

export function reviewedBriefGenerationCopy(locale: SupportedLocale) {
  const [consent, review] = translations[locale];
  return { consent, review };
}
