import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export type DB = NodePgDatabase<typeof schema>;

// MIGRATIONS_DIR:打包成单文件部署时(例如 Vercel)指定迁移文件夹位置
const migrationsDir = () => process.env.MIGRATIONS_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle");

/**
 * 连接数据库:
 * - 设置了 DATABASE_URL → 连接正式 PostgreSQL
 * - 否则 → 使用内置 PGlite(本地开发免装数据库),数据存在 PGLITE_DIR(默认 ./data/pglite)
 * - dir 传 "memory" → 纯内存(测试用)
 */
export async function connectDb(opts: { url?: string; pgliteDir?: string } = {}): Promise<{ db: DB; close: () => Promise<void> }> {
  const url = opts.url ?? process.env.DATABASE_URL;
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 10) });
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder: migrationsDir() });
    return { db, close: () => pool.end() };
  }
  const dir = opts.pgliteDir ?? process.env.PGLITE_DIR ?? path.resolve(process.cwd(), "../../data/pglite");
  let client: PGlite;
  if (dir === "memory") {
    client = new PGlite();
  } else {
    fs.mkdirSync(dir, { recursive: true });
    client = new PGlite(dir);
  }
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: migrationsDir() });
  return { db: db as unknown as DB, close: () => client.close() };
}

export { schema };
