import { describe, expect, it } from "vitest";
import { expandAchievementReferenceData } from "@/domain/achievement/reference";
import type { AchievementReferenceText } from "@/domain/models";
import logic from "@/generated/catalog/achievements.json";
import en from "@/generated/catalog/achievements_en.json";
import zh from "@/generated/catalog/achievements_zh.json";

describe("published split achievement data", () => {
  it("joins every title and description in both languages to the same groups", () => {
    const english = expandAchievementReferenceData(
      logic,
      en as AchievementReferenceText
    );
    const chinese = expandAchievementReferenceData(
      logic,
      zh as AchievementReferenceText
    );
    expect(english.categories).toHaveLength(75);
    expect(english.achievements).toHaveLength(1923);
    expect(new Set(english.achievements.map((entry) => entry.id)).size).toBe(
      1923
    );
    expect(
      english.achievements.map(({ id, groupId }) => [id, groupId])
    ).toEqual(chinese.achievements.map(({ id, groupId }) => [id, groupId]));
    expect(
      logic.categories
        .flatMap((category) => category.achievements)
        .filter((group) => group.length === 3)
    ).toHaveLength(151);
    expect(
      english.achievements.every(
        (entry) => entry.name && entry.description && entry.version
      )
    ).toBe(true);
  });

  it("includes the 7.1 definitions in both languages and preserves the legacy exclusion", () => {
    for (const text of [en, zh]) {
      const data = expandAchievementReferenceData(
        logic,
        text as AchievementReferenceText
      );
      const byId = new Map(data.achievements.map((entry) => [entry.id, entry]));
      const addedIds = [
        81732, 82312, 84399, 84400, 84401, 84402, 84403, 84404, 84405, 84406,
      ];
      expect(
        data.achievements.filter((entry) => entry.version === "7.1")
      ).toHaveLength(10);
      for (const id of addedIds) {
        expect(byId.get(id)).toMatchObject({ version: "7.1" });
      }
      expect(byId.has(84517)).toBe(false);
    }
  });

  it("includes all 55 official 7.2 achievements in both languages", () => {
    for (const text of [en, zh]) {
      const data = expandAchievementReferenceData(
        logic,
        text as AchievementReferenceText
      );
      const added = data.achievements.filter(
        (entry) => entry.version === "7.2"
      );
      expect(added).toHaveLength(55);
      expect(added.map((entry) => entry.id)).toEqual(
        expect.arrayContaining([81733, 82313, 84407, 86092, 86118])
      );
      expect(data.categories.map((category) => category.id)).toEqual(
        expect.arrayContaining([73, 74])
      );
    }
  });

  it("includes all fourteen official 7.3 additions in both languages", () => {
    for (const text of [en, zh]) {
      const data = expandAchievementReferenceData(
        logic,
        text as AchievementReferenceText
      );
      const added = data.achievements.filter(
        (entry) => entry.version === "7.3"
      );
      expect(added).toHaveLength(14);
      expect(added.every((entry) => entry.name && entry.description)).toBe(
        true
      );
    }
  });
});
