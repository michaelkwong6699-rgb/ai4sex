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
    const pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.DB_POOL_MAX ?? 10),
      // 无服务器环境里函数会被冻结,闲置连接会被数据库断开;短一点的闲置时间能少遇到断线
      idleTimeoutMillis: Number(process.env.DB_IDLE_MS ?? 10_000),
    });
    // 闲置连接被对方断开时 pg 会发 error 事件,不处理会让进程崩溃
    pool.on("error", (e) => console.warn("[db] idle client error:", e.message));
    const db = drizzlePg(pool, { schema });
    // 多个实例同时冷启动时可能同时跑迁移,撞到 "already exists" 就稍等重试
    for (let attempt = 1; ; attempt++) {
      try { await migratePg(db, { migrationsFolder: migrationsDir() }); break; }
      catch (e) {
        const code = (e as { cause?: { code?: string }; code?: string }).cause?.code ?? (e as { code?: string }).code;
        if (attempt >= 3 || (code !== "23505" && code !== "42P07" && code !== "42710")) throw e;
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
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
