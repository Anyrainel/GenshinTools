import { describe, expect, it } from "vitest";
import { convertEnkaToGOOD } from "@/providers/enka/enkaFetcher";
import { convertHoyolabToGOOD } from "@/providers/hoyolab/hoyolabFetcher";
import { toGOODArtifact } from "@/providers/scanner/companion/instructions";
import {
  convertGOODToAccountData,
  type GOODData,
} from "@/providers/scanner/formats/goodConversion";

function expectEquippedFlower(
  good: GOODData,
  owner: string,
  setId: string,
  goodKey: string
) {
  const imported = convertGOODToAccountData(good);
  expect(imported.warnings).toEqual([]);
  const character = imported.data.characters[0];
  expect(character.key).toBe(owner.toLowerCase());
  expect(character.artifacts.flower?.setKey).toBe(setId);

  const wire = toGOODArtifact(character.artifacts.flower!, character.key);
  expect(wire).toMatchObject({ location: owner, setKey: goodKey });
  const reimported = convertGOODToAccountData({ ...good, artifacts: [wire] });
  expect(reimported.warnings).toEqual([]);
  expect(reimported.data.characters[0].artifacts.flower?.setKey).toBe(setId);
}

describe("released artifact sets with stable numeric IDs", () => {
  it("preserves an Enka set through account import and scanner export", async () => {
    const { data, warnings } = await convertEnkaToGOOD({
      playerInfo: { nickname: "Test", level: 60 },
      avatarInfoList: [
        {
          avatarId: 10000149,
          propMap: { "4001": { ival: "90" } },
          equipList: [
            {
              itemId: 49543,
              reliquary: {
                level: 1,
                mainPropId: 14001,
                appendPropIdList: [501204, 501224, 501064],
              },
              flat: {
                itemType: "ITEM_RELIQUARY",
                icon: "UI_RelicIcon_15049_4",
                nameTextMapHash: "123456",
                rankLevel: 5,
                equipType: "EQUIP_BRACER",
                reliquarySubstats: [
                  { appendPropId: 501204, statValue: 3.9 },
                  { appendPropId: 501224, statValue: 7.8 },
                  { appendPropId: 501064, statValue: 5.8 },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(warnings).toEqual([]);
    expectEquippedFlower(data, "Anastasya", "artifact_15049", "EpochalAdvent");
  });

  it("preserves a HoYoLAB set through account import and scanner export", () => {
    const { data, warnings } = convertHoyolabToGOOD({
      uid: "800000000",
      region: "os",
      server: "os_asia",
      characters: [
        {
          base: {
            id: 10000147,
            name: "Danica",
            element: "Electro",
            level: 90,
            rarity: 5,
            actived_constellation_num: 0,
          },
          weapon: {
            id: 12517,
            name: "Torrents of Spring",
            type: 11,
            rarity: 5,
            level: 90,
            promote_level: 6,
            affix_level: 1,
          },
          skills: [],
          relics: [
            {
              id: 50543,
              name: "Flower",
              pos: 1,
              rarity: 5,
              level: 0,
              set: { id: 15050, name: "Empyrean Sojourn" },
              main_property: { property_type: 2, value: "717", times: 0 },
              sub_property_list: [
                { property_type: 20, value: "3.9%", times: 0 },
                { property_type: 22, value: "7.8%", times: 0 },
                { property_type: 6, value: "5.8%", times: 0 },
              ],
            },
          ],
        },
      ],
    });
    expect(warnings).toEqual([]);
    expectEquippedFlower(data, "Danica", "artifact_15050", "EmpyreanSojourn");
  });
});
