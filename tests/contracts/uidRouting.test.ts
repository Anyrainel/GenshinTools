import { expect, it } from "vitest";
import { routeUid } from "../../contracts/uidRouting";

it.each([
  ["100000001", "cn", "cn_gf01"],
  ["200000001", "cn", "cn_gf01"],
  ["300000001", "cn", "cn_gf01"],
  ["500000001", "cn", "cn_qd01"],
  ["600000001", "os", "os_usa"],
  ["700000001", "os", "os_euro"],
  ["800000001", "os", "os_asia"],
  ["1800000001", "os", "os_asia"],
  ["900000001", "os", "os_cht"],
])("routes %s", (uid, region, server) => {
  expect(routeUid(uid)).toEqual({ region, server });
});
it.each(["", "123", "400000001", "1000000000", "800000001x"])(
  "rejects %s",
  (uid) => {
    expect(routeUid(uid)).toBeNull();
  }
);
