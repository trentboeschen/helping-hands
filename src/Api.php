<?php
declare(strict_types=1);

namespace HelpingHands;

use PDO;

final class HttpError extends \RuntimeException
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }
}

/**
 * JSON API for the board.
 *
 *   GET    state?date=YYYY-MM-DD[&rev=N]  everything the board needs for one day
 *   POST   complete                       {chore_id, date, done}
 *   POST   people                         {name, color, celebration}
 *   PATCH  people/{id}                    any of {name, color, celebration}
 *   DELETE people/{id}
 *   POST   chores                         {title, icon, days, points, person_ids: [..]}
 *   PATCH  chores/{id}                    any of {title, icon, days, points, person_id}
 *   DELETE chores/{id}
 *   POST   reorder                        {kind: people|chores, ids: [..]}
 *   POST   rewards                        {title, icon, cost}
 *   PATCH  rewards/{id}                   any of {title, icon, cost}
 *   DELETE rewards/{id}
 *   POST   ledger                         {person_id, kind: redeem|bonus|adjust, reward_id | delta, note}
 *   DELETE ledger/{id}
 *   POST   pin/verify                     {pin}
 *   POST   pin                            {new_pin}  ("" clears it)
 *
 * When a PIN is set, every route that changes people, chores, rewards, points
 * or the PIN needs an X-Pin header. Checking chores off never needs it.
 *
 * DELETE on people, chores and rewards archives the row so history is kept.
 *
 * Clients send X-Local-Date (YYYY-MM-DD) and X-Tz-Offset (minutes east of UTC)
 * so dated history follows the household's clock rather than the server's.
 */
final class Api
{
    public const CELEBRATIONS = ['confetti', 'fireworks', 'sparkles', 'hearts', 'bubbles', 'balloons', 'ripple'];

    private string $today;
    private ?int $tzOffset;

    public function __construct(private readonly PDO $db, ?string $localDate = null, ?string $tzOffset = null)
    {
        $this->today = $localDate !== null && self::isDate($localDate) ? $localDate : date('Y-m-d');
        $this->tzOffset = $tzOffset !== null && preg_match('/^-?\d{1,4}$/', $tzOffset) && abs((int) $tzOffset) <= 900
            ? (int) $tzOffset
            : null;
    }

    /** @return array<string, mixed> */
    public function handle(string $method, string $route, array $query, array $body, ?string $pin): array
    {
        $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
        $resource = $parts[0] ?? '';
        $id = isset($parts[1]) && ctype_digit($parts[1]) ? (int) $parts[1] : null;
        $sub = $parts[1] ?? null;

        return match (true) {
            $method === 'GET' && $resource === 'state' => $this->state($query),
            $method === 'POST' && $resource === 'complete' => $this->complete($body),

            $method === 'POST' && $resource === 'people' && $id === null => $this->guard($pin, fn () => $this->createPerson($body)),
            $method === 'PATCH' && $resource === 'people' && $id !== null => $this->guard($pin, fn () => $this->updatePerson($id, $body)),
            $method === 'DELETE' && $resource === 'people' && $id !== null => $this->guard($pin, fn () => $this->archivePerson($id)),

            $method === 'POST' && $resource === 'chores' && $id === null => $this->guard($pin, fn () => $this->createChores($body)),
            $method === 'PATCH' && $resource === 'chores' && $id !== null => $this->guard($pin, fn () => $this->updateChore($id, $body)),
            $method === 'DELETE' && $resource === 'chores' && $id !== null => $this->guard($pin, fn () => $this->archiveChore($id)),

            $method === 'POST' && $resource === 'reorder' => $this->guard($pin, fn () => $this->reorder($body)),

            $method === 'POST' && $resource === 'rewards' && $id === null => $this->guard($pin, fn () => $this->createReward($body)),
            $method === 'PATCH' && $resource === 'rewards' && $id !== null => $this->guard($pin, fn () => $this->updateReward($id, $body)),
            $method === 'DELETE' && $resource === 'rewards' && $id !== null => $this->guard($pin, fn () => $this->archiveReward($id)),

            $method === 'POST' && $resource === 'ledger' && $id === null => $this->guard($pin, fn () => $this->addLedgerEntry($body)),
            $method === 'DELETE' && $resource === 'ledger' && $id !== null => $this->guard($pin, fn () => $this->deleteLedgerEntry($id)),

            $method === 'POST' && $resource === 'pin' && $sub === 'verify' => $this->verifyPin($body),
            $method === 'POST' && $resource === 'pin' && $sub === null => $this->guard($pin, fn () => $this->setPin($body)),

            default => throw new HttpError(404, 'Unknown route'),
        };
    }

    // ---------------------------------------------------------------- reading

    private function state(array $query): array
    {
        $date = $this->date($query['date'] ?? null);
        $rev = $this->rev();

        if (isset($query['rev']) && (int) $query['rev'] === $rev) {
            return ['unchanged' => true, 'rev' => $rev];
        }

        $people = $this->db->query('SELECT id, name, color, celebration FROM people WHERE archived_at IS NULL ORDER BY sort, id')->fetchAll();
        $chores = $this->db->query('SELECT id, person_id, title, icon, days, points FROM chores WHERE archived_at IS NULL ORDER BY sort, id')->fetchAll();
        $stmt = $this->db->prepare('SELECT chore_id FROM completions WHERE date = ?');
        $stmt->execute([$date]);
        $done = array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN));

        return [
            'rev' => $rev,
            'date' => $date,
            'people' => array_map(fn ($p) => ['id' => (int) $p['id']] + $p, $people),
            'chores' => array_map(fn ($c) => [
                'id' => (int) $c['id'],
                'person_id' => (int) $c['person_id'],
                'days' => (int) $c['days'],
                'points' => (int) $c['points'],
            ] + $c, $chores),
            'done' => $done,
            'has_pin' => $this->pinHash() !== null,
        ];
    }

    // ---------------------------------------------------------------- writing

    private function complete(array $body): array
    {
        $choreId = $this->int($body['chore_id'] ?? null, 'chore_id');
        $date = $this->date($body['date'] ?? null);
        $done = (bool) ($body['done'] ?? true);

        $stmt = $this->db->prepare('SELECT person_id, points FROM chores WHERE id = ? AND archived_at IS NULL');
        $stmt->execute([$choreId]);
        $chore = $stmt->fetch();
        if (!$chore) {
            throw new HttpError(404, 'That chore no longer exists');
        }

        if ($done) {
            // Snapshot who earned it and its points, so later edits don't rewrite history.
            // A check-off queued offline sends its own time ("at") and UTC offset.
            $tz = isset($body['tz_offset']) && is_numeric($body['tz_offset']) && abs((int) $body['tz_offset']) <= 900
                ? (int) $body['tz_offset'] : $this->tzOffset;
            $this->db->prepare(
                'INSERT OR IGNORE INTO completions (chore_id, date, person_id, points, tz_offset, completed_at)
                 VALUES (?, ?, ?, ?, ?, ?)'
            )->execute([$choreId, $date, (int) $chore['person_id'], (int) $chore['points'], $tz, $this->timestamp($body['at'] ?? null)]);
        } else {
            $this->db->prepare('DELETE FROM completions WHERE chore_id = ? AND date = ?')->execute([$choreId, $date]);
        }
        return ['ok' => true, 'rev' => $this->bump()];
    }

    private function createPerson(array $body): array
    {
        $name = $this->text($body['name'] ?? '', 'name', 24);
        $color = $this->color($body['color'] ?? '');
        $celebration = $this->celebration($body['celebration'] ?? 'confetti');
        $sort = (int) $this->db->query('SELECT COALESCE(MAX(sort), 0) + 1 FROM people')->fetchColumn();

        $this->db->prepare('INSERT INTO people (name, color, celebration, sort) VALUES (?, ?, ?, ?)')
            ->execute([$name, $color, $celebration, $sort]);
        return ['id' => (int) $this->db->lastInsertId(), 'rev' => $this->bump()];
    }

    private function updatePerson(int $id, array $body): array
    {
        $fields = [];
        if (array_key_exists('name', $body)) {
            $fields['name'] = $this->text($body['name'], 'name', 24);
        }
        if (array_key_exists('color', $body)) {
            $fields['color'] = $this->color($body['color']);
        }
        if (array_key_exists('celebration', $body)) {
            $fields['celebration'] = $this->celebration($body['celebration']);
        }
        $this->updateRow('people', $id, $fields);
        return ['ok' => true, 'rev' => $this->bump()];
    }

    private function createChores(array $body): array
    {
        $title = $this->text($body['title'] ?? '', 'title', 60);
        $icon = $this->icon($body['icon'] ?? 'sparkles');
        $days = $this->days($body['days'] ?? 127);
        $points = $this->points($body['points'] ?? 1);
        $personIds = $body['person_ids'] ?? (isset($body['person_id']) ? [$body['person_id']] : []);
        if (!is_array($personIds) || $personIds === []) {
            throw new HttpError(422, 'Choose at least one person');
        }

        $ids = [];
        $this->db->beginTransaction();
        $sortStmt = $this->db->prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM chores WHERE person_id = ?');
        $insert = $this->db->prepare('INSERT INTO chores (person_id, title, icon, days, points, sort) VALUES (?, ?, ?, ?, ?, ?)');
        foreach (array_unique(array_map('intval', $personIds)) as $personId) {
            $this->requireRow('people', $personId);
            $sortStmt->execute([$personId]);
            $insert->execute([$personId, $title, $icon, $days, $points, (int) $sortStmt->fetchColumn()]);
            $id = (int) $this->db->lastInsertId();
            $this->recordSchedule($id, $personId, $days, $points, $this->today);
            $ids[] = $id;
        }
        $this->db->commit();
        return ['ids' => $ids, 'rev' => $this->bump()];
    }

    private function updateChore(int $id, array $body): array
    {
        $fields = [];
        if (array_key_exists('title', $body)) {
            $fields['title'] = $this->text($body['title'], 'title', 60);
        }
        if (array_key_exists('icon', $body)) {
            $fields['icon'] = $this->icon($body['icon']);
        }
        if (array_key_exists('days', $body)) {
            $fields['days'] = $this->days($body['days']);
        }
        if (array_key_exists('person_id', $body)) {
            $personId = $this->int($body['person_id'], 'person_id');
            $this->requireRow('people', $personId);
            $fields['person_id'] = $personId;
        }
        if (array_key_exists('points', $body)) {
            $fields['points'] = $this->points($body['points']);
        }

        $this->db->beginTransaction();
        $this->updateRow('chores', $id, $fields);
        if (array_intersect(array_keys($fields), ['days', 'person_id', 'points'])) {
            $c = $this->db->query("SELECT person_id, days, points FROM chores WHERE id = $id")->fetch();
            $this->recordSchedule($id, (int) $c['person_id'], (int) $c['days'], (int) $c['points'], $this->today);
        }
        $this->db->commit();
        return ['ok' => true, 'rev' => $this->bump()];
    }

    private function reorder(array $body): array
    {
        $table = match ($body['kind'] ?? '') {
            'people' => 'people',
            'chores' => 'chores',
            default => throw new HttpError(422, 'kind must be people or chores'),
        };
        $ids = $body['ids'] ?? null;
        if (!is_array($ids)) {
            throw new HttpError(422, 'ids must be a list');
        }

        $this->db->beginTransaction();
        $stmt = $this->db->prepare("UPDATE $table SET sort = ? WHERE id = ?");
        foreach (array_values($ids) as $i => $id) {
            $stmt->execute([$i + 1, (int) $id]);
        }
        $this->db->commit();
        return ['ok' => true, 'rev' => $this->bump()];
    }

    private function archivePerson(int $id): array
    {
        $this->requireRow('people', $id);
        $this->db->beginTransaction();
        $chores = $this->db->prepare('SELECT id FROM chores WHERE person_id = ? AND archived_at IS NULL');
        $chores->execute([$id]);
        foreach ($chores->fetchAll(PDO::FETCH_COLUMN) as $choreId) {
            $this->retireChore((int) $choreId);
        }
        $this->db->prepare('UPDATE people SET archived_at = CURRENT_TIMESTAMP WHERE id = ?')->execute([$id]);
        $this->db->commit();
        return ['ok' => true, 'rev' => $this->bump()];
    }

    private function archiveChore(int $id): array
    {
        $this->requireRow('chores', $id);
        $this->db->beginTransaction();
        $this->retireChore($id);
        $this->db->commit();
        return ['ok' => true, 'rev' => $this->bump()];
    }

    /**
     * Archive a chore. It still counts for today (it may already be done) and
     * stops being due from tomorrow. A chore added and removed on the same day
     * with nothing checked off leaves no schedule behind, so it never shows up
     * as a missed chore in reports.
     */
    private function retireChore(int $id): void
    {
        $stmt = $this->db->prepare('SELECT MIN(effective_from) FROM chore_schedule WHERE chore_id = ?');
        $stmt->execute([$id]);
        $since = $stmt->fetchColumn();
        $stmt = $this->db->prepare('SELECT COUNT(*) FROM completions WHERE chore_id = ?');
        $stmt->execute([$id]);
        $everDone = (int) $stmt->fetchColumn() > 0;

        if ($since === $this->today && !$everDone) {
            $this->db->prepare('DELETE FROM chore_schedule WHERE chore_id = ?')->execute([$id]);
        } else {
            $c = $this->db->query("SELECT person_id, points FROM chores WHERE id = $id")->fetch();
            $tomorrow = (new \DateTimeImmutable($this->today))->modify('+1 day')->format('Y-m-d');
            $this->db->prepare('DELETE FROM chore_schedule WHERE chore_id = ? AND effective_from > ?')->execute([$id, $tomorrow]);
            $this->recordSchedule($id, (int) $c['person_id'], 0, (int) $c['points'], $tomorrow);
        }
        $this->db->prepare('UPDATE chores SET archived_at = CURRENT_TIMESTAMP WHERE id = ?')->execute([$id]);
    }

    /** Who does a chore on which days, from $from until the next version. One version per day. */
    private function recordSchedule(int $choreId, int $personId, int $days, int $points, string $from): void
    {
        $this->db->prepare(
            'INSERT INTO chore_schedule (chore_id, person_id, days, points, effective_from) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (chore_id, effective_from) DO UPDATE SET
                person_id = excluded.person_id, days = excluded.days, points = excluded.points,
                created_at = CURRENT_TIMESTAMP'
        )->execute([$choreId, $personId, $days, $points, $from]);
    }

    // ---------------------------------------------------------------- rewards + points

    private function createReward(array $body): array
    {
        $title = $this->text($body['title'] ?? '', 'title', 60);
        $icon = $this->icon($body['icon'] ?? 'gift');
        $cost = $this->points($body['cost'] ?? null, 'cost', 1);
        $sort = (int) $this->db->query('SELECT COALESCE(MAX(sort), 0) + 1 FROM rewards')->fetchColumn();
        $this->db->prepare('INSERT INTO rewards (title, icon, cost, sort) VALUES (?, ?, ?, ?)')->execute([$title, $icon, $cost, $sort]);
        return ['id' => (int) $this->db->lastInsertId(), 'rev' => $this->bump()];
    }

    private function updateReward(int $id, array $body): array
    {
        $fields = [];
        if (array_key_exists('title', $body)) {
            $fields['title'] = $this->text($body['title'], 'title', 60);
        }
        if (array_key_exists('icon', $body)) {
            $fields['icon'] = $this->icon($body['icon']);
        }
        if (array_key_exists('cost', $body)) {
            $fields['cost'] = $this->points($body['cost'], 'cost', 1);
        }
        $this->updateRow('rewards', $id, $fields);
        return ['ok' => true, 'rev' => $this->bump()];
    }

    private function archiveReward(int $id): array
    {
        $this->requireRow('rewards', $id);
        $this->db->prepare('UPDATE rewards SET archived_at = CURRENT_TIMESTAMP WHERE id = ?')->execute([$id]);
        return ['ok' => true, 'rev' => $this->bump()];
    }

    /**
     * Points that don't come from a chore. Spending on a reward ("redeem") takes the
     * reward's current cost and needs enough balance; "bonus" adds points; "adjust"
     * corrects in either direction.
     */
    private function addLedgerEntry(array $body): array
    {
        $personId = $this->int($body['person_id'] ?? null, 'person_id');
        $this->requireRow('people', $personId);
        $kind = (string) ($body['kind'] ?? '');
        $note = isset($body['note']) && trim((string) $body['note']) !== '' ? $this->text($body['note'], 'note', 120) : null;
        $rewardId = null;

        switch ($kind) {
            case 'redeem':
                $rewardId = $this->int($body['reward_id'] ?? null, 'reward_id');
                $stmt = $this->db->prepare('SELECT cost FROM rewards WHERE id = ? AND archived_at IS NULL');
                $stmt->execute([$rewardId]);
                $cost = $stmt->fetchColumn();
                if ($cost === false) {
                    throw new HttpError(404, 'Reward not found');
                }
                if ($this->balance($personId) < (int) $cost) {
                    throw new HttpError(422, 'Not enough points for that reward');
                }
                $delta = -(int) $cost;
                break;
            case 'bonus':
                $delta = $this->points($body['delta'] ?? null, 'delta', 1);
                break;
            case 'adjust':
                $delta = $this->int($body['delta'] ?? null, 'delta');
                if ($delta === 0 || abs($delta) > 100000) {
                    throw new HttpError(422, 'delta must be a non-zero number');
                }
                break;
            default:
                throw new HttpError(422, 'kind must be redeem, bonus or adjust');
        }

        $this->db->prepare(
            'INSERT INTO ledger (person_id, delta, kind, reward_id, note, date, tz_offset) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )->execute([$personId, $delta, $kind, $rewardId, $note, $this->today, $this->tzOffset]);

        return [
            'id' => (int) $this->db->lastInsertId(),
            'balance' => $this->balance($personId),
            'rev' => $this->bump(),
        ];
    }

    private function deleteLedgerEntry(int $id): array
    {
        $stmt = $this->db->prepare('DELETE FROM ledger WHERE id = ?');
        $stmt->execute([$id]);
        if ($stmt->rowCount() === 0) {
            throw new HttpError(404, 'Entry not found');
        }
        return ['ok' => true, 'rev' => $this->bump()];
    }

    /** Points earned from chores plus every ledger movement. */
    private function balance(int $personId): int
    {
        $stmt = $this->db->prepare(
            'SELECT COALESCE((SELECT SUM(points) FROM completions WHERE person_id = :p), 0)
                  + COALESCE((SELECT SUM(delta) FROM ledger WHERE person_id = :p), 0)'
        );
        $stmt->execute(['p' => $personId]);
        return (int) $stmt->fetchColumn();
    }

    // ---------------------------------------------------------------- PIN

    private function verifyPin(array $body): array
    {
        $hash = $this->pinHash();
        $ok = $hash === null || password_verify((string) ($body['pin'] ?? ''), $hash);
        if (!$ok) {
            usleep(400_000); // slow down guessing
            throw new HttpError(403, 'That PIN is not right');
        }
        return ['ok' => true];
    }

    private function setPin(array $body): array
    {
        $new = (string) ($body['new_pin'] ?? '');
        if ($new === '') {
            $this->db->prepare("DELETE FROM meta WHERE key = 'pin_hash'")->execute();
        } elseif (!preg_match('/^\d{4}$/', $new)) {
            throw new HttpError(422, 'PIN must be 4 digits');
        } else {
            $this->db->prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('pin_hash', ?)")
                ->execute([password_hash($new, PASSWORD_DEFAULT)]);
        }
        return ['ok' => true, 'has_pin' => $new !== '', 'rev' => $this->bump()];
    }

    private function guard(?string $pin, callable $fn): array
    {
        $hash = $this->pinHash();
        if ($hash !== null && ($pin === null || !password_verify($pin, $hash))) {
            throw new HttpError(403, 'Enter the PIN to make changes');
        }
        return $fn();
    }

    private function pinHash(): ?string
    {
        $v = $this->db->query("SELECT value FROM meta WHERE key = 'pin_hash'")->fetchColumn();
        return $v === false ? null : (string) $v;
    }

    // ---------------------------------------------------------------- helpers

    private function rev(): int
    {
        return (int) $this->db->query("SELECT value FROM meta WHERE key = 'rev'")->fetchColumn();
    }

    private function bump(): int
    {
        $this->db->exec("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev'");
        return $this->rev();
    }

    private function updateRow(string $table, int $id, array $fields): void
    {
        $this->requireRow($table, $id);
        if ($fields === []) {
            return;
        }
        $set = implode(', ', array_map(fn ($k) => "$k = :$k", array_keys($fields)));
        $this->db->prepare("UPDATE $table SET $set WHERE id = :id")->execute($fields + ['id' => $id]);
    }

    private function requireRow(string $table, int $id): void
    {
        $stmt = $this->db->prepare("SELECT 1 FROM $table WHERE id = ? AND archived_at IS NULL");
        $stmt->execute([$id]);
        if (!$stmt->fetchColumn()) {
            throw new HttpError(404, ['people' => 'Person', 'chores' => 'Chore', 'rewards' => 'Reward'][$table] . ' not found');
        }
    }

    private function text(mixed $v, string $field, int $max): string
    {
        $v = trim(preg_replace('/\s+/u', ' ', (string) $v));
        if ($v === '') {
            throw new HttpError(422, ucfirst($field) . ' is required');
        }
        if (mb_strlen($v) > $max) {
            throw new HttpError(422, ucfirst($field) . " can be at most $max characters");
        }
        return $v;
    }

    private function int(mixed $v, string $field): int
    {
        if (!is_numeric($v)) {
            throw new HttpError(422, "$field must be a number");
        }
        return (int) $v;
    }

    private function points(mixed $v, string $field = 'points', int $min = 0): int
    {
        if (!is_numeric($v) || (int) $v != $v || (int) $v < $min || (int) $v > 10000) {
            throw new HttpError(422, "$field must be a whole number from $min to 10000");
        }
        return (int) $v;
    }

    /** A client-sent ISO time, if it's believable; otherwise now. Stored as UTC. */
    private function timestamp(mixed $v): string
    {
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        if (is_string($v) && $v !== '') {
            try {
                $t = (new \DateTimeImmutable($v))->setTimezone(new \DateTimeZone('UTC'));
                $age = $now->getTimestamp() - $t->getTimestamp();
                if ($age >= -300 && $age <= 14 * 86400) {
                    return $t->format('Y-m-d H:i:s');
                }
            } catch (\Exception) {
                // fall through
            }
        }
        return $now->format('Y-m-d H:i:s');
    }

    private static function isDate(string $v): bool
    {
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $v);
        return $d !== false && $d->format('Y-m-d') === $v;
    }

    private function color(mixed $v): string
    {
        $v = strtoupper((string) $v);
        if (!preg_match('/^#[0-9A-F]{6}$/', $v)) {
            throw new HttpError(422, 'Color must look like #4A9DFF');
        }
        return $v;
    }

    private function celebration(mixed $v): string
    {
        if (!in_array($v, self::CELEBRATIONS, true)) {
            throw new HttpError(422, 'Unknown celebration');
        }
        return $v;
    }

    private function icon(mixed $v): string
    {
        $v = (string) $v;
        if (!preg_match('/^[a-z0-9-]{1,40}$/', $v)) {
            throw new HttpError(422, 'Unknown icon');
        }
        return $v;
    }

    private function days(mixed $v): int
    {
        $v = (int) $v;
        if ($v < 1 || $v > 127) {
            throw new HttpError(422, 'Pick at least one day');
        }
        return $v;
    }

    private function date(mixed $v): string
    {
        $v = (string) ($v ?? $this->today);
        if (!self::isDate($v)) {
            throw new HttpError(422, 'date must be YYYY-MM-DD');
        }
        return $v;
    }
}
