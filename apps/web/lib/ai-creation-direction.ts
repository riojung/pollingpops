import { roundBriefLimits, type AiCreationIntent, type RoundBrief } from "@openround/contracts";
import { roundBriefTextExcerpt } from "./round-brief";

const explicitFormats = {
  presentation: /^(?:slide deck|slides?|deck|presentation)\b/iu,
  survey: /^(?:questionnaire|survey)\b/iu,
  board: /^(?:idea board|brainstorming board|whiteboard)\b/iu,
  round: /^(?:round|quiz|poll)\b/iu,
} satisfies Record<AiCreationIntent["format"], RegExp>;
const sourceDescription = /^\s+(?:data|findings|responses?|results?)\b/iu;
const followUpSurveyOptOut =
  /\b(?:do\s+not|don['’]t)\s+(?:add|create|include)\s+(?:(?:a|an|any|the)\s+)?(?:(?:separate|standalone|follow-up|feedback)\s+)*(?:survey|survery|questionnaire)\b/iu;

function explicitRequest(prompt: string) {
  return prompt
    .trim()
    .replace(
      /^(?:(?:please\s+)?(?:create|make|build|generate|draft|plan|design|prepare)\s+)?(?:(?:a|an|the)\s+)?(?:editable\s+)?/iu,
      "",
    );
}

function explicitFormat(request: string) {
  for (const format of Object.keys(explicitFormats) as AiCreationIntent["format"][]) {
    const match = explicitFormats[format].exec(request);
    if (match && !sourceDescription.test(request.slice(match[0].length))) return format;
  }
}

/** Use structured creation intent when available, with an explicit-format fallback. */
export function creationDirection(
  prompt: string,
  proposed?: AiCreationIntent,
): AiCreationIntent | undefined {
  if (proposed) {
    return proposed.format === "survey" ? { format: "survey" } : proposed;
  }

  const format = explicitFormat(explicitRequest(prompt));
  if (!format) return;
  if (format === "survey" || followUpSurveyOptOut.test(prompt)) return { format };

  const followUpFromPrompt = prompt.match(
    /\b(?:followed by|end with|then (?:create|add|include)|and (?:add(?:ing)?|include))\s+(?:an?\s+)?(?:feedback\s+)?(?:survey|survery|questionnaire)\b.*?\b(?:about|on|for|to ask)\s+([^\n]+)$/iu,
  )?.[1];
  const followUpSurvey =
    followUpFromPrompt &&
    roundBriefTextExcerpt(followUpFromPrompt.trim(), roundBriefLimits.objective);
  return { format, ...(followUpSurvey ? { followUpSurvey } : {}) };
}

export function followUpSurveyBrief(
  brief: RoundBrief,
  objective: string,
  label: string,
): RoundBrief {
  const title = roundBriefTextExcerpt(brief.title, roundBriefLimits.title - label.length - 3);
  return {
    ...brief,
    title: `${title} · ${label}`,
    durationMinutes: Math.min(brief.durationMinutes, 5),
    objective,
  };
}

/** Keep the original request as the objective while giving explicit browser previews a short subject. */
export function browserBriefSubject(prompt: string) {
  const request = explicitRequest(prompt);
  const format = explicitFormat(request);
  if (!format) return;
  const subject = request
    .replace(explicitFormats[format], "")
    .match(/^\s+(?:about|on|of|for)\s+([^\n.!?]+)/iu)?.[1]
    ?.split(/\s+(?:and (?:add(?:ing)?|include)|followed by|then (?:create|add|include))\s+/iu, 1)[0]
    ?.trim();
  if (!subject) return;
  return roundBriefTextExcerpt(
    subject[0]!.toLocaleUpperCase() + subject.slice(1),
    roundBriefLimits.title,
  );
}
