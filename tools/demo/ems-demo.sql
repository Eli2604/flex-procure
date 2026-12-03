-- Presentation tidy-up of the EMS's own fixture data, for the showcase video only.
-- Runs against the throwaway demo database that ems-demo.sh creates — never a real one.

-- Fixture names carry a "TEST — " / "DEMO — " prefix; the video doesn't need it.
UPDATE Sites SET name = SUBSTRING(name, 8) WHERE name LIKE 'TEST — %' OR name LIKE 'DEMO — %';
-- Brouwerij De Kade's sites, named as FleX Procure's demo names them (same site ids).
UPDATE Sites SET name = 'Antwerpen brewhouse', address = 'Kaaistraat 3, 2000 Antwerpen' WHERE id = 9003;
UPDATE Sites SET name = 'Genk bottling plant (CHP)', address = 'Kanaalweg 5, 3600 Genk', customer = 'Brouwerij De Kade',
  customerId = (SELECT id FROM Customers WHERE name = 'Brouwerij De Kade' LIMIT 1) WHERE id = 9005;
UPDATE Sites SET name = 'Roeselare warehouse (wind + PV)' WHERE id = 9009;
UPDATE Sites SET name = 'Genk e-truck depot' WHERE id = 9010;
-- "Test 3, 2000 Antwerpen" → a street name.
UPDATE Sites SET address = CONCAT(ELT(CAST(SUBSTRING(address, 6, 1) AS UNSIGNED), 'Havenlaan', 'Dok Noord', 'Kaaistraat', 'Vaartstraat', 'Kanaalweg', 'Ringlaan'), ' ', SUBSTRING(address, 6))
  WHERE address LIKE 'Test %';
UPDATE Customers SET name = 'Riothermie Zuid' WHERE name = 'QE Test Tenant';

-- The agent chat is licensed per organisation; the fixture licenses it per site only.
INSERT INTO Entitlements (tenantId, siteId, `key`, enabled, reason, createdAt, updatedAt)
SELECT s.tenantId, NULL, k.k, 1, 'demo recording', NOW(), NOW()
FROM (SELECT tenantId FROM Sites WHERE id = 9003) s
JOIN (SELECT 'agents.ops' k UNION SELECT 'agents.market' UNION SELECT 'agents.infeasibility' UNION SELECT 'agents.portfolio') k
WHERE NOT EXISTS (SELECT 1 FROM Entitlements e WHERE e.tenantId = s.tenantId AND e.siteId IS NULL AND e.`key` = k.k);

-- Day-ahead prices: the real price history isn't redistributable (see the EMS's seeders README),
-- so the optimiser gets a made-up quarter-hour curve: night base, morning and evening peaks,
-- a midday solar dip — 35 days back and 2 days ahead.
SET SESSION max_recursive_iterations = 10000;
INSERT IGNORE INTO SpotPrices (price, datetime, biddingZone, createdAt, updatedAt)
WITH RECURSIVE q(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM q WHERE n < 96 * 37 - 1)
SELECT ROUND(75 + 55 * EXP(-POW((h - 8) / 1.6, 2)) + 95 * EXP(-POW((h - 18.5) / 1.8, 2)) - 70 * EXP(-POW((h - 13) / 2.2, 2))
             + 12 * SIN(d * 1.7) + 6 * SIN(n * 0.37), 2), t, 'BE', NOW(), NOW()
FROM (SELECT n, DATE_ADD(DATE_SUB(UTC_DATE(), INTERVAL 35 DAY), INTERVAL n * 15 MINUTE) AS t,
             ((n MOD 96) / 4 + 1) AS h, FLOOR(n / 96) AS d FROM q) x;

-- A pretend hub for the brewhouse: ems-live-feed.mjs pushes its live readings and answers as
-- the hub's local API on 127.0.0.1:3199, so the EMS shows the site online with live values.
DELETE FROM DeviceLinks WHERE homeyId IN ('demo-hub-9003', '127.0.0.1:3199');
INSERT INTO DeviceLinks (siteId, tenantId, deviceType, homeyId, apiToken, deviceId, label, createdAt, updatedAt)
SELECT s.id, s.tenantId, 'home_assistant', '127.0.0.1:3199', 'demo', 'sensor.grid_power', 'Demo hub (recording)', NOW(), NOW() FROM Sites s WHERE s.id = 9003;
