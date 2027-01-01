import { SwapGuide } from "@/components/teams/SwapGuide";
import { useLanguage } from "@/contexts/LanguageContext";
import type { ArtifactData } from "@/domain/models";
import {
  createDefaultTeamSetupConfig,
  teamCompInputToComp,
} from "@/domain/team/teamDeltas";
import { createArtifactData } from "../../fixtures/index";
import { render, screen } from "../../utils/render";

const comp = teamCompInputToComp({
  id: "test-team",
  name: "Test Team",
  characters: ["hu_tao", "xingqiu", null, null],
  weapons: [null, null, null, null],
  artifacts: [null, null, null, null],
  reactions: [],
});
const first = createArtifactData();
const reordered = createArtifactData({
  id: "art-2",
  substats: { cd: 21, em: 23, cr: 10.5, atk: 35 },
});

function Guide({ second }: { second: ArtifactData }) {
  const { t } = useLanguage();
  return (
    <SwapGuide
      alwaysOpen
      comp={comp}
      setupConfig={createDefaultTeamSetupConfig()}
      characters={["hu_tao", "xingqiu"]}
      equippedArtifactsByChar={{ hu_tao: { flower: first } }}
      optimizedArtifactsByChar={{
        hu_tao: { flower: first },
        xingqiu: { flower: second },
      }}
      accountData={null}
      t={t}
    />
  );
}

it("identifies both wearers when a swap would use two reordered copies", () => {
  const { rerender } = render(<Guide second={reordered} />);
  const warning = screen.getByRole("alert");
  expect(warning).toHaveTextContent("Hu Tao");
  expect(warning).toHaveTextContent("Xingqiu");
  expect(warning).toHaveTextContent(/Flower/i);
  expect(warning).toHaveTextContent(/substat order/i);
  rerender(<Guide second={{ ...reordered, level: 16 }} />);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("leaves distinct stats and same-order copies alone", () => {
  const { rerender } = render(<Guide second={{ ...first, id: "art-3" }} />);
  expect(screen.queryByRole("alert")).toBeNull();
  rerender(
    <Guide
      second={{ ...reordered, substats: { ...reordered.substats, cr: 3.9 } }}
    />
  );
  expect(screen.queryByRole("alert")).toBeNull();
});
