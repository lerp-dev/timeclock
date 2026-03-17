export interface Entry {
  id: number;
  message: string;
  started_at: number;
  ended_at: number | null;
  timezone: string;
  last_reminded_at: number | null;
  snoozed_until: number | null;
  created_at: number;
  updated_at: number;
}

export async function createEntry(
  db: D1Database,
  params: { message: string; startedAt: number; timezone: string }
): Promise<Entry> {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `INSERT INTO entries (message, started_at, timezone, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       RETURNING *`
    )
    .bind(params.message, params.startedAt, params.timezone, now, now)
    .first<Entry>();
  if (!result) {
    throw new Error("Failed to create entry");
  }
  return result;
}

export async function closeEntry(
  db: D1Database,
  id: number,
  endedAt: number
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(`UPDATE entries SET ended_at = ?, updated_at = ? WHERE id = ?`)
    .bind(endedAt, now, id)
    .run();
}

export async function getOpenEntry(db: D1Database): Promise<Entry | null> {
  return db
    .prepare(`SELECT * FROM entries WHERE ended_at IS NULL LIMIT 1`)
    .first<Entry>();
}

export async function getEntriesByRange(
  db: D1Database,
  start: number,
  end: number
): Promise<Entry[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM entries
       WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?)
       ORDER BY started_at ASC`
    )
    .bind(end, start)
    .all<Entry>();
  return results;
}

export async function getEntryById(
  db: D1Database,
  id: number
): Promise<Entry | null> {
  return db.prepare(`SELECT * FROM entries WHERE id = ?`).bind(id).first<Entry>();
}

export async function updateEntry(
  db: D1Database,
  id: number,
  updates: Partial<Pick<Entry, "message" | "started_at" | "ended_at" | "timezone">>
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const setClauses: string[] = [];
  const values: unknown[] = [];

  if (updates.message !== undefined) {
    setClauses.push("message = ?");
    values.push(updates.message);
  }
  if (updates.started_at !== undefined) {
    setClauses.push("started_at = ?");
    values.push(updates.started_at);
  }
  if (updates.ended_at !== undefined) {
    setClauses.push("ended_at = ?");
    values.push(updates.ended_at);
  }
  if (updates.timezone !== undefined) {
    setClauses.push("timezone = ?");
    values.push(updates.timezone);
  }

  if (setClauses.length === 0) return;

  setClauses.push("updated_at = ?");
  values.push(now);
  values.push(id);

  await db
    .prepare(`UPDATE entries SET ${setClauses.join(", ")} WHERE id = ?`)
    .bind(...values)
    .run();
}

export async function deleteEntry(db: D1Database, id: number): Promise<void> {
  await db.prepare(`DELETE FROM entries WHERE id = ?`).bind(id).run();
}

export async function upsertSetting(
  db: D1Database,
  key: string,
  value: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .bind(key, value)
    .run();
}

export async function getSetting(
  db: D1Database,
  key: string
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT value FROM settings WHERE key = ?`)
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : null;
}

export async function addTags(
  db: D1Database,
  entryId: number,
  tags: string[]
): Promise<void> {
  if (tags.length === 0) return;
  const stmts = tags.map((tag) =>
    db
      .prepare(`INSERT OR IGNORE INTO entry_tags (entry_id, tag) VALUES (?, ?)`)
      .bind(entryId, tag)
  );
  await db.batch(stmts);
}

export async function getTagsForEntry(
  db: D1Database,
  entryId: number
): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT tag FROM entry_tags WHERE entry_id = ? ORDER BY tag`)
    .bind(entryId)
    .all<{ tag: string }>();
  return results.map((r) => r.tag);
}

export async function getEntriesByTag(
  db: D1Database,
  tag: string,
  start: number,
  end: number
): Promise<Entry[]> {
  const { results } = await db
    .prepare(
      `SELECT e.* FROM entries e
       JOIN entry_tags et ON e.id = et.entry_id
       WHERE et.tag = ?
         AND e.started_at < ?
         AND (e.ended_at IS NULL OR e.ended_at > ?)
       ORDER BY e.started_at ASC`
    )
    .bind(tag, end, start)
    .all<Entry>();
  return results;
}

export async function updateReminder(
  db: D1Database,
  id: number,
  lastRemindedAt: number
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(`UPDATE entries SET last_reminded_at = ?, updated_at = ? WHERE id = ?`)
    .bind(lastRemindedAt, now, id)
    .run();
}

export async function snoozeEntry(
  db: D1Database,
  id: number,
  snoozedUntil: number
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(`UPDATE entries SET snoozed_until = ?, updated_at = ? WHERE id = ?`)
    .bind(snoozedUntil, now, id)
    .run();
}

export async function getStaleOpenEntries(
  db: D1Database,
  olderThan: number,
  now: number
): Promise<Entry[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM entries
       WHERE ended_at IS NULL
         AND started_at < ?
         AND (snoozed_until IS NULL OR snoozed_until <= ?)
         AND (last_reminded_at IS NULL OR last_reminded_at < ?)
       ORDER BY started_at ASC`
    )
    .bind(olderThan, now, olderThan)
    .all<Entry>();
  return results;
}
