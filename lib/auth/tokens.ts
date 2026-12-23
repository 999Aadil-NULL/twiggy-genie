// MCP bearer tokens (MASTER_GUIDE §2, §5): "tg_" + 32 random bytes (base64url).
// Only the SHA-256 hash is stored, so a database leak does not leak usable tokens.
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client";
import { apiTokens } from "../db/schema";

export const TOKEN_PREFIX = "tg_";

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Returns the plaintext token. This is the only time it exists; callers show it once.
export async function mintToken(userId: string, label: string | null) {
  const token = generateToken();
  const [row] = await getDb()
    .insert(apiTokens)
    .values({ userId, tokenHash: hashToken(token), label })
    .returning({ id: apiTokens.id, label: apiTokens.label, createdAt: apiTokens.createdAt });
  return { id: row.id, token, label: row.label, created_at: row.createdAt };
}

// Lists the user's own tokens. Never returns hashes.
export async function listTokens(userId: string) {
  const rows = await getDb()
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt));
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    created_at: r.createdAt,
    last_used_at: r.lastUsedAt,
    revoked_at: r.revokedAt,
  }));
}

// Revokes one of the user's own tokens. Returns false if no such token belongs to them,
// so another user's token id looks exactly like a missing one.
export async function revokeToken(userId: string, tokenId: string): Promise<boolean> {
  const revoked = await getDb()
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)),
    )
    .returning({ id: apiTokens.id });
  return revoked.length > 0;
}

// Bearer token → user id, or null if unknown or revoked.
export async function resolveToken(token: string): Promise<string | null> {
  // Cheap reject: anything without our prefix can't be one of our tokens.
  if (!token.startsWith(TOKEN_PREFIX)) return null;

  const [row] = await getDb()
    .update(apiTokens)
    .set({ lastUsedAt: new Date() })
    // Revoked tokens never match, so they stop working immediately.
    .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt)))
    .returning({ userId: apiTokens.userId });
  return row?.userId ?? null;
}
