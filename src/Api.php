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
 *   POST   chores                         {title, icon, days, person_ids: [..]}
 *   PATCH  chores/{id}                    any of {title, icon, days, person_id}
 *   DELETE chores/{id}
 *   POST   reorder                        {kind: people|chores, ids: [..]}
 *   POST   pin/verify                     {pin}
 *   POST   pin                            {new_pin}  ("" clears it)
 *
 * When a PIN is set, every route that changes people, chores or the PIN needs
 * an X-Pin header. Checking chores off never needs it.
 */
final class Api
{
    public const CELEBRATIONS = ['confetti', 'fireworks', 'sparkles', 'hearts', 'bubbles', 'balloons', 'ripple'];

    public function __construct(private readonly PDO $db)
    {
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
            $method === 'DELETE' && $resource === 'people' && $id !== null => $this->guard($pin, fn () => $this->deleteRow('people', $id)),

            $method === 'POST' && $resource === 'chores' && $id === null => $this->guard($pin, fn () => $this->createChores($body)),
            $method === 'PATCH' && $resource === 'chores' && $id !== null => $this->guard($pin, fn () => $this->updateChore($id, $body)),
            $method === 'DELETE' && $resource === 'chores' && $id !== null => $this->guard($pin, fn () => $this->deleteRow('chores', $id)),

            $method === 'POST' && $resource === 'reorder' => $this->guard($pin, fn () => $this->reorder($body)),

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

        $people = $this->db->query('SELECT id, name, color, celebration FROM people ORDER BY sort, id')->fetchAll();
        $chores = $this->db->query('SELECT id, person_id, title, icon, days FROM chores ORDER BY sort, id')->fetchAll();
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

        $exists = $this->db->prepare('SELECT 1 FROM chores WHERE id = ?');
        $exists->execute([$choreId]);
        if (!$exists->fetchColumn()) {
            throw new HttpError(404, 'That chore no longer exists');
        }

        if ($done) {
            $this->db->prepare('INSERT OR IGNORE INTO completions (chore_id, date) VALUES (?, ?)')->execute([$choreId, $date]);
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
        $personIds = $body['person_ids'] ?? (isset($body['person_id']) ? [$body['person_id']] : []);
        if (!is_array($personIds) || $personIds === []) {
            throw new HttpError(422, 'Choose at least one person');
        }

        $ids = [];
        $this->db->beginTransaction();
        $sortStmt = $this->db->prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM chores WHERE person_id = ?');
        $insert = $this->db->prepare('INSERT INTO chores (person_id, title, icon, days, sort) VALUES (?, ?, ?, ?, ?)');
        foreach (array_unique(array_map('intval', $personIds)) as $personId) {
            $this->requireRow('people', $personId);
            $sortStmt->execute([$personId]);
            $insert->execute([$personId, $title, $icon, $days, (int) $sortStmt->fetchColumn()]);
            $ids[] = (int) $this->db->lastInsertId();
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
        $this->updateRow('chores', $id, $fields);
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

    private function deleteRow(string $table, int $id): array
    {
        $this->requireRow($table, $id);
        $this->db->prepare("DELETE FROM $table WHERE id = ?")->execute([$id]);
        return ['ok' => true, 'rev' => $this->bump()];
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
        $stmt = $this->db->prepare("SELECT 1 FROM $table WHERE id = ?");
        $stmt->execute([$id]);
        if (!$stmt->fetchColumn()) {
            throw new HttpError(404, ($table === 'people' ? 'Person' : 'Chore') . ' not found');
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
        $v = (string) ($v ?? date('Y-m-d'));
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $v);
        if (!$d || $d->format('Y-m-d') !== $v) {
            throw new HttpError(422, 'date must be YYYY-MM-DD');
        }
        return $v;
    }
}
