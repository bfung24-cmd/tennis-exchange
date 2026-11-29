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
import { caFromEnv, connectionConfig, createPool, describeCa, normalizePem } from "./db";

const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
const REAL_CA = [
  "-----BEGIN CERTIFICATE-----",
  "MIIBjjCCATWgAwIBAgIUPGFJMS4/kHkC3UXqDqkpJavkrk8wCgYIKoZIzj0EAwIw",
  "HDEaMBgGA1UEAwwRQ291cnRzaWRlIFRlc3QgQ0EwIBcNMjYxMTI5MTkwMDQwWhgP",
  "MjEyNjExMDUxOTAwNDBaMBwxGjAYBgNVBAMMEUNvdXJ0c2lkZSBUZXN0IENBMFkw",
  "EwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEYDn2tscdBewUiygVLnnsNCdw3ZudWpKI",
  "ow5zFyCZWxYjFLbzMKa0CslTAg01Igl65dr8FTs9oADCQU08OuXzLqNTMFEwHQYD",
  "VR0OBBYEFH+g0fzmn7q4EIt8FBRRI8hIKiM0MB8GA1UdIwQYMBaAFH+g0fzmn7q4",
  "EIt8FBRRI8hIKiM0MA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDRwAwRAIg",
  "DXltVix+6pPbqp4C0PthPdMhn1QRSUoaRooB3zG6L1QCIAQuoXP1HDS5AxGycr6y",
  "h+YFKQWbGI04TGcC4QiApw8q",
  "-----END CERTIFICATE-----",
].join("\n") + "\n"; // throwaway self-signed test CA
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

  it("repairs a certificate whose line breaks were lost when pasted into a dashboard", () => {
    const flattened = `"${REAL_CA.trim().replace(/\n/g, " ")}"`; // spaces instead of newlines, wrapped in quotes
    expect(normalizePem(flattened)).toBe(REAL_CA);
    expect(normalizePem(REAL_CA.replace(/\n/g, "\\n"))).toBe(REAL_CA); // literal \n
    expect(connectionConfig(SUPA, flattened).ssl).toEqual({ ca: REAL_CA, rejectUnauthorized: true });
  });

  it("names the CA in use, and refuses one that can't be read", () => {
    expect(describeCa(REAL_CA)[0]).toMatch(/CN=Courtside Test CA/);
    expect(() => describeCa(PEM)).toThrow(/can't be read/);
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
