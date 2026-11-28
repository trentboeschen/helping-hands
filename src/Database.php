<?php
declare(strict_types=1);

namespace HelpingHands;

use PDO;

/**
 * SQLite storage. The database file is created and migrated on first use.
 */
final class Database
{
    private const SCHEMA_VERSION = 2;

    public static function connect(string $path): PDO
    {
        $dir = dirname($path);
        if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
            throw new \RuntimeException("Cannot create data directory: $dir");
        }

        $pdo = new PDO('sqlite:' . $path, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $pdo->exec('PRAGMA foreign_keys = ON');
        $pdo->exec('PRAGMA journal_mode = WAL');
        $pdo->exec('PRAGMA busy_timeout = 3000');

        self::migrate($pdo);
        return $pdo;
    }

    private static function migrate(PDO $pdo): void
    {
        $version = (int) $pdo->query('PRAGMA user_version')->fetchColumn();
        if ($version >= self::SCHEMA_VERSION) {
            return;
        }

        $pdo->beginTransaction();
        if ($version < 1) {
            $pdo->exec(<<<SQL
                CREATE TABLE people (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    name        TEXT    NOT NULL,
                    color       TEXT    NOT NULL,
                    celebration TEXT    NOT NULL DEFAULT 'confetti',
                    sort        INTEGER NOT NULL DEFAULT 0,
                    created_at  TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE chores (
                    id         INTEGER PRIMARY KEY AUTOINCREMENT,
                    person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
                    title      TEXT    NOT NULL,
                    icon       TEXT    NOT NULL DEFAULT 'sparkles',
                    -- Bitmask of weekdays the chore appears: Sun=1, Mon=2, ... Sat=64. 127 = every day.
                    days       INTEGER NOT NULL DEFAULT 127,
                    sort       INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX chores_person ON chores(person_id, sort);

                CREATE TABLE completions (
                    chore_id     INTEGER NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
                    date         TEXT    NOT NULL, -- YYYY-MM-DD, in the household's local time
                    completed_at TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (chore_id, date)
                );
                CREATE INDEX completions_date ON completions(date);

                CREATE TABLE meta (
                    key   TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                INSERT INTO meta (key, value) VALUES ('rev', '1');
            SQL);
        }
        if ($version < 2) {
            // Groundwork for reports, streaks, history and rewards.
            //
            // - People and chores are archived, never deleted, so their history survives.
            // - Every completion records who earned it, its points, and when (with the
            //   device's UTC offset), so later reassignments don't rewrite the past.
            // - chore_schedule keeps every version of "who does it on which days", so we
            //   can always answer "what was due for whom on date X?" (for streaks/reports).
            // - ledger holds every non-chore points movement (spending on rewards, bonuses,
            //   corrections). Balance = SUM(completions.points) + SUM(ledger.delta).
            $pdo->exec(<<<SQL
                ALTER TABLE people ADD COLUMN archived_at TEXT;
                ALTER TABLE chores ADD COLUMN points INTEGER NOT NULL DEFAULT 1;
                ALTER TABLE chores ADD COLUMN archived_at TEXT;

                ALTER TABLE completions ADD COLUMN person_id INTEGER REFERENCES people(id);
                ALTER TABLE completions ADD COLUMN points INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE completions ADD COLUMN tz_offset INTEGER; -- minutes east of UTC on the device
                UPDATE completions SET
                    person_id = (SELECT person_id FROM chores WHERE chores.id = completions.chore_id),
                    points = 1;
                CREATE INDEX completions_person_date ON completions(person_id, date);

                CREATE TABLE chore_schedule (
                    id             INTEGER PRIMARY KEY AUTOINCREMENT,
                    chore_id       INTEGER NOT NULL REFERENCES chores(id),
                    person_id      INTEGER NOT NULL REFERENCES people(id),
                    days           INTEGER NOT NULL, -- weekday bitmask; 0 = retired from this date on
                    points         INTEGER NOT NULL,
                    effective_from TEXT    NOT NULL, -- YYYY-MM-DD local; applies until the next row
                    created_at     TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE (chore_id, effective_from)
                );
                CREATE INDEX chore_schedule_person ON chore_schedule(person_id, effective_from);
                INSERT INTO chore_schedule (chore_id, person_id, days, points, effective_from)
                    SELECT c.id, c.person_id, c.days, c.points,
                           MIN(date(c.created_at), COALESCE((SELECT MIN(date) FROM completions WHERE chore_id = c.id), '9999-12-31'))
                    FROM chores c;

                CREATE TABLE rewards (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    title       TEXT    NOT NULL,
                    icon        TEXT    NOT NULL DEFAULT 'gift',
                    cost        INTEGER NOT NULL CHECK (cost > 0),
                    sort        INTEGER NOT NULL DEFAULT 0,
                    archived_at TEXT,
                    created_at  TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE ledger (
                    id         INTEGER PRIMARY KEY AUTOINCREMENT,
                    person_id  INTEGER NOT NULL REFERENCES people(id),
                    delta      INTEGER NOT NULL CHECK (delta <> 0),
                    kind       TEXT    NOT NULL CHECK (kind IN ('redeem', 'bonus', 'adjust')),
                    reward_id  INTEGER REFERENCES rewards(id), -- set for kind = redeem
                    note       TEXT,
                    date       TEXT    NOT NULL, -- YYYY-MM-DD local
                    tz_offset  INTEGER,
                    created_at TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX ledger_person ON ledger(person_id, date);
            SQL);
        }
        $pdo->exec('PRAGMA user_version = ' . self::SCHEMA_VERSION);
        $pdo->commit();
    }
}
