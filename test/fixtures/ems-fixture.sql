-- Minimal EMS-shaped database: the columns src/ems/schema.js reads, with the
-- real EMS table names. Two organisations (tenant 1 and 2) to prove EMS_TENANT_ID.
DROP DATABASE IF EXISTS ems_fx;
CREATE DATABASE ems_fx;
USE ems_fx;
CREATE TABLE Customers (id INT PRIMARY KEY, name VARCHAR(200), vatNumber VARCHAR(40), tenantId INT);
CREATE TABLE Sites (id INT PRIMARY KEY, name VARCHAR(200), address VARCHAR(300), lat FLOAT, lng FLOAT, customerId INT, customer VARCHAR(200), tenantId INT);
CREATE TABLE Assets (id INT PRIMARY KEY, siteId INT, type VARCHAR(40), name VARCHAR(200), ean VARCHAR(40), utilityType VARCHAR(40), controllable TINYINT(1), tenantId INT);
CREATE TABLE site_period_costs (id INT AUTO_INCREMENT PRIMARY KEY, siteId INT, periodKind VARCHAR(10), periodStart DATE, costEur DECIMAL(14,4), importKwh DECIMAL(14,3), injectionKwh DECIMAL(14,3), unitCostEurKwh DECIMAL(10,6), contractSource VARCHAR(40), complete TINYINT(1), tenantId INT);
CREATE TABLE SiteEnergyContracts (id INT PRIMARY KEY, siteId INT, supplier VARCHAR(100), startDate DATE, endDate DATE, priceType VARCHAR(20), variableIndex VARCHAR(40), utilityType VARCHAR(20), tenantId INT);
CREATE TABLE SpotPrices (id INT AUTO_INCREMENT PRIMARY KEY, price DECIMAL(10,3), datetime DATETIME, biddingZone VARCHAR(8));
CREATE TABLE TradingProductPrices (id INT AUTO_INCREMENT PRIMARY KEY, productName VARCHAR(60), tradeDate DATE, settlement DECIMAL(10,3), last DECIMAL(10,3));
CREATE TABLE Notifications (id INT AUTO_INCREMENT PRIMARY KEY, kind VARCHAR(40), severity VARCHAR(16), title VARCHAR(255), body TEXT, scope VARCHAR(40), dedupeKey VARCHAR(160), readAt DATETIME, audience VARCHAR(16), siteId INT, href VARCHAR(500), tenantId INT, createdAt DATETIME, updatedAt DATETIME);
-- A table the adapter must NOT be able to read:
CREATE TABLE Users (id INT PRIMARY KEY, email VARCHAR(200), passwordHash VARCHAR(200));

INSERT INTO Customers VALUES (1, 'Bakkerij Janssens', 'BE0123', 1), (2, 'Other Org Customer', 'BE0999', 2);
INSERT INTO Sites VALUES (10, 'Gent bakery', 'Kouter 1, Gent', 51.05, 3.72, 1, NULL, 1), (20, 'Luik plant', 'Rue 2, Liège', 50.63, 5.57, 2, NULL, 2);
INSERT INTO Assets VALUES (100, 10, 'Grid', 'Grid', '541448800000000010', 'electricity', 0, 1), (101, 10, 'Battery', 'BESS', NULL, NULL, 1, 1), (102, 10, 'PV', 'Roof', NULL, NULL, 0, 1), (200, 20, 'Grid', 'Grid', '541448800000000020', 'electricity', 0, 2);
INSERT INTO site_period_costs (siteId, periodKind, periodStart, costEur, importKwh, injectionKwh, unitCostEurKwh, contractSource, complete, tenantId) VALUES
  (10, 'month', '2026-09-01', 2900, 30000, 2000, 0.0967, 'contract', 1, 1),
  (10, 'month', '2026-10-01', 3100, 31000, 1500, 0.1, 'contract', 1, 1),
  (20, 'month', '2026-10-01', 99999, 900000, 0, 0.11, 'contract', 1, 2);
INSERT INTO SiteEnergyContracts VALUES (1, 10, 'Gamma Stroom', '2026-01-01', '2027-02-28', 'fixed', NULL, 'electricity', 1);
INSERT INTO TradingProductPrices (productName, tradeDate, settlement, last) VALUES ('CAL-27-BL', CURDATE() - INTERVAL 30 DAY, 90, 90), ('CAL-27-BL', CURDATE() - INTERVAL 1 DAY, 99, 99), ('CAL-28-BL', CURDATE() - INTERVAL 1 DAY, 85, 85);
CREATE TABLE Subcontractors (id INT PRIMARY KEY, name VARCHAR(200), vatNumber VARCHAR(40), contactName VARCHAR(200), email VARCHAR(200), phone VARCHAR(40), address VARCHAR(300), countryCode VARCHAR(2), trades JSON, preferenceRank INT, active TINYINT(1), notes TEXT, tenantId INT);
INSERT INTO Subcontractors (id, name, vatNumber, email, trades, active, tenantId) VALUES
  (1, 'Elektro Peeters BV', 'BE0456.789.123', 'info@peeters.be', '["electrical"]', 1, 1),
  (2, 'Other Org Installer', 'BE0999.999.999', 'x@y.be', '["pv"]', 1, 2);
