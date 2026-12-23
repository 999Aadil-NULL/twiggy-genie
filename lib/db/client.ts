// One shared Drizzle client over Neon's WebSocket Pool driver (MASTER_GUIDE §2).
// We use the Pool (not the HTTP driver) because place_order (§6.4) needs a real
// interactive transaction. Node.js runtime only: never import this from Edge code.
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

function connect() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set (see .env.example).");
  }
  // Node 22+ provides a global WebSocket, so no extra package is needed.
  const pool = new Pool({
    connectionString: databaseUrl,
    // Fail fast instead of hanging a request when the network stalls while connecting.
    connectionTimeoutMillis: 10_000,
  });
  return { pool, db: drizzle({ client: pool, schema }) };
}

// Created on first use, not at import: code that never queries (unit tests, the
// build) needs no DATABASE_URL. One pool per server instance, reused across requests.
let connection: ReturnType<typeof connect> | null = null;

export function getDb() {
  connection ??= connect();
  return connection.db;
}

export type Db = ReturnType<typeof getDb>;
// The `tx` handed to a db.transaction(...) callback.
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
// Code that works both inside and outside a transaction takes either.
export type Queryable = Db | Tx;

// Closes the pool so scripts and test files can exit.
export async function closeDb(): Promise<void> {
  if (connection) {
    await connection.pool.end();
    connection = null;
  }
}
