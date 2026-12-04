-- EMS demo extras (after ems-demo.sql and the dummy price year): the twin, the site drawing,
-- and the decarbonisation simulation on the priced year. Fixture data only.

SET @org := (SELECT tenantId FROM Sites WHERE id = 9003);

-- The site digital twin is licensed per organisation.
INSERT INTO Entitlements (tenantId, siteId, `key`, enabled, reason, createdAt, updatedAt)
SELECT @org, NULL, 'twin', 1, 'demo recording', NOW(), NOW() FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Entitlements WHERE tenantId = @org AND siteId IS NULL AND `key` = 'twin');

-- The decarbonisation simulation runs on the dummy price year (the fixture's own year has no prices).
UPDATE SimulationInputParameters SET year = 2025 WHERE customer LIKE '%industrial decarbonisation';

-- The fixture's commercial twin ("warehouse and offices") belongs to the operator's own
-- organisation; give it to the demo customer, so the twin sits beside its simulations.
SET @sim := (SELECT id FROM SimulationInputParameters WHERE customer LIKE 'Twin demo%warehouse%' LIMIT 1);
UPDATE SimulationInputParameters SET tenantId = @org, customer = 'Brouwerij De Kade — warehouse and offices' WHERE id = @sim;
UPDATE SimulationScenarios SET tenantId = @org WHERE simulationId = @sim;
UPDATE SimulationSites      SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationSitePlans  SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationTwins      SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationPlanElements SET tenantId = @org WHERE planId IN (SELECT id FROM SimulationSitePlans WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim));
UPDATE SimulationAssetPVs      SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationAssetESSes    SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationAssetCPACs    SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationAssetHeatPumps SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationAssetWinds    SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE SimulationAssetInverters SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);
UPDATE simulation_asset_cables SET tenantId = @org WHERE scenarioId IN (SELECT id FROM SimulationScenarios WHERE simulationId = @sim);

-- The site drawing (brewhouse-site.svg, copied into the EMS's upload folder by ems-demo.sh)
-- with every device pinned on it and its live card placed beside it.
INSERT INTO SiteVisuals (siteId, filename, originalName, mimeType, sizeBytes, createdAt, updatedAt)
VALUES (9003, 'site-9003-demo.svg', 'brewhouse-site.svg', 'image/svg+xml', NULL, NOW(), NOW())
ON DUPLICATE KEY UPDATE filename = VALUES(filename), mimeType = VALUES(mimeType), updatedAt = NOW();
SET @vis := (SELECT id FROM SiteVisuals WHERE siteId = 9003);
DELETE FROM SiteVisualAssets WHERE siteVisualId = @vis;
INSERT INTO SiteVisualAssets (siteVisualId, assetId, xPct, yPct, label, infoXPct, infoYPct, infoWPct, infoHPct, infoSide, createdAt, updatedAt)
SELECT @vis, a.id, p.x, p.y, p.label, p.ix, p.iy, 18, 13, p.side, NOW(), NOW()
FROM Assets a JOIN (
  SELECT 'GRID-9003' n, 11 x, 16 y, 'Grid connection' label, 22 ix, 4 iy, 'right' side UNION ALL
  SELECT 'PV-9003-1', 40, 57, 'Carport solar', 44, 33, 'right' UNION ALL
  SELECT 'BESS-9003-1', 76, 66, 'Battery', 56, 84, 'left' UNION ALL
  SELECT 'HP-9003-1', 22, 26, 'Heat pump', 1, 38, 'right' UNION ALL
  SELECT 'CP-9003-1', 24, 67, 'Charge points', 1, 84, 'right'
) p ON p.n = a.name
WHERE a.siteId = 9003;

-- The decarbonisation case, sized so each step tells: carport solar (curtailed at negative
-- prices rather than exporting into them) and a battery big enough to shift the evening peak.
UPDATE SimulationScenarios SET curtail = 1
WHERE pvLoad = 1 AND simulationId = (SELECT id FROM SimulationInputParameters WHERE customer LIKE '%industrial decarbonisation');
UPDATE SimulationScenarios SET name = '+ Carport solar'
WHERE name = '+ Rooftop PV' AND simulationId = (SELECT id FROM SimulationInputParameters WHERE customer LIKE '%industrial decarbonisation');
UPDATE SimulationAssetPVs SET requestedPower = 300, name = 'Carport solar'
WHERE scenarioId IN (SELECT s.id FROM SimulationScenarios s JOIN SimulationInputParameters i ON i.id = s.simulationId WHERE i.customer LIKE '%industrial decarbonisation');
UPDATE SimulationAssetESSes SET batterySize = 400, requestedPower = 200
WHERE scenarioId IN (SELECT s.id FROM SimulationScenarios s JOIN SimulationInputParameters i ON i.id = s.simulationId WHERE i.customer LIKE '%industrial decarbonisation');
