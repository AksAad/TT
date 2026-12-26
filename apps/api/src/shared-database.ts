// Keep pg and the external PostgreSQL tools on the same host, database and TLS policy.
export function sharedDatabase(value: string) {
  const db = new URL(value);
  const allowed = ["sslmode", "sslrootcert"];
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(db.hostname);
  if (!["postgres:", "postgresql:"].includes(db.protocol) || !db.username || !db.password ||
      !db.hostname || db.hash || !/^\/[a-zA-Z0-9_-]+$/.test(db.pathname) ||
      ["/postgres", "/template0", "/template1"].includes(db.pathname) ||
      [...db.searchParams.keys()].some(key => !allowed.includes(key) || db.searchParams.getAll(key).length !== 1) ||
      (!local && db.searchParams.get("sslmode") !== "verify-full")) {
    throw Error("Use a dedicated database with explicit credentials and verified TLS for remote hosts.");
  }
  return db;
}
