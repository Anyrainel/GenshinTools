const SERVER_BY_UID_PREFIX = {
  "1": "cn_gf01",
  "2": "cn_gf01",
  "3": "cn_gf01",
  "5": "cn_qd01",
  "6": "os_usa",
  "7": "os_euro",
  "8": "os_asia",
  "18": "os_asia",
  "9": "os_cht",
} as const;
export function isUid(value: unknown): value is string {
  return typeof value === "string" && /^\d{9,10}$/.test(value);
}
export function routeUid(uid: string) {
  if (!isUid(uid)) return null;
  const prefix = uid.slice(0, -8);
  const server =
    SERVER_BY_UID_PREFIX[prefix as keyof typeof SERVER_BY_UID_PREFIX];
  if (!server) return null;
  const region: "cn" | "os" = server.startsWith("cn_") ? "cn" : "os";
  return { region, server };
}
