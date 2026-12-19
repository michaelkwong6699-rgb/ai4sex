import { describe, it, expect } from "vitest";
import { genInviteCode, INVITE_CODE_RE } from "../src/affiliate.js";

describe("邀请码", () => {
  it("8 位大写字母 + 数字,两种都有,不含容易看错的 0 / O / 1 / I", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = genInviteCode();
      expect(c).toMatch(/^[A-Z0-9]{8}$/);
      expect(c).toMatch(/[A-Z]/);
      expect(c).toMatch(/\d/);
      expect(c).not.toMatch(/[0O1I]/);
      seen.add(c);
    }
    expect(seen.size).toBeGreaterThan(1990); // 基本不重复
  });
  it("老用户的 7 位码仍然有效", () => {
    expect(INVITE_CODE_RE.test("AB3CD4E")).toBe(true);
    expect(INVITE_CODE_RE.test(genInviteCode())).toBe(true);
    expect(INVITE_CODE_RE.test("ab-12")).toBe(false);
  });
});
