import { describe, expect, it } from "vitest";
import { TokenCipher } from "./token-cipher";

const KEY = "a".repeat(64);

describe("TokenCipher", () => {
  it("round-trips plaintext through encrypt → decrypt", () => {
    const c = new TokenCipher(KEY);
    const plain = "1//0abc-this-is-a-google-refresh-token";
    const cipher = c.encrypt(plain);
    expect(cipher.ct).toBeInstanceOf(Buffer);
    expect(cipher.iv.length).toBe(12);
    expect(cipher.tag.length).toBe(16);
    expect(c.decrypt(cipher)).toBe(plain);
  });

  it("produces a fresh IV per call (output diverges for identical input)", () => {
    const c = new TokenCipher(KEY);
    const a = c.encrypt("same input");
    const b = c.encrypt("same input");
    expect(a.iv.equals(b.iv)).toBe(false);
    expect(a.ct.equals(b.ct)).toBe(false);
  });

  it("refuses to construct with the wrong key length", () => {
    expect(() => new TokenCipher("too-short")).toThrow();
    expect(() => new TokenCipher("a".repeat(63))).toThrow();
    expect(() => new TokenCipher("")).toThrow();
  });

  it("fails to decrypt with a tampered auth tag", () => {
    const c = new TokenCipher(KEY);
    const cipher = c.encrypt("hello");
    const bad = { ...cipher, tag: Buffer.from(cipher.tag).fill(0) };
    expect(() => c.decrypt(bad)).toThrow();
  });
});
