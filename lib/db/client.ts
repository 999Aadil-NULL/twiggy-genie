// One shared Drizzle client over Neon's WebSocket Pool driver (MASTER_GUIDE §2).
// We use the Pool (not the HTTP driver) because place_order (§6.4) needs a real
// interactive transaction. Node.js runtime only: never import this from Edge code.
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set (see .env.example).");
}

// Module singleton: one pool per server instance, reused across requests.
// Node 22+ provides a global WebSocket, so no extra package is needed.
export const pool = new Pool({
  connectionString: databaseUrl,
  // Fail fast instead of hanging a request when the network stalls while connecting.
  connectionTimeoutMillis: 10_000,
});

export const db = drizzle({ client: pool, schema });
