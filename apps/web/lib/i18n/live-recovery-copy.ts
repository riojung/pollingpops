import type { SupportedLocale } from "@openround/contracts";

interface LiveRecoveryCopy {
  title: string;
  loading: string;
  loadFailed: string;
  retry: string;
  pairedDefinition: string;
  recoveredOf: string;
  stillIncorrect: string;
  withheld: string;
  unavailable: string;
  diagnostic: string;
  reviewDiagnostic: string;
  interpretation: string;
  nextAction: string;
}

export const liveRecoveryCopy: Record<SupportedLocale, LiveRecoveryCopy> = {
  "en-CA": {
    title: "Live recovery evidence",
    loading: "Loading recovery evidence…",
    loadFailed: "Couldn’t load recovery evidence.",
    retry: "Try again",
    pairedDefinition:
      "Counts participants who answered both questions and got the diagnostic wrong.",
    recoveredOf: "{recovered} of {eligible} recovered",
    stillIncorrect: "{count} still incorrect",
    withheld: "Results are withheld when fewer than {minimum} participants qualify.",
    unavailable: "No paired recovery evidence is available for this recheck.",
    diagnostic: "Original diagnostic",
    reviewDiagnostic: "Review the diagnostic",
    interpretation:
      "These results show what changed during this session. Long-term retention would need a later check.",
    nextAction: "Revisit the reasoning behind the diagnostic before moving on.",
  },
  "fr-FR": {
    title: "Progrès observés en direct",
    loading: "Chargement des résultats de la vérification…",
    loadFailed: "Impossible de charger les résultats de la vérification.",
    retry: "Réessayer",
    pairedDefinition:
      "Le calcul porte sur les personnes qui ont répondu aux deux questions et se sont trompées à la question de diagnostic.",
    recoveredOf: "{recovered} sur {eligible} avec une réponse correcte",
    stillIncorrect: "{count} encore en erreur",
    withheld:
      "Les résultats sont masqués si moins de {minimum} personnes remplissent ces critères.",
    unavailable: "Aucun résultat apparié n’est disponible pour cette vérification.",
    diagnostic: "Question de diagnostic initiale",
    reviewDiagnostic: "Revoir la question de diagnostic",
    interpretation:
      "Ces résultats montrent ce qui a changé pendant cette session. Une vérification ultérieure permettrait d’évaluer la rétention à long terme.",
    nextAction: "Revenez sur le raisonnement de la question de diagnostic avant de poursuivre.",
  },
  "de-DE": {
    title: "Lernfortschritt im Live-Check",
    loading: "Ergebnisse der Nachprüfung werden geladen…",
    loadFailed: "Die Ergebnisse der Nachprüfung konnten nicht geladen werden.",
    retry: "Erneut versuchen",
    pairedDefinition:
      "Gezählt werden Teilnehmende, die beide Fragen beantwortet haben und bei der Diagnosefrage falschlagen.",
    recoveredOf: "{recovered} von {eligible} jetzt richtig",
    stillIncorrect: "{count} weiterhin falsch",
    withheld:
      "Bei weniger als {minimum} Teilnehmenden, die diese Kriterien erfüllen, bleiben die Ergebnisse ausgeblendet.",
    unavailable: "Für diese Nachprüfung liegen keine gepaarten Ergebnisse vor.",
    diagnostic: "Ursprüngliche Diagnosefrage",
    reviewDiagnostic: "Diagnosefrage ansehen",
    interpretation:
      "Diese Ergebnisse zeigen, was sich in dieser Sitzung verändert hat. Wie gut das Gelernte langfristig behalten wird, lässt sich später überprüfen.",
    nextAction: "Besprechen Sie die Lösung der Diagnosefrage noch einmal, bevor Sie fortfahren.",
  },
  "es-ES": {
    title: "Progreso observado en directo",
    loading: "Cargando los resultados de la comprobación…",
    loadFailed: "No se han podido cargar los resultados de la comprobación.",
    retry: "Volver a intentar",
    pairedDefinition:
      "Se cuentan las personas que respondieron a ambas preguntas y fallaron la de diagnóstico.",
    recoveredOf: "{recovered} de {eligible} acertaron en la comprobación",
    stillIncorrect: "{count} con una respuesta aún incorrecta",
    withheld: "Los resultados se ocultan si menos de {minimum} personas cumplen los criterios.",
    unavailable: "No hay resultados emparejados para esta comprobación.",
    diagnostic: "Pregunta de diagnóstico inicial",
    reviewDiagnostic: "Revisar la pregunta de diagnóstico",
    interpretation:
      "Estos resultados muestran qué cambió durante esta sesión. Para evaluar la retención a largo plazo haría falta otra comprobación más adelante.",
    nextAction: "Repasa el razonamiento de la pregunta de diagnóstico antes de continuar.",
  },
  "it-IT": {
    title: "Progressi osservati in diretta",
    loading: "Caricamento dei risultati della verifica…",
    loadFailed: "Impossibile caricare i risultati della verifica.",
    retry: "Riprova",
    pairedDefinition:
      "Il calcolo include chi ha risposto a entrambe le domande e ha sbagliato quella diagnostica.",
    recoveredOf: "{recovered} su {eligible} con risposta corretta",
    stillIncorrect: "{count} con risposta ancora errata",
    withheld: "I risultati vengono nascosti se meno di {minimum} persone soddisfano i criteri.",
    unavailable: "Non ci sono risultati abbinati per questa verifica.",
    diagnostic: "Domanda diagnostica iniziale",
    reviewDiagnostic: "Rivedi la domanda diagnostica",
    interpretation:
      "Questi risultati mostrano cosa è cambiato durante la sessione. Per valutare la ritenzione a lungo termine servirebbe una verifica successiva.",
    nextAction: "Riprendi il ragionamento alla base della domanda diagnostica prima di proseguire.",
  },
  "pt-PT": {
    title: "Progresso observado em direto",
    loading: "A carregar os resultados da verificação…",
    loadFailed: "Não foi possível carregar os resultados da verificação.",
    retry: "Tentar novamente",
    pairedDefinition:
      "Contam as pessoas que responderam às duas perguntas e erraram a de diagnóstico.",
    recoveredOf: "{recovered} de {eligible} com resposta certa",
    stillIncorrect: "{count} com resposta ainda incorreta",
    withheld: "Os resultados são ocultados se menos de {minimum} pessoas cumprirem os critérios.",
    unavailable: "Não há resultados emparelhados para esta verificação.",
    diagnostic: "Pergunta de diagnóstico inicial",
    reviewDiagnostic: "Rever a pergunta de diagnóstico",
    interpretation:
      "Estes resultados mostram o que mudou durante esta sessão. Para avaliar a retenção a longo prazo, seria necessária uma verificação posterior.",
    nextAction: "Retome o raciocínio da pergunta de diagnóstico antes de prosseguir.",
  },
  "ja-JP": {
    title: "セッション中の理解度の改善",
    loading: "再確認の結果を読み込み中…",
    loadFailed: "再確認の結果を読み込めませんでした。",
    retry: "再試行",
    pairedDefinition: "両方の設問に回答し、最初の診断問題で不正解だった参加者を対象とします。",
    recoveredOf: "対象者{eligible}人のうち{recovered}人が正解",
    stillIncorrect: "引き続き不正解：{count}人",
    withheld: "対象者が{minimum}人未満の場合、結果は表示されません。",
    unavailable: "今回の再確認では、診断問題と照合できる結果がありません。",
    diagnostic: "最初の診断問題",
    reviewDiagnostic: "診断問題を見直す",
    interpretation:
      "この結果は、今回のセッション中の変化を示しています。長期的な定着度を測るには、後日の確認が必要です。",
    nextAction: "次に進む前に、診断問題の正しい考え方を振り返りましょう。",
  },
  "ko-KR": {
    title: "실시간 이해도 향상 결과",
    loading: "재확인 결과를 불러오는 중…",
    loadFailed: "재확인 결과를 불러오지 못했습니다.",
    retry: "다시 시도",
    pairedDefinition: "두 문제에 모두 답했고 처음 진단 문제를 틀린 참가자를 집계합니다.",
    recoveredOf: "대상 {eligible}명 중 {recovered}명이 정답",
    stillIncorrect: "여전히 오답인 참가자 {count}명",
    withheld: "집계 대상이 {minimum}명 미만이면 결과를 표시하지 않습니다.",
    unavailable: "이번 재확인에는 진단 결과와 짝지어 볼 수 있는 자료가 없습니다.",
    diagnostic: "처음 진단 문제",
    reviewDiagnostic: "진단 문제 검토",
    interpretation:
      "이 결과는 이번 세션에서 나타난 변화를 보여 줍니다. 배운 내용을 오래 기억하는지는 나중에 다시 확인해야 합니다.",
    nextAction: "다음으로 넘어가기 전에 진단 문제의 풀이를 다시 살펴보세요.",
  },
  "zh-CN": {
    title: "实时理解成效",
    loading: "正在加载复查结果…",
    loadFailed: "无法加载复查结果。",
    retry: "重试",
    pairedDefinition: "仅统计两道题都作答且答错诊断题的参与者。",
    recoveredOf: "{eligible} 人中有 {recovered} 人在复查中答对",
    stillIncorrect: "{count} 人仍然答错",
    withheld: "符合条件的参与者不足 {minimum} 人时，结果不予显示。",
    unavailable: "本次复查没有可与诊断题配对的结果。",
    diagnostic: "最初的诊断题",
    reviewDiagnostic: "回顾诊断题",
    interpretation: "这些结果反映本场活动中的变化。长期掌握情况需要日后复查。",
    nextAction: "继续之前，先回顾诊断题的解题思路。",
  },
  "zh-TW": {
    title: "即時理解成效",
    loading: "正在載入複測結果…",
    loadFailed: "無法載入複測結果。",
    retry: "重試",
    pairedDefinition: "只統計兩題皆有作答且答錯診斷題的參與者。",
    recoveredOf: "{eligible} 人中有 {recovered} 人在複測時答對",
    stillIncorrect: "{count} 人仍然答錯",
    withheld: "符合條件的參與者少於 {minimum} 人時，不顯示結果。",
    unavailable: "這次複測沒有可與診斷題配對的結果。",
    diagnostic: "最初的診斷題",
    reviewDiagnostic: "回顧診斷題",
    interpretation: "這些結果反映這場活動中的變化。長期學習成果需要日後再次檢驗。",
    nextAction: "繼續之前，先回顧診斷題的解題思路。",
  },
};
