import type { SupportedLocale } from "@openround/contracts";

const keys = ["upload", "scan", "rejected", "retry", "discard", "applyUnavailable"] as const;
type CopyRow<T extends readonly unknown[]> = { [Index in keyof T]: string };

const values = {
  "en-CA": [
    "Couldn’t upload the image. Choose the file again.",
    "The scan didn’t finish. Retry the scan or discard this upload.",
    "This image didn’t pass the safety scan. Choose another image.",
    "Retry image scan",
    "Discard pending upload",
    "A selected image is unavailable. Replace or remove it before applying the questions again.",
  ],
  "fr-FR": [
    "Impossible de téléverser l’image. Sélectionnez à nouveau le fichier.",
    "L’analyse n’a pas abouti. Relancez-la ou abandonnez ce téléversement.",
    "Cette image n’a pas passé l’analyse de sécurité. Sélectionnez une autre image.",
    "Relancer l’analyse de l’image",
    "Abandonner le téléversement en attente",
    "Une image sélectionnée est indisponible. Remplacez-la ou supprimez-la avant d’appliquer de nouveau les questions.",
  ],
  "de-DE": [
    "Das Bild konnte nicht hochgeladen werden. Wähle die Datei erneut aus.",
    "Die Prüfung wurde nicht abgeschlossen. Wiederhole sie oder verwirf den Upload.",
    "Das Bild hat die Sicherheitsprüfung nicht bestanden. Wähle ein anderes Bild.",
    "Bildprüfung wiederholen",
    "Ausstehenden Upload verwerfen",
    "Ein ausgewähltes Bild ist nicht verfügbar. Ersetze oder entferne es, bevor du die Fragen erneut anwendest.",
  ],
  "es-ES": [
    "No se ha podido subir la imagen. Vuelve a seleccionar el archivo.",
    "El análisis no ha terminado. Vuelve a intentarlo o descarta la subida.",
    "La imagen no ha superado el análisis de seguridad. Selecciona otra imagen.",
    "Volver a analizar la imagen",
    "Descartar la subida pendiente",
    "Una imagen seleccionada no está disponible. Sustitúyela o elimínala antes de volver a aplicar las preguntas.",
  ],
  "it-IT": [
    "Impossibile caricare l’immagine. Seleziona di nuovo il file.",
    "La scansione non è terminata. Riprova oppure scarta il caricamento.",
    "L’immagine non ha superato la scansione di sicurezza. Scegli un’altra immagine.",
    "Riprova la scansione dell’immagine",
    "Scarta il caricamento in sospeso",
    "Un’immagine selezionata non è disponibile. Sostituiscila o rimuovila prima di applicare di nuovo le domande.",
  ],
  "pt-PT": [
    "Não foi possível carregar a imagem. Volte a selecionar o ficheiro.",
    "A análise não terminou. Repita-a ou descarte o carregamento.",
    "A imagem não passou na análise de segurança. Selecione outra imagem.",
    "Repetir a análise da imagem",
    "Descartar carregamento pendente",
    "Uma imagem selecionada está indisponível. Substitua-a ou remova-a antes de voltar a aplicar as perguntas.",
  ],
  "ja-JP": [
    "画像をアップロードできませんでした。ファイルを選び直してください。",
    "スキャンが完了しませんでした。再試行するか、アップロードを破棄してください。",
    "この画像は安全性のスキャンに合格しませんでした。別の画像を選んでください。",
    "画像のスキャンを再試行",
    "保留中のアップロードを破棄",
    "選択した画像を利用できません。画像を差し替えるか削除してから、問題を再度適用してください。",
  ],
  "ko-KR": [
    "이미지를 업로드하지 못했습니다. 파일을 다시 선택하세요.",
    "검사가 완료되지 않았습니다. 검사를 다시 시도하거나 업로드를 취소하세요.",
    "이미지가 보안 검사를 통과하지 못했습니다. 다른 이미지를 선택하세요.",
    "이미지 검사 다시 시도",
    "보류 중인 업로드 취소",
    "선택한 이미지를 사용할 수 없습니다. 문제를 다시 적용하기 전에 이미지를 교체하거나 제거하세요.",
  ],
  "zh-CN": [
    "无法上传图片。请重新选择文件。",
    "扫描未完成。请重试扫描或放弃本次上传。",
    "此图片未通过安全扫描。请选择其他图片。",
    "重试图片扫描",
    "放弃待处理的上传",
    "有一张所选图片不可用。请替换或移除图片，再次应用题目。",
  ],
  "zh-TW": [
    "無法上傳圖片。請重新選取檔案。",
    "掃描未完成。請重試掃描或捨棄本次上傳。",
    "此圖片未通過安全掃描。請選擇其他圖片。",
    "重試圖片掃描",
    "捨棄待處理的上傳",
    "有一張選取的圖片無法使用。請更換或移除圖片，再次套用題目。",
  ],
} satisfies Record<SupportedLocale, CopyRow<typeof keys>>;

export function roundQuestionImageCopy(locale: SupportedLocale) {
  return Object.fromEntries(keys.map((key, index) => [key, values[locale][index]])) as Record<
    (typeof keys)[number],
    string
  >;
}
