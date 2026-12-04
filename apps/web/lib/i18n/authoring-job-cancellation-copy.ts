import type { SupportedLocale } from "@openround/contracts";

const messages = {
  "en-CA": [
    "Cancel proposal",
    "Canceling proposal…",
    "Proposal canceled.",
    "Retry exact application",
  ],
  "fr-FR": [
    "Annuler la proposition",
    "Annulation de la proposition…",
    "Proposition annulée.",
    "Réessayer la même application",
  ],
  "de-DE": [
    "Vorschlag abbrechen",
    "Vorschlag wird abgebrochen…",
    "Vorschlag abgebrochen.",
    "Dieselbe Anwendung erneut versuchen",
  ],
  "es-ES": [
    "Cancelar propuesta",
    "Cancelando la propuesta…",
    "Propuesta cancelada.",
    "Volver a aplicar los mismos cambios",
  ],
  "it-IT": [
    "Annulla proposta",
    "Annullamento della proposta…",
    "Proposta annullata.",
    "Riprova ad applicare le stesse modifiche",
  ],
  "pt-PT": [
    "Cancelar proposta",
    "A cancelar a proposta…",
    "Proposta cancelada.",
    "Voltar a aplicar as mesmas alterações",
  ],
  "ja-JP": [
    "提案をキャンセル",
    "提案をキャンセルしています…",
    "提案をキャンセルしました。",
    "同じ内容の適用を再試行",
  ],
  "ko-KR": [
    "제안 취소",
    "제안을 취소하는 중…",
    "제안이 취소되었습니다.",
    "동일한 내용 적용 다시 시도",
  ],
  "zh-CN": ["取消提案", "正在取消提案…", "提案已取消。", "重试应用相同更改"],
  "zh-TW": ["取消提案", "正在取消提案…", "提案已取消。", "重試套用相同變更"],
} as const satisfies Record<SupportedLocale, readonly [string, string, string, string]>;

const discardHelp = {
  "en-CA":
    "Canceling stops the job and removes its proposal. Discarding clears the review in this tab.",
  "fr-FR":
    "L’annulation arrête la tâche et supprime sa proposition. Le rejet efface la révision dans cet onglet.",
  "de-DE":
    "Beim Abbrechen wird der Auftrag gestoppt und sein Vorschlag entfernt. Beim Verwerfen wird die Prüfung in diesem Tab gelöscht.",
  "es-ES":
    "Cancelar detiene la tarea y elimina la propuesta. Descartar borra la revisión de esta pestaña.",
  "it-IT":
    "Annullare interrompe l’attività e rimuove la proposta. Scartare cancella la revisione in questa scheda.",
  "pt-PT":
    "Cancelar interrompe a tarefa e elimina a proposta. Descartar limpa a revisão neste separador.",
  "ja-JP":
    "キャンセルするとジョブが停止し、提案が削除されます。破棄すると、このタブのレビューが消去されます。",
  "ko-KR": "취소하면 작업이 중단되고 제안이 삭제됩니다. 버리면 이 탭의 검토가 지워집니다.",
  "zh-CN": "取消会停止任务并删除提案。丢弃会清除当前标签页中的审核。",
  "zh-TW": "取消會停止工作並刪除提案。捨棄會清除目前分頁中的審閱。",
} satisfies Record<SupportedLocale, string>;

export function authoringJobCancellationCopy(locale: SupportedLocale) {
  const [cancel, canceling, canceled, retryApply] = messages[locale];
  return { cancel, canceling, canceled, retryApply, discardHelp: discardHelp[locale] };
}
