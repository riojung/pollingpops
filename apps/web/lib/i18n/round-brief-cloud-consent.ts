import type { RoundBriefCloudProvider, SupportedLocale } from "@openround/contracts";

const providers: Record<RoundBriefCloudProvider["provider"], string> = {
  openai: "OpenAI",
  claude: "Anthropic Claude",
  gemini: "Google Gemini",
};

const consent: Record<SupportedLocale, string> = {
  "en-CA":
    "After you approve, Polling Pops sends the reviewed inputs shown here to {provider} using {model}.",
  "fr-FR":
    "Après votre approbation, Polling Pops envoie les éléments affichés ici à {provider} avec le modèle {model}.",
  "de-DE":
    "Nach deiner Bestätigung sendet Polling Pops die hier angezeigten Eingaben an {provider} und verwendet das Modell {model}.",
  "es-ES":
    "Tras tu aprobación, Polling Pops enviará los datos revisados que se muestran aquí a {provider} con el modelo {model}.",
  "it-IT":
    "Dopo la tua approvazione, Polling Pops invierà a {provider} i contenuti mostrati qui usando il modello {model}.",
  "pt-PT":
    "Após a sua aprovação, o Polling Pops envia os dados apresentados aqui para {provider} com o modelo {model}.",
  "ja-JP":
    "承認すると、Polling Pops はここに表示された入力内容を {provider} に送信し、モデル {model} を使用します。",
  "ko-KR":
    "승인하면 Polling Pops가 여기에 표시된 입력을 {provider}에 보내고 {model} 모델을 사용합니다.",
  "zh-CN": "批准后，Polling Pops 会将此处显示的已审核输入发送给 {provider}，使用 {model} 模型。",
  "zh-TW": "核准後，Polling Pops 會將此處顯示的已審閱輸入傳送給 {provider}，使用 {model} 模型。",
};

export function roundBriefCloudConsent(locale: SupportedLocale, route: RoundBriefCloudProvider) {
  return consent[locale]
    .replace("{provider}", providers[route.provider])
    .replace("{model}", route.model);
}

export const roundBriefProviderChanged: Record<SupportedLocale, string> = {
  "en-CA": "The AI provider changed. Review the current provider before approving again.",
  "fr-FR":
    "Le fournisseur d’IA a changé. Vérifiez le fournisseur actuel avant d’approuver de nouveau.",
  "de-DE":
    "Der KI-Anbieter hat sich geändert. Prüfe den aktuellen Anbieter, bevor du erneut bestätigst.",
  "es-ES": "El proveedor de IA ha cambiado. Revisa el proveedor actual antes de volver a aprobar.",
  "it-IT":
    "Il fornitore di IA è cambiato. Verifica il fornitore attuale prima di approvare di nuovo.",
  "pt-PT": "O fornecedor de IA mudou. Reveja o fornecedor atual antes de aprovar novamente.",
  "ja-JP":
    "AI プロバイダーが変更されました。再度承認する前に、現在のプロバイダーを確認してください。",
  "ko-KR": "AI 제공업체가 변경되었습니다. 다시 승인하기 전에 현재 제공업체를 확인하세요.",
  "zh-CN": "AI 提供商已更改。请先查看当前提供商，再重新批准。",
  "zh-TW": "AI 供應商已變更。請先檢閱目前的供應商，再重新核准。",
};
