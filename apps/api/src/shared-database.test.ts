import { describe, expect, it } from "vitest";
import { sharedDatabase } from "./shared-database";
import { randomUUID } from "node:crypto";

describe("shared database connection policy", () => {
  const credential = "postgresql://runtime:" + randomUUID() + "@";
  it("accepts local and certificate-verified database hosts", () => {
    for (const address of ["127.0.0.1/team", "db.example.test/team?sslmode=verify-full"])
      expect(sharedDatabase(credential + address).pathname).toBe("/team");
  });
  it("rejects ambiguous, default and insecure remote connections", () => {
    for (const address of ["localhost/postgres", "db.example.test/team", "db.example.test/team?sslmode=require",
      "db.example.test/team?sslmode=verify-full&sslmode=disable", "localhost/team?host=remote.test"])
      expect(() => sharedDatabase(credential + address)).toThrow();
  });
});
