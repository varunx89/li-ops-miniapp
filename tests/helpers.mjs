import crypto from "node:crypto";

export const TEST_BOT_TOKEN = "999999999:AAFakeTestTokenForUnitTestsOnly_0123456";

export function signInitData(fields, botToken = TEST_BOT_TOKEN) {
  const entries = Object.entries(fields).map(([k, v]) => [k, String(v)]);
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken, "utf8").digest();
  const hash = crypto.createHmac("sha256", secretKey).update(dataCheckString, "utf8").digest("hex");
  const params = new URLSearchParams();
  for (const [k, v] of entries) params.append(k, v);
  params.append("hash", hash);
  return params.toString();
}
