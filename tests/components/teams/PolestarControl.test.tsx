import { describe, expect, it, vi } from "vitest";
import { StellarDirectCoeffInput } from "@/components/teams/GeneratorControls";
import { useLanguage } from "@/contexts/LanguageContext";
import { TeamMeta } from "@/domain/combat/damage/core/teamMeta";
import { characterStatsResource } from "@/domain/reference/stats";
import { fireEvent, render, screen } from "../../utils/render";

await characterStatsResource.preload();

describe("Polestar application control", () => {
  it.each([
    [["danica", "kaeya"], 1, "1 (×1.45)"],
    [["danica", "anastasya"], 1, "1+1 (×1.50)"],
    [["mitya", "anastasya"], 11, "11+1 (×2.00)"],
    [["danica", "anastasya"], 12, "12 (×2.00)"],
  ] as const)(
    "shows the effective multiplier for %j at %i applications",
    (team, hits, display) => {
      const onChange = vi.fn();
      function Control() {
        const { t } = useLanguage();
        return (
          <StellarDirectCoeffInput
            enhanced={new TeamMeta([...team]).hasEnhancedPolestarField()}
            stellarAttachHits={hits}
            onStellarAttachHitsChange={onChange}
            t={t}
          />
        );
      }
      render(<Control />);
      expect(screen.getByText(display)).toBeInTheDocument();
      const slider = screen.getByRole("slider");
      expect(slider).toHaveAttribute("aria-valuenow", String(hits));
      fireEvent.keyDown(slider, {
        key: hits === 12 ? "ArrowLeft" : "ArrowRight",
      });
      expect(onChange).toHaveBeenCalledWith(hits === 12 ? 11 : hits + 1);
    }
  );
});
