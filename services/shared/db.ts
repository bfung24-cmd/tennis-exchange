/**
 * Postgres access for the backend services (engine, simulator, seed).
 *
 * Connect with a privileged role (Supabase: the `postgres` user or another
 * role with BYPASSRLS) over a SESSION connection: the direct connection
 * (port 5432) or Supavisor in session mode. The transaction-mode pooler
 * (port 6543) cannot hold the engine's advisory lock or LISTEN.
 *
 * TLS: remote connections are always encrypted AND verified (certificate chain
 * and hostname). Supabase signs its database certificates with its own CA, so
 * give the services that CA certificate (Dashboard → Database settings → SSL
 * configuration → Download certificate) through one of:
 *
 *   DATABASE_SSL_CA_FILE=/path/to/prod-ca-2021.crt
 *   DATABASE_SSL_CA="-----BEGIN CERTIFICATE-----\n…"   (PEM text; "\n" escapes allowed)
 *
 * The CA certificate is public, not a secret. SSL options inside DATABASE_URL
 * (sslmode, sslrootcert, …) are ignored, so a pasted "?sslmode=no-verify" can't
 * quietly switch verification off.
 */
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ConnectionOptions } from "node:tls";
import pg from "pg";

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

const SSL_URL_PARAMS = ["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "sslpassword", "uselibpqcompat"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", ""]);

/** Read the CA certificate from DATABASE_SSL_CA_FILE or DATABASE_SSL_CA. */
export function caFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  if (env.DATABASE_SSL_CA_FILE) return readFileSync(env.DATABASE_SSL_CA_FILE, "utf8");
  if (env.DATABASE_SSL_CA) return env.DATABASE_SSL_CA.replace(/\\n/g, "\n");
  return undefined;
}

/**
 * Rebuild PEM certificates from text that may have been mangled when pasted
 * into a hosting dashboard: line breaks turned into spaces, literal "\n",
 * surrounding quotes. Without this, Node silently ignores an unreadable CA and
 * the connection fails with "self-signed certificate in certificate chain".
 */
export function normalizePem(text: string): string {
  const blocks = [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)];
  if (blocks.length === 0) return text;
  return blocks
    .map((b) => {
      const body = b[1].replace(/\\n/g, "").replace(/\s+/g, "");
      return `-----BEGIN CERTIFICATE-----\n${(body.match(/.{1,64}/g) ?? []).join("\n")}\n-----END CERTIFICATE-----\n`;
    })
    .join("");
}

/** Subject and expiry of each certificate in a PEM bundle; throws if one can't be read. */
export function describeCa(pem: string): string[] {
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  return blocks.map((b) => {
    try {
      const c = new X509Certificate(b);
      return `${c.subject.replace(/\n/g, ", ")} (valid to ${c.validTo}, sha256 ${c.fingerprint256.slice(0, 23)}…)`;
    } catch {
      throw new Error(
        "The database CA certificate can't be read. Paste the whole downloaded .crt file into DATABASE_SSL_CA, " +
          "from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----, or point DATABASE_SSL_CA_FILE at the file.",
      );
    }
  });
}

/**
 * Decide the connection's TLS settings.
 *  - A CA was provided: TLS, verified against that CA (any host, including local test servers).
 *  - Supabase host without a CA: refuse to start, with instructions.
 *  - Other remote host without a CA: TLS, verified against Node's public CA store.
 *  - Local host or Unix socket without a CA: no TLS (local development and tests).
 */
export function connectionConfig(connectionString: string, ca: string | undefined): pg.PoolConfig {
  const url = new URL(connectionString);
  for (const p of SSL_URL_PARAMS) url.searchParams.delete(p);
  const socket = url.searchParams.get("host")?.startsWith("/") ?? false;
  const host = url.hostname.toLowerCase();
  const isSupabase = /(^|\.)supabase\.(co|com)$/.test(host);

  let ssl: ConnectionOptions | false;
  if (ca) {
    if (!ca.includes("BEGIN CERTIFICATE")) throw new Error("The database CA certificate is not in PEM format (expected -----BEGIN CERTIFICATE-----).");
    ssl = { ca: normalizePem(ca), rejectUnauthorized: true };
  } else if (isSupabase) {
    throw new Error(
      "Supabase connections need the project's CA certificate to verify the server. Download it from Database settings → " +
        "SSL configuration, then set DATABASE_SSL_CA_FILE to its path or DATABASE_SSL_CA to its contents.",
    );
  } else if (socket || LOCAL_HOSTS.has(host)) {
    ssl = false;
  } else {
    ssl = { rejectUnauthorized: true };
  }
  return { connectionString: url.toString(), ssl };
}

export function createPool(connectionString = process.env.DATABASE_URL, ca = caFromEnv()): Db {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const config = connectionConfig(connectionString, ca);
  const host = new URL(connectionString).hostname;
  if (config.ssl && typeof config.ssl === "object" && config.ssl.ca) {
    // Log which CA is in use (public information) so a TLS failure is easy to diagnose.
    const cas = describeCa(String(config.ssl.ca));
    console.log(JSON.stringify({ msg: "database TLS: verifying the server against the provided CA", host, ca: cas }));
  }
  return new pg.Pool({ ...config, max: 4 });
}

export async function withTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Multi-row INSERT … ON CONFLICT DO UPDATE. Rows are arrays aligned with `columns`. */
export async function upsert(
  tx: Tx,
  table: string,
  columns: string[],
  rows: unknown[][],
  conflict: string[],
  update: string[] = columns.filter((c) => !conflict.includes(c)),
): Promise<void> {
  if (rows.length === 0) return;
  const chunk = Math.max(1, Math.floor(60000 / columns.length));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const values: unknown[] = [];
    const tuples = part.map((r) => `(${r.map((v) => (values.push(v), `$${values.length}`)).join(",")})`);
    const set = update.length ? `do update set ${update.map((c) => `${c} = excluded.${c}`).join(", ")}` : "do nothing";
    await tx.query(`insert into ${table} (${columns.join(",")}) values ${tuples.join(",")} on conflict (${conflict.join(",")}) ${set}`, values);
  }
}

export async function insertMany(tx: Tx, table: string, columns: string[], rows: unknown[][]): Promise<void> {
  if (rows.length === 0) return;
  const chunk = Math.max(1, Math.floor(60000 / columns.length));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const values: unknown[] = [];
    const tuples = part.map((r) => `(${r.map((v) => (values.push(v), `$${values.length}`)).join(",")})`);
    await tx.query(`insert into ${table} (${columns.join(",")}) values ${tuples.join(",")}`, values);
  }
}

export const ts = (ms: number | undefined | null) => (ms === undefined || ms === null ? null : new Date(ms));
