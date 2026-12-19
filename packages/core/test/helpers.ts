import { connectDb } from "../src/db/client.js";
import { users } from "../src/db/schema.js";

export async function freshDb() {
  return connectDb({ url: "", pgliteDir: "memory" });
}

export async function makeUser(db: Awaited<ReturnType<typeof freshDb>>["db"], over: Partial<typeof users.$inferInsert> = {}) {
  const [u] = await db.insert(users).values({ source: "web", email: `u${Math.random()}@t.io`, ...over }).returning();
  return u!;
}
