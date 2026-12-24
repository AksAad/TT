import { TokenCipher } from "../crypto/token-cipher";
import { Errors } from "@verakis/core";
import { z } from "zod";

type Settings = Record<string, unknown>;
const field = z.string().trim().min(1).max(4096);
const schemas = {
  salesforce: z.object({ instanceUrl: field.regex(/^https:\/\/[a-z0-9.-]+\.my\.salesforce\.com\/?$/i), accessToken: field }),
  hubspot: z.object({ accessToken: field }),
  zendesk: z.object({ subdomain: field.regex(/^[a-z0-9-]+$/i), email: field.email(), apiToken: field }),
  mixpanel: z.object({ projectId: field.regex(/^\d+$/), bookmarkId: field.regex(/^\d+$/), serviceAccount: field.regex(/^[^:]+:.+$/) }),
};

export function validateConnector(id: string, settings: Settings) {
  if (!Object.hasOwn(schemas,id)) throw Errors.validation("Use the Imports tab for CSV files.");
  return schemas[id as keyof typeof schemas].strict().parse(settings.secrets);
}

export function protect(settings: Settings, key: string) {
  if (!/^[a-f0-9]{64}$/i.test(key) || key === "0".repeat(64))
    throw Errors.validation("Configure a private workspace encryption key before connecting.");
  const { ct, iv, tag } = new TokenCipher(key).encrypt(JSON.stringify(settings));
  return { encrypted: { ct: ct.toString("base64"), iv: iv.toString("base64"), tag: tag.toString("base64") } };
}

export function reveal(settings: Settings, key: string): Settings {
  const envelope = z.object({ct:z.string().max(65536), iv:field, tag:field}).parse(settings.encrypted);
  const {ct,iv,tag} = envelope;
  return JSON.parse(new TokenCipher(key).decrypt({
    ct: Buffer.from(ct,"base64"), iv: Buffer.from(iv,"base64"), tag: Buffer.from(tag,"base64")
  }));
}
