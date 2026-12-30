import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ArtifactDataContent } from "@/components/shared/ArtifactDataHoverCard";
import type { ArtifactData } from "@/domain/models";

vi.mock("@/contexts/LanguageContext", () => ({
  useLanguage: () => {
    const label = (key: string) => key;
    return {
      t: {
        ui: label,
        statShort: label,
        statMin: label,
        slot: label,
        artifact: label,
      },
    };
  },
}));

const artifact: ArtifactData = {
  id: "sample",
  setKey: "test",
  slotKey: "flower",
  level: 20,
  rarity: 5,
  mainStatKey: "hp",
  lock: false,
  substats: { cr: 10.1, cd: 7.8, atk: 35, em: 21 },
  initialValues: { cr: 3.9, cd: 7.8, atk: 16 },
  substatRollCounts: { cr: 3, cd: 1 },
};

describe("artifact upgrade totals", () => {
  it("keeps previews and artifacts without initial values unchanged", () => {
    const { rerender } = render(
      <ArtifactDataContent artifact={artifact} slot="flower" />
    );
    expect(screen.getByText("(3.9%)")).toBeTruthy();
    expect(screen.queryByText("accountData.rollGain")).toBeNull();
    rerender(
      <ArtifactDataContent
        artifact={{ ...artifact, initialValues: undefined }}
        slot="flower"
        showUpgrades
      />
    );
    expect(screen.queryByText("accountData.rollGain")).toBeNull();
  });
  it("subtracts the initial roll and never estimates missing counts", () => {
    render(
      <ArtifactDataContent artifact={artifact} slot="flower" showUpgrades />
    );
    expect(screen.getByText("+6.2%").nextElementSibling?.textContent).toBe("2");
    expect(screen.getByText("+19").nextElementSibling?.textContent).toBe("—");
    expect(
      screen.getByText("7.8%", { selector: "span.text-muted-foreground" })
        .nextElementSibling?.textContent
    ).toBe("0");
    expect(
      screen.getByText("em").parentElement?.parentElement?.textContent
    ).toContain("———");
  });
});
