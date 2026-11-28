<?php
declare(strict_types=1);

namespace HelpingHands;

use PDO;

/**
 * SQLite storage. The database file is created and migrated on first use.
 */
final class Database
{
    private const SCHEMA_VERSION = 1;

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
        $pdo->exec('PRAGMA user_version = ' . self::SCHEMA_VERSION);
        $pdo->commit();
    }
}
