// One shared Drizzle client over Neon's HTTP driver.
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set (see .env.example).");
}

export const db = drizzle({ client: neon(databaseUrl), schema });
