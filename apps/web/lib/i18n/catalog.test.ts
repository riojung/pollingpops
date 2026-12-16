import { supportedLocales } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import {
  englishMessages,
  loadMessages,
  localeDomainsForPath,
  translate,
  type MessageKey,
} from "./catalog";
import { accountEnglishMessages, loadAccountMessages } from "./domains/account";
import {
  deliveryAuthoringEnglishMessages,
  loadDeliveryAuthoringMessages,
} from "./domains/delivery-authoring";
import { loadWorkspacePageMessages, workspacePageEnglishMessages } from "./domains/workspace-pages";
import { loadReportRoundMessages, reportRoundEnglishMessages } from "./domains/report-round";
import { liveDeliveryEnglishMessages, loadLiveDeliveryMessages } from "./domains/live-delivery";
import {
  sessionSummaryEnglishMessages,
  loadSessionSummaryMessages,
} from "./domains/session-summary";
import germanMessages from "./messages/de-DE";
import { englishMessages as coreEnglishMessages } from "./messages/en-CA";
import spanishMessages from "./messages/es-ES";
import frenchMessages from "./messages/fr-FR";
import italianMessages from "./messages/it-IT";
import japaneseMessages from "./messages/ja-JP";
import koreanMessages from "./messages/ko-KR";
import portugueseMessages from "./messages/pt-PT";
import simplifiedChineseMessages from "./messages/zh-CN";
import traditionalChineseMessages from "./messages/zh-TW";

const translatedCatalogs = {
  "fr-FR": frenchMessages,
  "de-DE": germanMessages,
  "es-ES": spanishMessages,
  "it-IT": italianMessages,
  "pt-PT": portugueseMessages,
  "ja-JP": japaneseMessages,
  "ko-KR": koreanMessages,
  "zh-CN": simplifiedChineseMessages,
  "zh-TW": traditionalChineseMessages,
} as const;

function placeholders(message: string) {
  return [...message.matchAll(/\{([a-zA-Z][\w]*)\}/g)].map((match) => match[1]).sort();
}

describe("localized message catalogs", () => {
  it("loads a complete non-empty catalog for every public locale", async () => {
    const completeEnglish = await loadMessages("en-CA");
    const sourceKeys = Object.keys(completeEnglish).sort();
    for (const locale of supportedLocales) {
      if (locale !== "en-CA") {
        expect(Object.keys(translatedCatalogs[locale]).sort()).toEqual(
          Object.keys(coreEnglishMessages).sort(),
        );
      }
      const messages = await loadMessages(locale);
      expect(Object.keys(messages).sort()).toEqual(sourceKeys);
      for (const key of sourceKeys) {
        const messageKey = key as MessageKey;
        expect(messages[messageKey]?.trim()).not.toBe("");
        expect(placeholders(messages[messageKey] ?? "")).toEqual(
          placeholders(completeEnglish[messageKey] ?? ""),
        );
      }
    }
  });

  it("loads only the domains required by the active route", async () => {
    expect(localeDomainsForPath("/account")).toEqual(["account"]);
    expect(localeDomainsForPath("/surveys/rooms/example")).toEqual([
      "live-delivery",
      "session-summary",
    ]);
    expect(localeDomainsForPath("/surveys/example")).toEqual(["live-delivery"]);
    expect(localeDomainsForPath("/results/surveys/example")).toEqual([
      "workspace-pages",
      "session-summary",
    ]);
    expect(localeDomainsForPath("/results/surveys/example/?from=results")).toEqual([
      "workspace-pages",
      "session-summary",
    ]);
    expect(localeDomainsForPath("/home")).toEqual(["workspace-pages"]);
    expect(localeDomainsForPath("/sessions?type=surveys")).toEqual(["workspace-pages"]);
    expect(localeDomainsForPath("/quiz/example")).toEqual([
      "delivery-authoring",
      "report-round",
      "live-delivery",
      "idea-boards",
    ]);
    expect(localeDomainsForPath("/quiz/example/preview")).toEqual([
      "delivery-authoring",
      "report-round",
      "live-delivery",
    ]);
    expect(localeDomainsForPath("/quiz/example/rehearse")).toEqual([
      "delivery-authoring",
      "report-round",
      "live-delivery",
    ]);
    expect(localeDomainsForPath("/quiz/example/assign")).toEqual([
      "account",
      "delivery-authoring",
      "report-round",
    ]);
    expect(localeDomainsForPath("/quiz/example/unknown")).toEqual([]);
    expect(localeDomainsForPath("/create")).toEqual([
      "delivery-authoring",
      "report-round",
      "idea-boards",
    ]);
    expect(localeDomainsForPath("/create/ai")).toEqual([
      ...localeDomainsForPath("/quiz/example/preview"),
      "idea-boards",
    ]);
    expect(localeDomainsForPath("/create/presentation")).toEqual([
      "delivery-authoring",
      "live-delivery",
      "idea-boards",
    ]);
    expect(localeDomainsForPath("/recovery-packs")).toEqual(["delivery-authoring"]);
    expect(localeDomainsForPath("/recovery-packs/")).toEqual(["delivery-authoring"]);
    expect(localeDomainsForPath("/dashboard")).toEqual([
      "workspace-pages",
      "delivery-authoring",
      "report-round",
    ]);
    expect(localeDomainsForPath("/join")).toEqual(["delivery-authoring", "live-delivery"]);
    expect(localeDomainsForPath("/survey/room-a")).toEqual(["live-delivery"]);
    expect(localeDomainsForPath("/surveys/survey-a")).toEqual(["live-delivery"]);
    expect(localeDomainsForPath("/report/example")).toEqual([
      "report-round",
      "live-delivery",
      "session-summary",
    ]);
    expect(localeDomainsForPath("/host/example")).toEqual(["live-delivery"]);
    expect(localeDomainsForPath("/presentation-session/example/report")).toEqual([
      "live-delivery",
      "session-summary",
    ]);
    expect(localeDomainsForPath("/summary/example")).toEqual(["session-summary"]);
    expect(localeDomainsForPath("/presentation-session/example/host")).toEqual(["live-delivery"]);
    expect(localeDomainsForPath("/presentation-session/example/play")).toEqual(["live-delivery"]);
    expect(localeDomainsForPath("/presentation/example")).toEqual([
      "delivery-authoring",
      "live-delivery",
      "idea-boards",
    ]);
    expect(localeDomainsForPath("/presentation/example/host")).toEqual([
      "delivery-authoring",
      "live-delivery",
    ]);
    expect(localeDomainsForPath("/presentation/join")).toEqual([
      "delivery-authoring",
      "live-delivery",
    ]);
    expect(localeDomainsForPath("/practice/example")).toEqual(["report-round"]);
    expect(localeDomainsForPath("/followup/example")).toEqual(["report-round", "live-delivery"]);
    expect(localeDomainsForPath("/templates")).toEqual(["workspace-pages"]);
    expect(localeDomainsForPath("/canvas/board-id")).toEqual(["idea-boards"]);
    expect(localeDomainsForPath("/privacy")).toEqual([]);
    expect(localeDomainsForPath("/terms")).toEqual([]);
    expect(localeDomainsForPath("/pricing")).toEqual([]);
    expect(localeDomainsForPath("/status")).toEqual([]);
    expect(localeDomainsForPath("/lti/link")).toEqual([]);
    expect(localeDomainsForPath("/lti/select")).toEqual([]);

    const accountMessages = await loadMessages("en-CA", localeDomainsForPath("/account"));
    expect(accountMessages["account.workspace.title"]).toBe("Active workspace");
    expect(accountMessages["live.audience.chat"]).toBeUndefined();
    expect(accountMessages["reportRound.assign.title"]).toBeUndefined();

    const surveyResultsMessages = await loadMessages(
      "en-CA",
      localeDomainsForPath("/results/surveys/example"),
    );
    expect(surveyResultsMessages["pages.results.surveyTitle"]).toBe("Survey results");
    expect(surveyResultsMessages["summary.open"]).toBe("Share summary");
    expect(surveyResultsMessages["live.audience.chat"]).toBeUndefined();
  });

  it.each(["/presentation/example", "/presentation/example/?from=library", "/create/presentation"])(
    "loads the participant text-preview labels for the Presentation builder at %s",
    async (path) => {
      const domains = localeDomainsForPath(path);
      expect(domains).toContain("live-delivery");
      const messages = await loadMessages("en-CA", domains);
      expect(translate(messages, "live.text.responseLabel")).toBe("Your response");
      expect(translate(messages, "live.text.phraseLabel")).toBe("A word or short phrase");
      expect(translate(messages, "live.text.characterLimit", { count: 0, limit: 1000 })).toBe(
        "0 of 1000 characters",
      );
      expect(translate(messages, "live.text.reviewPrivacy")).toContain("Only approved responses");
    },
  );

  it.each(supportedLocales)(
    "loads all shared private-practice controls on a direct follow-up visit in %s",
    async (locale) => {
      const messages = await loadMessages(
        locale,
        localeDomainsForPath("/followup/private/?from=link"),
      );
      const controls = [
        "live.presentationPlay.submit",
        "live.presentationPlay.numericResponse",
        "live.presentationPlay.chooseRating",
        "live.presentationPlay.required",
        "live.presentationPlay.responseRecorded",
        "live.common.saving",
        "live.host.command.nextQuestion",
        "live.roundPlay.confidence.notSure",
        "live.roundPlay.confidence.somewhat",
        "live.roundPlay.confidence.very",
      ] as const;
      for (const key of controls) {
        expect(messages[key]).toBeTruthy();
        expect(translate(messages, key)).not.toBe(key);
      }
      if (locale === "ko-KR")
        expect(translate(messages, "live.presentationPlay.submit")).toBe("응답 제출");
      expect(localeDomainsForPath("/practice/manage")).toEqual(["report-round"]);
    },
  );

  it("keeps shared site chrome in core while loading exact Round-route domains", async () => {
    expect(localeDomainsForPath("/quiz/round-1?mode=edit")).toEqual([
      "delivery-authoring",
      "report-round",
      "live-delivery",
      "idea-boards",
    ]);
    expect(localeDomainsForPath("/quiz/round-1/preview/")).toEqual([
      "delivery-authoring",
      "report-round",
      "live-delivery",
    ]);
    expect(localeDomainsForPath("/quiz/round-1/rehearse?source=editor")).toEqual([
      "delivery-authoring",
      "report-round",
      "live-delivery",
    ]);
    expect(localeDomainsForPath("/quiz/round-1/assign?source=library")).toEqual([
      "account",
      "delivery-authoring",
      "report-round",
    ]);

    const staticPageMessages = await loadMessages("fr-FR", localeDomainsForPath("/privacy"));
    expect(staticPageMessages["delivery.site.privacy"]).toBe("Confidentialité");
    expect(staticPageMessages["delivery.landing.title"]).toBeUndefined();

    const assignmentMessages = await loadMessages(
      "en-CA",
      localeDomainsForPath("/quiz/round-1/assign"),
    );
    expect(assignmentMessages["reportRound.assign.title"]).toBe("Assign practice");
    expect(assignmentMessages["account.subscription.comparePlans"]).toBe("Compare plans");
    expect(assignmentMessages["live.audience.chat"]).toBeUndefined();
  });

  it("keeps every lazy domain catalog complete with placeholder parity", async () => {
    const domains = [
      [accountEnglishMessages, loadAccountMessages],
      [workspacePageEnglishMessages, loadWorkspacePageMessages],
      [deliveryAuthoringEnglishMessages, loadDeliveryAuthoringMessages],
      [reportRoundEnglishMessages, loadReportRoundMessages],
      [liveDeliveryEnglishMessages, loadLiveDeliveryMessages],
      [sessionSummaryEnglishMessages, loadSessionSummaryMessages],
    ] as const;

    for (const [source, loader] of domains) {
      const sourceKeys = Object.keys(source).sort();
      for (const locale of supportedLocales) {
        const translated = await loader(locale);
        const sourceRecord = source as Record<string, string>;
        const translatedRecord = translated as Record<string, string>;
        expect(Object.keys(translated).sort()).toEqual(sourceKeys);
        for (const key of sourceKeys) {
          expect(translatedRecord[key]?.trim()).not.toBe("");
          expect(placeholders(translatedRecord[key] ?? "")).toEqual(
            placeholders(sourceRecord[key] ?? ""),
          );
        }
      }
    }
  });

  it("interpolates named values without exposing message identifiers", () => {
    expect(translate(englishMessages, "workspace.identity", { role: "Editor", plan: "Team" })).toBe(
      "Editor · Team plan",
    );
    expect(translate(englishMessages, "home.welcome", { name: "Minji" })).toBe(
      "Welcome back, Minji",
    );
  });
});
