<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

require_once __DIR__ . '/../config/database.php';

function jsonResponse(array $payload, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function getJsonBody(): array
{
    $raw = file_get_contents('php://input');
    if (!$raw) {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function getTokenSecret(): string
{
    $envSecret = getenv('JWT_SECRET');
    if (is_string($envSecret) && strlen($envSecret) >= 16) {
        return $envSecret;
    }
    $keyFile = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'saferoute_php_secret.key';
    if (!file_exists($keyFile)) {
        file_put_contents($keyFile, bin2hex(random_bytes(32)));
    }
    return trim((string) file_get_contents($keyFile));
}

function signAuthToken(array $user): string
{
    $header = rtrim(strtr(base64_encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT'])), '+/', '-_'), '=');
    $payload = rtrim(strtr(base64_encode(json_encode([
        'user_id' => (int) $user['user_id'],
        'full_name' => (string) $user['full_name'],
        'phone_number' => (string) $user['phone_number'],
        'role' => (string) $user['role'],
        'exp' => time() + 43200,
    ])), '+/', '-_'), '=');
    $sig = rtrim(strtr(base64_encode(hash_hmac('sha256', "$header.$payload", getTokenSecret(), true)), '+/', '-_'), '=');
    return "$header.$payload.$sig";
}

function verifyAuthToken(): ?array
{
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (!str_starts_with($auth, 'Bearer ')) {
        return null;
    }
    $parts = explode('.', trim(substr($auth, 7)));
    if (count($parts) !== 3) {
        return null;
    }
    [$header, $payload, $sig] = $parts;
    $expected = rtrim(strtr(base64_encode(hash_hmac('sha256', "$header.$payload", getTokenSecret(), true)), '+/', '-_'), '=');
    if (!hash_equals($expected, $sig)) {
        return null;
    }
    $decoded = json_decode((string) base64_decode(strtr($payload, '-_', '+/')), true);
    if (!is_array($decoded) || ($decoded['exp'] ?? 0) < time()) {
        return null;
    }
    return $decoded;
}

function requireAuthUser(array $allowedRoles = []): array
{
    $user = verifyAuthToken();
    if (!$user) {
        jsonResponse(['error' => 'Autentikasi diperlukan. Silakan login terlebih dahulu.'], 401);
    }
    if ($allowedRoles && !in_array($user['role'], $allowedRoles, true)) {
        jsonResponse(['error' => 'Akses ditolak untuk peran Anda.'], 403);
    }
    return $user;
}

function isValidLatLon($lat, $lon): bool
{
    return is_numeric($lat) && is_numeric($lon)
        && (float) $lat >= -90 && (float) $lat <= 90
        && (float) $lon >= -180 && (float) $lon <= 180;
}

function toPointWkt(float $lat, float $lon): string
{
    return sprintf('POINT(%.6f %.6f)', $lon, $lat);
}

function toPolygonWkt(array $coords): string
{
    $ring = $coords;
    if ($ring[0][0] !== $ring[count($ring) - 1][0] || $ring[0][1] !== $ring[count($ring) - 1][1]) {
        $ring[] = $ring[0];
    }
    $pairs = array_map(fn($pt) => sprintf('%.6f %.6f', (float) $pt[1], (float) $pt[0]), $ring);
    return 'POLYGON((' . implode(', ', $pairs) . '))';
}

function parseGeoJsonRing(?string $json): array
{
    if (!$json) return [];
    $data = json_decode($json, true);
    $ring = $data['coordinates'][0] ?? [];
    return array_map(fn($pt) => [(float) $pt[1], (float) $pt[0]], $ring);
}

function parseGeoJsonPoint(?string $json): array
{
    if (!$json) return ['lat' => -6.2088, 'lon' => 106.8456];
    $data = json_decode($json, true);
    $coords = $data['coordinates'] ?? [106.8456, -6.2088];
    return ['lat' => (float) $coords[1], 'lon' => (float) $coords[0]];
}

function createCaptchaChallenge(): array
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $text = '';
    for ($i = 0; $i < 5; $i++) {
        $text .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    $exp = time() + 300;
    $nonce = bin2hex(random_bytes(8));
    $payload = rtrim(strtr(base64_encode(json_encode(['code' => $text, 'nonce' => $nonce, 'exp' => $exp])), '+/', '-_'), '=');
    $sig = rtrim(strtr(base64_encode(hash_hmac('sha256', $payload, getTokenSecret(), true)), '+/', '-_'), '=');
    return ['captchaToken' => "$payload.$sig", 'challengeText' => $text];
}

function verifyCaptchaChallenge(string $token, string $input): bool
{
    $parts = explode('.', $token);
    if (count($parts) !== 2) return false;
    [$payload, $sig] = $parts;
    $expectedSig = rtrim(strtr(base64_encode(hash_hmac('sha256', $payload, getTokenSecret(), true)), '+/', '-_'), '=');
    if (!hash_equals($expectedSig, $sig)) return false;
    $data = json_decode((string) base64_decode(strtr($payload, '-_', '+/')), true);
    if (!is_array($data) || ($data['exp'] ?? 0) < time()) return false;
    $cleanInput = strtoupper(preg_replace('/\s+/', '', trim($input)));
    return hash_equals((string) ($data['code'] ?? ''), $cleanInput);
}

try {
    $pdo = getDbConnection();
    $route = trim((string) ($_GET['route'] ?? ''), '/');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $body = getJsonBody();

    if ($route === 'auth/unclaimed-accounts' && $method === 'GET') {
        $stmt = $pdo->query('SELECT full_name, phone_number, role FROM users WHERE password_hash IS NULL ORDER BY user_id ASC');
        jsonResponse(['accounts' => $stmt->fetchAll()]);
    }

    if ($route === 'auth/captcha' && $method === 'GET') {
        header('Cache-Control: no-store');
        jsonResponse(createCaptchaChallenge());
    }

    if ($route === 'auth/builtin-login' && $method === 'POST') {
        $builtinPhones = ['081388991122', '081298765432', '081234567890'];
        $phone = preg_replace('/[\s-]/', '', trim((string) ($body['phone_number'] ?? '')));
        if (!in_array($phone, $builtinPhones, true)) {
            jsonResponse(['error' => 'Login tanpa kata sandi hanya tersedia untuk akun bawaan website.'], 403);
        }
        $stmt = $pdo->prepare('SELECT user_id, full_name, phone_number, role, created_at FROM users WHERE phone_number = ? LIMIT 1');
        $stmt->execute([$phone]);
        $user = $stmt->fetch();
        if (!$user) {
            jsonResponse(['error' => 'Akun bawaan tidak ditemukan.'], 404);
        }
        jsonResponse(['user' => $user, 'token' => signAuthToken($user)]);
    }

    if ($route === 'auth/builtin-roles' && $method === 'GET') {
        $stmt = $pdo->query("SELECT user_id, full_name, phone_number, role, (password_hash IS NOT NULL) AS is_activated FROM users WHERE phone_number IN ('081388991122', '081298765432', '081234567890') ORDER BY FIELD(role, 'ADMIN', 'OFFICER', 'CITIZEN'), user_id ASC");
        $accounts = array_map(function ($r) {
            $r['user_id'] = (int) $r['user_id'];
            $r['is_activated'] = (bool) $r['is_activated'];
            return $r;
        }, $stmt->fetchAll());
        jsonResponse(['accounts' => $accounts]);
    }

    if ($route === 'gis/detect-zone' && $method === 'POST') {
        $lat = $body['lat'] ?? null;
        $lon = $body['lon'] ?? null;
        if (!isValidLatLon($lat, $lon)) {
            jsonResponse(['error' => 'Koordinat tidak valid.'], 400);
        }
        $wkt = toPointWkt((float) $lat, (float) $lon);
        $stmt = $pdo->prepare("SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, created_at FROM flood_zones WHERE ST_Contains(boundary, ST_GeomFromText(?, 4326, 'axis-order=long-lat')) LIMIT 1");
        $stmt->execute([$wkt]);
        $z = $stmt->fetch();
        $matchedBy = 'CONTAINS';
        if (!$z) {
            $nStmt = $pdo->prepare("SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, created_at FROM flood_zones ORDER BY ST_Distance(boundary, ST_GeomFromText(?, 4326, 'axis-order=long-lat')) ASC LIMIT 1");
            $nStmt->execute([$wkt]);
            $z = $nStmt->fetch();
            $matchedBy = $z ? 'NEAREST' : 'NONE';
        }
        if (!$z) {
            jsonResponse(['matchedBy' => 'NONE', 'zone' => null]);
        }
        jsonResponse([
            'matchedBy' => $matchedBy,
            'zone' => [
                'zone_id' => (int) $z['zone_id'],
                'zone_name' => $z['zone_name'],
                'risk_level' => $z['risk_level'],
                'coordinates' => parseGeoJsonRing($z['boundary_geojson']),
                'created_at' => $z['created_at'],
            ],
        ]);
    }

    if ($route === 'gis/geocode' && $method === 'GET') {
        $q = trim((string) ($_GET['q'] ?? ''));
        if (strlen($q) < 2 || strlen($q) > 100) {
            jsonResponse(['error' => 'Kata kunci pencarian minimal 2 karakter.'], 400);
        }
        $results = [];
        $stmt = $pdo->prepare('SELECT zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson FROM flood_zones WHERE zone_name LIKE ? LIMIT 5');
        $stmt->execute(['%' . $q . '%']);
        foreach ($stmt->fetchAll() as $z) {
            $ring = parseGeoJsonRing($z['boundary_geojson']);
            if (count($ring) > 0) {
                $avgLat = array_sum(array_column($ring, 0)) / count($ring);
                $avgLon = array_sum(array_column($ring, 1)) / count($ring);
                $results[] = [
                    'display_name' => $z['zone_name'] . ' (Zona ' . $z['risk_level'] . ')',
                    'lat' => round($avgLat, 6),
                    'lon' => round($avgLon, 6),
                    'source' => 'database',
                ];
            }
        }
        $ctx = stream_context_create([
            'http' => [
                'timeout' => 4,
                'header' => "User-Agent: SafeRouteIndonesiaGIS/1.0\r\nAccept-Language: id,en\r\n",
            ],
        ]);
        $osmUrl = 'https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=id&limit=5&q=' . urlencode($q);
        $raw = @file_get_contents($osmUrl, false, $ctx);
        if ($raw) {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                foreach ($decoded as $item) {
                    if (isset($item['display_name'], $item['lat'], $item['lon'])) {
                        $results[] = [
                            'display_name' => $item['display_name'],
                            'lat' => round((float) $item['lat'], 6),
                            'lon' => round((float) $item['lon'], 6),
                            'source' => 'osm',
                        ];
                    }
                }
            }
        }
        jsonResponse(['results' => array_slice($results, 0, 8)]);
    }

    if ($route === 'gis/reverse-geocode' && $method === 'GET') {
        $lat = $_GET['lat'] ?? null;
        $lon = $_GET['lon'] ?? null;
        if (!isValidLatLon($lat, $lon)) {
            jsonResponse(['error' => 'Koordinat lintang/bujur tidak valid.'], 400);
        }
        $wkt = toPointWkt((float) $lat, (float) $lon);
        $stmt = $pdo->prepare("SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, created_at FROM flood_zones WHERE ST_Contains(boundary, ST_GeomFromText(?, 4326, 'axis-order=long-lat')) LIMIT 1");
        $stmt->execute([$wkt]);
        $z = $stmt->fetch();
        $matchedBy = 'CONTAINS';
        if (!$z) {
            $nStmt = $pdo->prepare("SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, created_at FROM flood_zones ORDER BY ST_Distance(boundary, ST_GeomFromText(?, 4326, 'axis-order=long-lat')) ASC LIMIT 1");
            $nStmt->execute([$wkt]);
            $z = $nStmt->fetch();
            $matchedBy = $z ? 'NEAREST' : 'NONE';
        }
        $zoneObj = $z ? [
            'zone_id' => (int) $z['zone_id'],
            'zone_name' => $z['zone_name'],
            'risk_level' => $z['risk_level'],
            'coordinates' => parseGeoJsonRing($z['boundary_geojson']),
            'created_at' => $z['created_at'],
        ] : null;

        $ctx = stream_context_create([
            'http' => [
                'timeout' => 4,
                'header' => "User-Agent: SafeRouteIndonesiaGIS/1.0\r\nAccept-Language: id,en\r\n",
            ],
        ]);
        $osmUrl = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&addressdetails=1&lat=' . urlencode((string) $lat) . '&lon=' . urlencode((string) $lon);
        $raw = @file_get_contents($osmUrl, false, $ctx);
        $parts = [];
        $displayName = '';
        if ($raw) {
            $decoded = json_decode($raw, true);
            $addr = $decoded['address'] ?? [];
            $displayName = (string) ($decoded['display_name'] ?? '');
            $cand = [
                $addr['village'] ?? $addr['suburb'] ?? $addr['quarter'] ?? $addr['neighbourhood'] ?? '',
                $addr['city_district'] ?? $addr['district'] ?? $addr['subdistrict'] ?? $addr['municipality'] ?? '',
                $addr['city'] ?? $addr['town'] ?? $addr['county'] ?? $addr['regency'] ?? '',
                $addr['state'] ?? '',
            ];
            foreach ($cand as $c) {
                $c = trim((string) $c);
                if ($c !== '' && !in_array($c, $parts, true)) {
                    $parts[] = $c;
                }
            }
        }
        $areaName = count($parts) > 0
            ? implode(', ', array_slice($parts, 0, 3))
            : ($displayName !== '' ? implode(', ', array_slice(array_map('trim', explode(',', $displayName)), 0, 3)) : ($zoneObj && $matchedBy === 'CONTAINS' ? $zoneObj['zone_name'] : sprintf('Titik (%.4f, %.4f)', (float) $lat, (float) $lon)));

        jsonResponse(['area_name' => $areaName, 'zone' => $zoneObj, 'matchedBy' => $matchedBy]);
    }

    if ($route === 'auth/register' && $method === 'POST') {
        $captchaToken = (string) ($body['captchaToken'] ?? '');
        $captchaCode = (string) ($body['captchaCode'] ?? '');
        if (!verifyCaptchaChallenge($captchaToken, $captchaCode)) {
            jsonResponse(['error' => 'Kode CAPTCHA tidak cocok atau sudah kedaluwarsa.'], 400);
        }
        $fullName = trim((string) ($body['full_name'] ?? ''));
        $phone = preg_replace('/[\s-]/', '', trim((string) ($body['phone_number'] ?? '')));
        $password = (string) ($body['password'] ?? '');
        if (strlen($fullName) < 2 || !preg_match('/^[0-9+]{8,15}$/', $phone) || strlen($password) < 6) {
            jsonResponse(['error' => 'Nama, nomor telepon (8-15 digit), dan kata sandi (min 6) wajib valid.'], 400);
        }
        $chk = $pdo->prepare('SELECT user_id FROM users WHERE phone_number = ? LIMIT 1');
        $chk->execute([$phone]);
        if ($chk->fetch()) {
            jsonResponse(['error' => 'Nomor telepon sudah terdaftar.'], 409);
        }
        $hash = password_hash($password, PASSWORD_BCRYPT);
        $ins = $pdo->prepare('INSERT INTO users (full_name, phone_number, password_hash, role) VALUES (?, ?, ?, "CITIZEN")');
        $ins->execute([$fullName, $phone, $hash]);
        $uid = (int) $pdo->lastInsertId();
        $uStmt = $pdo->prepare('SELECT user_id, full_name, phone_number, role, created_at FROM users WHERE user_id = ?');
        $uStmt->execute([$uid]);
        $user = $uStmt->fetch();
        jsonResponse(['user' => $user, 'token' => signAuthToken($user)], 201);
    }

    if ($route === 'auth/login' && $method === 'POST') {
        $phone = preg_replace('/[\s-]/', '', trim((string) ($body['phone_number'] ?? '')));
        $password = (string) ($body['password'] ?? '');
        $stmt = $pdo->prepare('SELECT user_id, full_name, phone_number, password_hash, role, created_at FROM users WHERE phone_number = ? LIMIT 1');
        $stmt->execute([$phone]);
        $user = $stmt->fetch();
        if (!$user) {
            jsonResponse(['error' => 'Nomor telepon atau kata sandi salah.'], 401);
        }
        if (empty($user['password_hash'])) {
            jsonResponse([
                'error' => 'Akun awal belum memiliki kata sandi. Silakan buat kata sandi aktivasi.',
                'requiresActivation' => true,
            ], 409);
        }
        if (!password_verify($password, (string) $user['password_hash'])) {
            jsonResponse(['error' => 'Nomor telepon atau kata sandi salah.'], 401);
        }
        unset($user['password_hash']);
        jsonResponse(['user' => $user, 'token' => signAuthToken($user)]);
    }

    if ($route === 'auth/claim-account' && $method === 'POST') {
        $phone = preg_replace('/[\s-]/', '', trim((string) ($body['phone_number'] ?? '')));
        $password = (string) ($body['password'] ?? '');
        if (!$phone || strlen($password) < 6) {
            jsonResponse(['error' => 'Nomor telepon dan kata sandi baru minimal 6 karakter wajib diisi.'], 400);
        }
        $hash = password_hash($password, PASSWORD_BCRYPT);
        $upd = $pdo->prepare('UPDATE users SET password_hash = ? WHERE phone_number = ? AND password_hash IS NULL');
        $upd->execute([$hash, $phone]);
        if ($upd->rowCount() === 0) {
            jsonResponse(['error' => 'Akun tidak ditemukan atau sudah diaktifkan.'], 403);
        }
        $stmt = $pdo->prepare('SELECT user_id, full_name, phone_number, role, created_at FROM users WHERE phone_number = ? LIMIT 1');
        $stmt->execute([$phone]);
        $user = $stmt->fetch();
        jsonResponse(['user' => $user, 'token' => signAuthToken($user)]);
    }

    if ($route === 'gis/overview' && $method === 'GET') {
        $zonesRaw = $pdo->query('SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, created_at FROM flood_zones ORDER BY zone_id ASC')->fetchAll();
        $zones = array_map(fn($r) => [
            'zone_id' => (int) $r['zone_id'],
            'zone_name' => $r['zone_name'],
            'risk_level' => $r['risk_level'],
            'coordinates' => parseGeoJsonRing($r['boundary_geojson']),
            'created_at' => $r['created_at'],
        ], $zonesRaw);

        $stationsRaw = $pdo->query('SELECT ws.station_id, ws.zone_id, fz.zone_name, ws.station_name, ws.water_level_cm, ws.status, ST_AsGeoJSON(ws.location) AS loc_geojson, ws.updated_at FROM water_stations ws LEFT JOIN flood_zones fz ON fz.zone_id = ws.zone_id ORDER BY ws.station_id ASC')->fetchAll();
        $stations = array_map(fn($r) => array_merge([
            'station_id' => (int) $r['station_id'],
            'zone_id' => (int) $r['zone_id'],
            'zone_name' => $r['zone_name'],
            'station_name' => $r['station_name'],
            'water_level_cm' => (int) $r['water_level_cm'],
            'status' => $r['status'],
            'updated_at' => $r['updated_at'],
        ], parseGeoJsonPoint($r['loc_geojson'])), $stationsRaw);

        $sheltersRaw = $pdo->query('SELECT es.shelter_id, es.zone_id, fz.zone_name, es.shelter_name, es.capacity, es.status, ST_AsGeoJSON(es.location) AS loc_geojson FROM evacuation_shelters es LEFT JOIN flood_zones fz ON fz.zone_id = es.zone_id ORDER BY es.shelter_id ASC')->fetchAll();
        $shelters = array_map(fn($r) => array_merge([
            'shelter_id' => (int) $r['shelter_id'],
            'zone_id' => $r['zone_id'] !== null ? (int) $r['zone_id'] : null,
            'zone_name' => $r['zone_name'],
            'shelter_name' => $r['shelter_name'],
            'capacity' => (int) $r['capacity'],
            'status' => $r['status'],
        ], parseGeoJsonPoint($r['loc_geojson'])), $sheltersRaw);

        $reportsRaw = $pdo->query('SELECT ir.report_id, ir.user_id, u.full_name AS reporter_name, ir.zone_id, fz.zone_name, ir.area_name, ir.description, ir.water_depth_cm, ir.status, ir.verified_by, v.full_name AS verifier_name, ST_AsGeoJSON(ir.location) AS loc_geojson, ir.reported_at FROM incident_reports ir JOIN users u ON u.user_id = ir.user_id JOIN flood_zones fz ON fz.zone_id = ir.zone_id LEFT JOIN users v ON v.user_id = ir.verified_by ORDER BY ir.reported_at DESC, ir.report_id DESC')->fetchAll();
        $reports = array_map(fn($r) => array_merge([
            'report_id' => (int) $r['report_id'],
            'user_id' => (int) $r['user_id'],
            'reporter_name' => $r['reporter_name'],
            'zone_id' => (int) $r['zone_id'],
            'zone_name' => $r['zone_name'],
            'area_name' => $r['area_name'],
            'description' => $r['description'],
            'water_depth_cm' => (int) $r['water_depth_cm'],
            'status' => $r['status'],
            'verified_by' => $r['verified_by'] !== null ? (int) $r['verified_by'] : null,
            'verifier_name' => $r['verifier_name'],
            'reported_at' => $r['reported_at'],
        ], parseGeoJsonPoint($r['loc_geojson'])), $reportsRaw);

        $stats = [
            'totalZones' => count($zones),
            'highOrCriticalZones' => count(array_filter($zones, fn($z) => in_array($z['risk_level'], ['HIGH', 'CRITICAL'], true))),
            'totalStations' => count($stations),
            'alertOrDangerStations' => count(array_filter($stations, fn($s) => in_array($s['status'], ['ALERT', 'DANGER'], true))),
            'totalReports' => count($reports),
            'pendingReports' => count(array_filter($reports, fn($r) => $r['status'] === 'PENDING')),
            'totalShelters' => count($shelters),
            'openShelters' => count(array_filter($shelters, fn($s) => $s['status'] === 'OPEN')),
            'openCapacity' => array_sum(array_map(fn($s) => $s['status'] === 'OPEN' ? $s['capacity'] : 0, $shelters)),
        ];

        jsonResponse(compact('stats', 'zones', 'stations', 'shelters', 'reports'));
    }

    if ($route === 'reports' && $method === 'POST') {
        $user = requireAuthUser(['CITIZEN', 'OFFICER', 'ADMIN']);
        $desc = trim((string) ($body['description'] ?? ''));
        $areaName = isset($body['area_name']) ? mb_substr(trim((string) $body['area_name']), 0, 150) : null;
        $depth = (int) ($body['water_depth_cm'] ?? -1);
        $lat = $body['lat'] ?? null;
        $lon = $body['lon'] ?? null;
        $zoneId = (int) ($body['zone_id'] ?? 0);

        if (strlen($desc) < 5 || $depth < 0 || !isValidLatLon($lat, $lon)) {
            jsonResponse(['error' => 'Deskripsi, tinggi genangan (>= 0), dan koordinat wajib valid.'], 400);
        }
        $wkt = toPointWkt((float) $lat, (float) $lon);
        if ($zoneId <= 0) {
            $zStmt = $pdo->prepare("SELECT zone_id FROM flood_zones WHERE ST_Contains(boundary, ST_GeomFromText(?, 4326, 'axis-order=long-lat')) LIMIT 1");
            $zStmt->execute([$wkt]);
            $found = $zStmt->fetch();
            $zoneId = $found ? (int) $found['zone_id'] : 1;
        }
        $ins = $pdo->prepare("INSERT INTO incident_reports (user_id, zone_id, area_name, description, water_depth_cm, status, location) VALUES (?, ?, ?, ?, ?, 'PENDING', ST_GeomFromText(?, 4326, 'axis-order=long-lat'))");
        $ins->execute([(int) $user['user_id'], $zoneId, $areaName ?: null, $desc, $depth, $wkt]);
        jsonResponse(['report_id' => (int) $pdo->lastInsertId()], 201);
    }

    if (preg_match('#^reports/(\d+)/status$#', $route, $m) && ($method === 'PATCH' || $method === 'POST')) {
        $user = requireAuthUser(['OFFICER', 'ADMIN']);
        $reportId = (int) $m[1];
        $status = (string) ($body['status'] ?? '');
        if (!in_array($status, ['PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED'], true)) {
            jsonResponse(['error' => 'Status laporan tidak valid.'], 400);
        }
        $upd = $pdo->prepare('UPDATE incident_reports SET status = ?, verified_by = ? WHERE report_id = ?');
        $upd->execute([$status, (int) $user['user_id'], $reportId]);
        jsonResponse(['updated' => true]);
    }

    if (preg_match('#^stations/(\d+)$#', $route, $m) && ($method === 'PUT' || $method === 'POST')) {
        requireAuthUser(['OFFICER', 'ADMIN']);
        $stationId = (int) $m[1];
        $level = (int) ($body['water_level_cm'] ?? -1);
        $status = (string) ($body['status'] ?? '');
        if ($level < 0 || !in_array($status, ['NORMAL', 'ALERT', 'DANGER'], true)) {
            jsonResponse(['error' => 'Ketinggian air dan status pos pantau wajib valid.'], 400);
        }
        $upd = $pdo->prepare('UPDATE water_stations SET water_level_cm = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE station_id = ?');
        $upd->execute([$level, $status, $stationId]);
        jsonResponse(['updated' => true]);
    }

    if ($route === 'stations' && $method === 'POST') {
        requireAuthUser(['ADMIN']);
        $zoneId = (int) ($body['zone_id'] ?? 0);
        $name = trim((string) ($body['station_name'] ?? ''));
        $level = (int) ($body['water_level_cm'] ?? 0);
        $status = (string) ($body['status'] ?? 'NORMAL');
        $lat = $body['lat'] ?? null;
        $lon = $body['lon'] ?? null;
        if ($zoneId <= 0 || strlen($name) < 3 || !isValidLatLon($lat, $lon)) {
            jsonResponse(['error' => 'Data pos pantau tidak valid.'], 400);
        }
        $ins = $pdo->prepare("INSERT INTO water_stations (zone_id, station_name, water_level_cm, status, location) VALUES (?, ?, ?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))");
        $ins->execute([$zoneId, $name, $level, $status, toPointWkt((float) $lat, (float) $lon)]);
        jsonResponse(['station_id' => (int) $pdo->lastInsertId()], 201);
    }

    if (preg_match('#^shelters/(\d+)$#', $route, $m) && ($method === 'PUT' || $method === 'POST')) {
        requireAuthUser(['OFFICER', 'ADMIN']);
        $shelterId = (int) $m[1];
        $status = (string) ($body['status'] ?? '');
        if (!in_array($status, ['OPEN', 'FULL', 'CLOSED'], true)) {
            jsonResponse(['error' => 'Status tempat evakuasi tidak valid.'], 400);
        }
        $upd = $pdo->prepare('UPDATE evacuation_shelters SET status = ? WHERE shelter_id = ?');
        $upd->execute([$status, $shelterId]);
        jsonResponse(['updated' => true]);
    }

    if ($route === 'shelters' && $method === 'POST') {
        requireAuthUser(['ADMIN']);
        $zoneId = !empty($body['zone_id']) ? (int) $body['zone_id'] : null;
        $name = trim((string) ($body['shelter_name'] ?? ''));
        $capacity = (int) ($body['capacity'] ?? 0);
        $status = (string) ($body['status'] ?? 'OPEN');
        $lat = $body['lat'] ?? null;
        $lon = $body['lon'] ?? null;
        if (strlen($name) < 3 || $capacity <= 0 || !isValidLatLon($lat, $lon)) {
            jsonResponse(['error' => 'Data tempat evakuasi tidak valid.'], 400);
        }
        $ins = $pdo->prepare("INSERT INTO evacuation_shelters (zone_id, shelter_name, capacity, status, location) VALUES (?, ?, ?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))");
        $ins->execute([$zoneId, $name, $capacity, $status, toPointWkt((float) $lat, (float) $lon)]);
        jsonResponse(['shelter_id' => (int) $pdo->lastInsertId()], 201);
    }

    if ($route === 'zones' && $method === 'POST') {
        requireAuthUser(['ADMIN']);
        $name = trim((string) ($body['zone_name'] ?? ''));
        $risk = (string) ($body['risk_level'] ?? '');
        $coords = $body['coordinates'] ?? [];
        if (strlen($name) < 3 || !in_array($risk, ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], true) || !is_array($coords) || count($coords) < 3) {
            jsonResponse(['error' => 'Data zona banjir dan poligon tidak valid.'], 400);
        }
        $ins = $pdo->prepare("INSERT INTO flood_zones (zone_name, risk_level, boundary) VALUES (?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))");
        $ins->execute([$name, $risk, toPolygonWkt($coords)]);
        jsonResponse(['zone_id' => (int) $pdo->lastInsertId()], 201);
    }

    if ($route === 'users' && $method === 'GET') {
        requireAuthUser(['ADMIN']);
        $rows = $pdo->query('SELECT user_id, full_name, phone_number, role, created_at, (password_hash IS NOT NULL) AS has_password FROM users ORDER BY user_id ASC')->fetchAll();
        jsonResponse(['users' => $rows]);
    }

    if (preg_match('#^users/(\d+)/role$#', $route, $m) && ($method === 'PATCH' || $method === 'POST')) {
        $admin = requireAuthUser(['ADMIN']);
        $targetId = (int) $m[1];
        $role = (string) ($body['role'] ?? '');
        if (!in_array($role, ['CITIZEN', 'OFFICER', 'ADMIN'], true)) {
            jsonResponse(['error' => 'Peran tidak valid.'], 400);
        }
        if ($targetId === (int) $admin['user_id'] && $role !== 'ADMIN') {
            jsonResponse(['error' => 'Admin tidak dapat menurunkan perannya sendiri.'], 400);
        }
        $upd = $pdo->prepare('UPDATE users SET role = ? WHERE user_id = ?');
        $upd->execute([$role, $targetId]);
        jsonResponse(['updated' => true]);
    }

    jsonResponse(['error' => 'Endpoint API tidak ditemukan.'], 404);
} catch (Throwable $e) {
    jsonResponse(['error' => 'Kesalahan server: ' . $e->getMessage()], 500);
}
