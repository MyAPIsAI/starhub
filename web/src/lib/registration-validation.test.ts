import { describe, expect, it } from "vitest";
import {
  registrationCopy,
  registrationServerField,
  validateRegistration,
} from "./registration-validation";

describe("registration validation agrees with the server policy", () => {
  it("accepts two-character and 24-character usernames and trims surrounding whitespace", () => {
    for (const username of [" ab ", "a".repeat(24), "A_1.-"])
      expect(
        validateRegistration(username, "UniquePass93", "UniquePass93"),
      ).toEqual({});
  });

  it.each(["", "a", "a".repeat(25), "bad name", "用户名", "a/b"])(
    "rejects an invalid username: %s",
    (username) => {
      expect(
        validateRegistration(username, "UniquePass93", "UniquePass93").username,
      ).toBe("username");
    },
  );

  it.each([
    "123456",
    "abcdefghi",
    "123456789",
    "A1" + "x".repeat(63),
    "A1" + "中".repeat(21),
  ])("rejects passwords outside the byte or character rules", (password) => {
    expect(validateRegistration("user", password, password).password).toBe(
      "password",
    );
  });

  it("accepts the byte boundaries and does not trim passwords", () => {
    for (const password of [
      "Unique93",
      "中中A1",
      "A1" + "x".repeat(62),
      "A1" + "中".repeat(20),
      " A1pass ",
    ])
      expect(validateRegistration("user", password, password)).toEqual({});
  });

  it.each([
    "Admin123",
    "PASSWORD1",
    "abc12345",
    "qwerty12",
    "abcd1234",
    "test1234",
    "letmein1",
    "welcome1",
    "monkey12",
  ])("rejects common weak passwords case-insensitively: %s", (password) => {
    expect(validateRegistration("user", password, password).password).toBe(
      "weak",
    );
  });

  it("requires a matching confirmation", () => {
    for (const confirm of ["", "uniquepass93", "UniquePass93 "])
      expect(
        validateRegistration("user", "UniquePass93", confirm).confirm,
      ).toBe("confirm");
  });

  it("maps known server errors without confusing a regional conflict with a duplicate username", () => {
    expect(
      registrationServerField(
        400,
        "password must be 8-64 characters with at least one letter and one digit",
      ),
    ).toEqual({ password: "password" });
    expect(
      registrationServerField(
        400,
        "username must be 2-24 characters of letters, digits, '_', '-', '.'",
      ),
    ).toEqual({ username: "username" });
    expect(registrationServerField(409, "username already exists")).toEqual({
      username: "taken",
    });
    expect(
      registrationServerField(
        409,
        "regional registration policy changed; reload and confirm the current terms",
      ),
    ).toBeNull();
    expect(
      registrationServerField(500, "internal database failure"),
    ).toBeNull();
  });

  it.each(["zh", "en", "ar", "ko"] as const)(
    "provides all field messages in %s",
    (language) => {
      expect(Object.values(registrationCopy(language)).every(Boolean)).toBe(
        true,
      );
    },
  );
});
