/**
 * TLS settings for the backend services' database connection.
 *
 * The unit tests always run. The live tests connect to a Postgres server with
 * TLS turned on and run only when these are set:
 *   TEST_TLS_DATABASE_URL  e.g. postgres://postgres@localhost:5432/postgres
 *   TEST_TLS_CA_FILE       the CA that signed that server's certificate
 *   TEST_TLS_WRONG_CA_FILE a different CA (must be rejected)
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { caFromEnv, connectionConfig, createPool } from "./db";

const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
const SUPA = "postgresql://postgres.hyobtcaartaeebuolymo:pw@aws-0-us-west-1.pooler.supabase.com:5432/postgres";

describe("database TLS settings", () => {
  it("refuses a Supabase connection without the CA certificate", () => {
    expect(() => connectionConfig(SUPA, undefined)).toThrow(/CA certificate/);
    expect(() => connectionConfig("postgresql://postgres:pw@db.hyobtcaartaeebuolymo.supabase.co:5432/postgres", undefined)).toThrow(/CA certificate/);
  });

  it("verifies Supabase connections against the provided CA", () => {
    expect(connectionConfig(SUPA, PEM).ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it("ignores SSL options in the URL, so they can't switch verification off", () => {
    for (const q of ["sslmode=no-verify", "sslmode=disable", "ssl=false", "sslmode=require&sslrootcert=/x"]) {
      const cfg = connectionConfig(`${SUPA}?${q}`, PEM);
      expect(cfg.ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
      expect(cfg.connectionString).not.toMatch(/ssl/);
    }
  });

  it("verifies other remote hosts against the public CA store, and leaves local test servers alone", () => {
    expect(connectionConfig("postgres://u:p@db.example.com:5432/x", undefined).ssl).toEqual({ rejectUnauthorized: true });
    expect(connectionConfig("postgres://postgres@localhost:54329/postgres", undefined).ssl).toBe(false);
    expect(connectionConfig("postgres://postgres@localhost:54329/postgres?host=/tmp/pg", undefined).ssl).toBe(false);
  });

  it("rejects a CA that isn't PEM", () => {
    expect(() => connectionConfig(SUPA, "not a certificate")).toThrow(/PEM/);
  });

  it("reads the CA from a file or from escaped text", () => {
    expect(caFromEnv({ DATABASE_SSL_CA: PEM.replace(/\n/g, "\\n") })).toBe(PEM);
    expect(caFromEnv({})).toBeUndefined();
  });
});

const TLS_URL = process.env.TEST_TLS_DATABASE_URL;
describe.skipIf(!TLS_URL)("database TLS against a live server", () => {
  const ca = () => readFileSync(process.env.TEST_TLS_CA_FILE!, "utf8");

  it("connects over TLS when the server's certificate chains to the CA", async () => {
    const db = createPool(`${TLS_URL}?sslmode=disable`, ca()); // the URL's sslmode is ignored
    try {
      const r = await db.query("select ssl from pg_stat_ssl where pid = pg_backend_pid()");
      expect(r.rows[0].ssl).toBe(true);
    } finally {
      await db.end();
    }
  });

  it("refuses a server whose certificate isn't signed by the CA", async () => {
    const db = createPool(TLS_URL, readFileSync(process.env.TEST_TLS_WRONG_CA_FILE!, "utf8"));
    try {
      await expect(db.query("select 1")).rejects.toThrow(/self[- ]signed|unable to verify|certificate/i);
    } finally {
      await db.end();
    }
  });

  it("refuses a hostname the certificate doesn't cover", async () => {
    const u = new URL(TLS_URL!);
    u.hostname = "127.0.0.1"; // same server, but its certificate only names "localhost"
    const db = createPool(u.toString(), ca());
    try {
      await expect(db.query("select 1")).rejects.toThrow(/altnames|hostname|IP/i);
    } finally {
      await db.end();
    }
  });
});
