import pg from 'pg';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

const { Pool } = pg;
// أرقام NUMERIC/BIGINT تُعاد كأرقام JavaScript عند كونها آمنة، تجنّباً لتفاوت الأنواع في الواجهة.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

let pool: pg.Pool | null = null;

/** Strict mode must own every SSL option: pg URL parameters otherwise override `ssl`. */
export function databaseConnectionOptions(connectionString: string, mode: 'default' | 'supabase-verify-full'): pg.PoolConfig {
  if (mode === 'default') return { connectionString };
  let url: URL;
  try { url = new URL(connectionString); } catch { throw new Error('Invalid DATABASE_URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) {
    throw new Error('Strict database TLS requires a PostgreSQL URL with a hostname');
  }
  // Reject rather than silently accept a request to weaken or override TLS.
  const forbidden = new Set(['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslpassword', 'uselibpqcompat', 'host', 'hostaddr']);
  for (const [key] of url.searchParams) {
    if (forbidden.has(key.toLowerCase())) throw new Error('DATABASE_URL contains a conflicting TLS or host parameter');
  }
  const ca = readFileSync(fileURLToPath(new URL('./certs/supabase-prod-ca-2021.crt', import.meta.url)), 'utf8');
  return { connectionString, ssl: { ca, rejectUnauthorized: true } };
}

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({
      // يُقرأ الرابط من process.env وقت إنشاء المجمع (وليس وقت استيراد الوحدة)،
      // حتى تلتقط الاختبارات قاعدة البيانات المؤقتة التي تُشغّلها في before().
      ...databaseConnectionOptions(process.env.DATABASE_URL ?? env.DATABASE_URL, env.DB_TLS_MODE),
      max: env.DB_POOL_MAX,
      connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS,
      idleTimeoutMillis: 30_000,
      application_name: 'tg-api',
    });
    pool.on('error', (err) => {
      logger.error({ err: err.message }, 'خطأ في اتصال خامل بقاعدة البيانات');
    });
  }
  return pool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params as never[]);
}

/** تنفيذ مجموعة عمليات داخل معاملة واحدة؛ تُلغى كاملة عند أي خطأ. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    try {
      await client.query('rollback');
    } catch {
      /* الاتصال تالف؛ يُعاد إلى المجمع ويُستبدل */
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabase(): Promise<void> {
  await query('select 1');
}

/**
 * إغلاق المجمع — **آمن ضد التكرار (idempotent)**.
 *
 * سبب الإصلاح: `shutdown` قد يُستدعى أكثر من مرة (إشارة من لوحة الاستضافة + إشارة
 * ثانية بعدها، أو SIGINT ثم SIGTERM). الاستدعاء الثاني كان يجد `pool` غير معدوم بعد
 * فيُنفّذ `end()` مرة أخرى، فترفع `pg` الخطأ `Called end on pool more than once`
 * كوعد مرفوض غير معالج عند الإغلاق.
 *
 * الحل: يُخزَّن وعد الإغلاق الأول ويُعاد لكل مستدعٍ لاحق، ويُصفَّر `pool` قبل الانتظار
 * حتى لا يدخل أي مستدعٍ جديد في المسار. لا تغيير في أي منطق آخر.
 */
let closing: Promise<void> | null = null;

export async function closePool(): Promise<void> {
  if (closing) return closing;
  const current = pool;
  if (!current) return;
  pool = null;
  closing = current
    .end()
    .catch((err: unknown) => {
      // فشل الإغلاق لا يُسقط عملية الإيقاف: الاتصالات تُغلق من جهة الخادم على أي حال.
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'تعذّر إغلاق مجمع قاعدة البيانات',
      );
    })
    .then(() => {
      closing = null;
    });
  return closing;
}
