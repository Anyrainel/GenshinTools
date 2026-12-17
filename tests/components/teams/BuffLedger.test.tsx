import "@/providers/reference/statLoaders";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { BuffLedger } from "@/components/teams/BuffLedger";
import { PartBuffDialog } from "@/components/teams/PartBuffDialog";
import { useLanguage } from "@/contexts/LanguageContext";
import { DEFAULT_CALC_CONTEXT as ctx } from "@/domain/combat/damage/constants";
import { singleFormulaCombo } from "@/domain/combat/damage/core/combo";
import {
  buildBuffOverrides,
  calcComboResults,
  extractComboOverrides,
} from "@/domain/combat/damage/core/comboBuffOverrides";
import { buildBuffApplicability } from "@/domain/combat/damage/core/statBuff";
import { TeamBuild } from "@/domain/combat/damage/core/teamBuild";
import type { ComboFormula } from "@/domain/combat/damage/types";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";
import { fmtStat } from "@/domain/team/displayFormatter";
import { useBuffOverrideStore } from "@/stores/useBuffOverrideStore";
import { emptySheets, mkConfig } from "../../fixtures/optimizerHelpers";
import { act, fireEvent, render, screen, within } from "../../utils/render";

beforeAll(async () => {
  await Promise.all([
    characterStatsResource.preload(),
    weaponStatsResource.preload(),
  ]);
});
afterEach(() => act(() => useBuffOverrideStore.getState().clear()));

const kaeya = mkConfig({ charId: "kaeya", weaponId: "favonius_sword" });
const qiqi = mkConfig({ charId: "qiqi", weaponId: "favonius_sword" });
const danica = mkConfig({ charId: "danica", weaponId: "favonius_greatsword" });
const barbara = mkConfig({ charId: "barbara", weaponId: "favonius_codex" });
const skill = singleFormulaCombo("kaeya", "kaeya-skill");

function Ledger({
  team,
  combo = skill,
}: {
  team: TeamBuild;
  combo?: ComboFormula;
}) {
  const { t } = useLanguage();
  const characters = team.teamMeta.characters;
  const sheets = emptySheets(...characters);
  const stored = useBuffOverrideStore((state) => state.comboOverrides);
  const overrides = buildBuffOverrides(
    combo.lines,
    team,
    sheets,
    ctx,
    extractComboOverrides(stored, combo.id)
  );
  const result = calcComboResults(team, combo, sheets, ctx, overrides)!;
  const formulas = Object.entries(result.partsByFormula).map(
    ([formulaKey, parts]) => {
      const [charId, formulaId] = formulaKey.split(".");
      return {
        formulaKey,
        parts,
        comboKey: `combo:${combo.id}:${formulaKey}`,
        comboCount: combo.lines
          .filter((line) => line.formulaId === formulaId)
          .reduce((sum, line) => sum + line.count, 0),
        buffApplicability: buildBuffApplicability(
          team.resolveFormulaBuffs(charId, formulaId, sheets, ctx)
        ),
      };
    }
  );
  return (
    <>
      {formulas.length === 1 && (
        <PartBuffDialog {...formulas[0]} buffs={result.buffs} t={t} />
      )}
      <BuffLedger
        buffs={result.buffs}
        characters={characters}
        formulas={formulas}
        t={t}
      />
      {result.lineDamages?.map(({ total }, i) => (
        <output key={i}>{total}</output>
      ))}
    </>
  );
}

function expandLedger() {
  fireEvent.click(
    screen.getByRole("button", {
      name: /Buffs & Effects Ledger|Buff 效果明细表/,
    })
  );
}

function openCryo() {
  expandLedger();
  const chip = screen.getByRole("group", { name: /Shattering Ice|粉碎之冰/ });
  expect(within(chip).getByText(/15(\.0)?%/)).toBeInTheDocument();
  fireEvent.click(
    within(chip).getByRole("button", { name: /Buff Activation|增益激活/ })
  );
  return within(screen.getByRole("dialog"));
}

describe("Team Analysis buff ledger", () => {
  it("switches the eligible team's single skill off and back on in the live override store", () => {
    const team = new TeamBuild([kaeya, qiqi, danica, barbara], {
      danica: "battle",
    });
    const { container } = render(<Ledger team={team} />);
    const damage = () => Number(container.querySelector("output")!.textContent);
    const full = damage();
    const dialog = openCryo();
    const toggle = dialog.getByRole("switch");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    const key = team.buffLedger.allBuffs.find(
      ({ buff }) => buff.source.id === "cryo"
    )!.buffKey;
    expect(
      useBuffOverrideStore
        .getState()
        .getComboActivation("combo:__single__:kaeya.kaeya-skill")?.[key]
    ).toEqual({ 0: 0 });
    expect(damage()).toBeLessThan(full);
    fireEvent.click(toggle);
    expect(damage()).toBeCloseTo(full);
  });

  it("shares the slider across repeated casts and toggles all characters without losing the controls", () => {
    const team = new TeamBuild([kaeya, qiqi, danica, barbara], {
      danica: "defense",
    });
    const combo = {
      ...skill,
      id: "rotation",
      lines: [
        skill.lines[0],
        { charId: "danica", formulaId: "danica-skill", count: 1 },
        { ...skill.lines[0], count: 2 },
      ],
    };
    const { container } = render(<Ledger team={team} combo={combo} />);
    const lines = () =>
      Array.from(container.querySelectorAll("output"), (el) =>
        Number(el.textContent)
      );
    const full = lines();
    const dialog = openCryo();
    const slider = dialog.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuemax", "3");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    const partial = lines();
    expect(partial[0]).toBe(full[0]);
    expect(partial[1]).toBe(full[1]);
    expect(partial[2]).toBeLessThan(full[2]);
    fireEvent.click(dialog.getByRole("button", { name: /Danica|达妮卡/i }));
    fireEvent.click(dialog.getByRole("switch"));
    expect(lines()[1]).toBeLessThan(full[1]);
    expect(lines()[2]).toBe(partial[2]);
    fireEvent.click(
      dialog.getByRole("button", { name: /Disable All|全部关闭/ })
    );
    const off = lines();
    expect(off[0]).toBeLessThan(full[0]);
    expect(off[2]).toBeCloseTo(2 * off[0]);
    expect(partial[2]).toBeCloseTo(full[0] + off[0]);
    fireEvent.click(
      dialog.getByRole("button", { name: /Enable All|全部开启/ })
    );
    expect(useBuffOverrideStore.getState().comboOverrides).toEqual({});
    expect(lines()).toEqual(full);
  });

  it("shows unconditional resonance without a switch and omits Cryo on a one-Cryo team", () => {
    const team = new TeamBuild([
      kaeya,
      barbara,
      mkConfig({ charId: "bennett", weaponId: "favonius_sword" }),
      mkConfig({ charId: "diluc", weaponId: "favonius_greatsword" }),
    ]);
    render(<Ledger team={team} />);
    expandLedger();
    expect(screen.queryByText(/Shattering Ice|粉碎之冰/)).toBeNull();
    const pyro = screen.getByRole("group", { name: /Fervent Flames|热诚之火/ });
    expect(within(pyro).queryByRole("button")).toBeNull();
  });

  it("offers only conditional resonance in the formula part dialog", () => {
    const team = new TeamBuild([
      kaeya,
      qiqi,
      mkConfig({ charId: "bennett", weaponId: "favonius_sword" }),
      mkConfig({ charId: "diluc", weaponId: "favonius_greatsword" }),
    ]);
    render(<Ledger team={team} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Buff Activation|增益激活/ })
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Shattering Ice|粉碎之冰/)).toBeInTheDocument();
    expect(dialog.queryByText(/Fervent Flames|热诚之火/)).toBeNull();
  });

  it.each([
    { form: "defense", radiance: true, grantsAtk: true },
    { form: "battle", radiance: true, grantsAtk: false },
    { form: "defense", radiance: false, grantsAtk: false },
    { form: "battle", radiance: false, grantsAtk: false },
  ])(
    "Danica's Burst team ATK in $form form with Radiance $radiance",
    ({ form, radiance, grantsAtk }) => {
      const team = new TeamBuild(
        radiance ? [kaeya, qiqi, danica, barbara] : [danica, barbara],
        { danica: form }
      );
      expect(team.teamMeta.getRadianceState("danica")).toBe(
        radiance ? "stellarConduct" : null
      );
      const combo = singleFormulaCombo("danica", "danica-skill");
      const sheets = emptySheets(...team.teamMeta.characters);
      const atk = team
        .resolveFormulaBuffs("danica", "danica-skill", sheets, ctx)
        .find(
          (b) =>
            b.providerCharId === "danica" &&
            b.source.origin === "Q" &&
            b.target.receiver === "team"
        );
      render(<Ledger team={team} combo={combo} />);
      expandLedger();
      if (grantsAtk) {
        expect(atk?.active).toBe(true);
        expect(atk?.source.triggers).toContain("Q");
        const amount = atk!.dynamicEntries.find(
          (entry) => entry.key === "atk"
        )!.value;
        expect(amount).toBeGreaterThan(0);
        expect(
          screen.getByText(fmtStat("atk", amount, true))
        ).toBeInTheDocument();
        const stats = team.getTeamStats(sheets, "kaeya", ctx);
        const without = team.getTeamStatsExcluding(
          sheets,
          "kaeya",
          ctx,
          new Set([atk!.buffKey])
        );
        expect(
          stats.kaeya.get("atk", null) - without.kaeya.get("atk", null)
        ).toBeCloseTo(amount);
      } else {
        expect(atk).toBeUndefined();
        expect(screen.queryByText("Q")).toBeNull();
      }
    }
  );
});
