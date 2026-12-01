import {
  PresentationSlideTransitionSchema,
  RoundCategorySchema,
  supportedLocales,
} from "@openround/contracts";
import { experiencePresets } from "@openround/experience";
import { describe, expect, it } from "vitest";
import { loadMessages, localeDomainsForPath, translate } from "./catalog";
import { loadLiveDeliveryMessages, liveDeliveryEnglishMessages } from "./domains/live-delivery";
import {
  experienceCatalogEnglishMessages,
  experienceCatalogMessages,
} from "./experience-catalog-messages";

describe("Round experience catalog translations", () => {
  it.each(supportedLocales)(
    "provides category labels, descriptions and launch scope in %s",
    async (locale) => {
      const copy = experienceCatalogMessages(locale);
      const catalog = await loadLiveDeliveryMessages(locale);
      expect(Object.keys(copy).sort()).toEqual(
        Object.keys(experienceCatalogEnglishMessages).sort(),
      );
      for (const [key, value] of Object.entries(copy)) {
        expect(value.trim(), `${locale}:${key}`).not.toBe("");
        const english =
          experienceCatalogEnglishMessages[key as keyof typeof experienceCatalogEnglishMessages];
        expect(value.match(/\{\w+\}/g) ?? [], `${locale}:${key}`).toEqual(
          english.match(/\{\w+\}/g) ?? [],
        );
        expect(catalog[key as keyof typeof catalog]).toBe(value);
      }
      for (const category of RoundCategorySchema.options) {
        expect(catalog[`live.experience.category.${category}`]).toBeTruthy();
      }
      for (const { preset } of experiencePresets) {
        expect(catalog[`live.experience.preset.${preset.id}.name`]).toBeTruthy();
        expect(catalog[`live.experience.preset.${preset.id}.description`]).toBeTruthy();
      }
      if (locale !== "en-CA") {
        for (const key of [
          "live.experience.galleryHelp",
          "live.experience.categoryHelp",
          "live.experience.launchOverride",
          "live.experience.previewHelp",
        ] as const) {
          expect(copy[key]).not.toBe(liveDeliveryEnglishMessages[key]);
        }
      }
    },
  );

  it.each(supportedLocales)("loads stage transition authoring copy in %s", async (locale) => {
    const copy = experienceCatalogMessages(locale);
    const domains = localeDomainsForPath("/presentation/example");
    const messages = await loadMessages(locale, domains);
    for (const key of [
      "live.experience.stageTransition",
      "live.experience.stageTransitionHelp",
      ...PresentationSlideTransitionSchema.options.map(
        (option) => `live.experience.stageTransition.${option}` as const,
      ),
    ] as const) {
      expect(translate(messages, key)).toBe(copy[key]);
      if (locale !== "en-CA") expect(copy[key]).not.toBe(experienceCatalogEnglishMessages[key]);
    }
    const transition = translate(messages, "live.experience.stageTransition.slide");
    expect(translate(messages, "live.experience.stageTransitionPreview", { transition })).toBe(
      copy["live.experience.stageTransitionPreview"].replace("{transition}", transition),
    );
  });

  it.each(supportedLocales)("loads final standings copy on the Presenter in %s", async (locale) => {
    const copy = experienceCatalogMessages(locale);
    const messages = await loadMessages(locale, localeDomainsForPath("/present/example"));
    for (const key of [
      "live.experience.holdFinalStandings",
      "live.experience.holdFinalStandingsHelp",
      "live.experience.finalStandingsHeld",
      "live.experience.revealFinalStandings",
    ] as const) {
      expect(translate(messages, key)).toBe(copy[key]);
      if (locale !== "en-CA") expect(copy[key]).not.toBe(experienceCatalogEnglishMessages[key]);
    }
  });

  it.each(supportedLocales)(
    "loads final standings controls on the Presentation stage in %s",
    async (locale) => {
      const copy = experienceCatalogMessages(locale);
      const messages = await loadMessages(
        locale,
        localeDomainsForPath("/presentation-session/example/stage"),
      );
      for (const key of [
        "live.experience.revealFinalStandings",
        "live.experience.hideFinalStandings",
      ] as const) {
        expect(translate(messages, key)).toBe(copy[key]);
        if (locale !== "en-CA") expect(copy[key]).not.toBe(experienceCatalogEnglishMessages[key]);
      }
    },
  );
});
