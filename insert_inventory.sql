-- RootStock Plant Inventory Seed Script
-- Sourced from PL_updated(1).xlsx
--
-- Price column semantics:
--   plant_Price        = Retail price (what customers pay)
--   plant_CostPrice    = Actual supplier/acquisition cost (from 'Retail Price' sheet, Supplier Price column)
--   plant_ResellerPrice = Reseller/wholesale price (not currently used in sales flow; kept for future context)
--
-- NOTE: Cacao and Pili entries named 'Grafted Cacao' / 'Grafted Pili' are extra DB-only entries
--       not present in the standard price list sheets; their cost prices remain from the original reseller sheet.

-- 1. Insert Categories
INSERT INTO CLASSIFICATION (class_Name) VALUES
  ('Budded Calamansi'),
  ('Dwarf Coconut'),
  ('Grafted'),
  ('Seedlings'),
  ('Cuttings'),
  ('Trees');

-- 2. Category: Budded Calamansi
--    Columns: class_ID, plant_Name, plant_Price (retail), plant_CostPrice (supplier), plant_ResellerPrice, plant_StockQuantity
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at) VALUES
  (1, 'Small',       50.00,  20.00,  28.00,  40, CURRENT_TIMESTAMP),
  (1, 'M',           80.00,  50.00,  60.00,  40, CURRENT_TIMESTAMP),
  (1, 'L Fruiting', 150.00,  90.00, 130.00,  40, CURRENT_TIMESTAMP),
  (1, 'XL Fruiting',200.00, 120.00, 160.00,  40, CURRENT_TIMESTAMP);

-- 2. Category: Dwarf Coconut
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at) VALUES
  (2, 'Tacunan',             200.00, 120.00, 150.00, 40, CURRENT_TIMESTAMP),
  (2, 'Macapuno',            280.00, 150.00, 230.00, 40, CURRENT_TIMESTAMP),
  (2, 'Golden Dwarf Coconut',280.00, 150.00, 230.00, 40, CURRENT_TIMESTAMP);

-- 2. Category: Grafted
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at) VALUES
  (3, 'Avocado',          200.00, 120.00, 160.00, 40, CURRENT_TIMESTAMP),
  (3, 'Catimon Mango',    280.00, 180.00, 180.00, 40, CURRENT_TIMESTAMP),
  (3, 'Mangosteen',       380.00, 150.00, 250.00, 40, CURRENT_TIMESTAMP),
  (3, 'Guimaras Mango',   200.00, 130.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Bangkok Santol',   215.00, 180.00, 180.00, 40, CURRENT_TIMESTAMP),
  (3, 'Giant Duhat',      200.00, 130.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Pomelo',           200.00, 120.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'American Lemon',   200.00, 120.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Dalandan',         150.00,  80.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Chico',            200.00, 130.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Guapple',          180.00,  50.00, 100.00, 40, CURRENT_TIMESTAMP),
  (3, 'Magic Fruit',      250.00,   NULL,   NULL, 40, CURRENT_TIMESTAMP),
  (3, 'Rambutan',         200.00, 120.00, 200.00, 40, CURRENT_TIMESTAMP),
  (3, 'Lanzones',         200.00, 120.00, 130.00, 40, CURRENT_TIMESTAMP),
  (3, 'Durian',           250.00, 130.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Macopa',           200.00, 120.00, 130.00, 40, CURRENT_TIMESTAMP),
  (3, 'Star Fruit',       180.00, 100.00, 120.00, 40, CURRENT_TIMESTAMP),
  (3, 'Kasoy',            200.00, 120.00, 140.00, 40, CURRENT_TIMESTAMP),
  (3, 'Pomegranate (XL)', 280.00, 180.00, 200.00, 40, CURRENT_TIMESTAMP),
  (3, 'Longgan',          350.00, 180.00, 250.00, 40, CURRENT_TIMESTAMP),
  (3, 'Rooted Mulberry',  180.00,  50.00, 150.00, 40, CURRENT_TIMESTAMP),
  (3, 'Apple Mango',      350.00, 180.00, 250.00, 40, CURRENT_TIMESTAMP),
  (3, 'King Mango',       350.00, 180.00, 250.00, 40, CURRENT_TIMESTAMP),
  (3, 'Queen Mango',      350.00, 180.00, 250.00, 40, CURRENT_TIMESTAMP);

-- 2. Category: Seedlings
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at) VALUES
  (4, 'Rambutan',         50.00,  10.00,  40.00, 40, CURRENT_TIMESTAMP),
  (4, 'Avocado',          80.00,  30.00,  60.00, 40, CURRENT_TIMESTAMP),
  (4, 'Santol',           50.00,  10.00,  40.00, 40, CURRENT_TIMESTAMP),
  (4, 'Guyabano',         50.00,  20.00,  40.00, 40, CURRENT_TIMESTAMP),
  (4, 'Langka',           50.00,   NULL,   NULL, 40, CURRENT_TIMESTAMP),
  (4, 'Pili',             50.00,  15.00,  35.00, 40, CURRENT_TIMESTAMP),
  (4, 'Berba',            50.00,  30.00,  40.00, 40, CURRENT_TIMESTAMP),
  (4, 'Latexless Langka', 200.00, 130.00, 160.00, 40, CURRENT_TIMESTAMP),
  (4, 'Red Guava',        200.00, 120.00, 150.00, 40, CURRENT_TIMESTAMP);

-- 2. Category: Cuttings
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at) VALUES
  (5, 'Mulberry',       25.00,   5.00,  10.00, 40, CURRENT_TIMESTAMP),
  (5, 'Dragon Fruit',   50.00,  20.00,  30.00, 40, CURRENT_TIMESTAMP),
  (5, 'Madre de Agua',  20.00,   5.00,  15.00, 40, CURRENT_TIMESTAMP),
  (5, 'Native Coconut', 80.00,  25.00,  45.00, 40, CURRENT_TIMESTAMP),
  (5, 'Marang',        200.00, 120.00, 150.00, 40, CURRENT_TIMESTAMP),
  (5, 'Lakatan',       200.00,  50.00, 130.00, 40, CURRENT_TIMESTAMP),
  (5, 'Latundan',      200.00,  50.00, 120.00, 40, CURRENT_TIMESTAMP),
  (5, 'Paminta',       120.00,  60.00,  80.00, 40, CURRENT_TIMESTAMP),
  (5, 'Laurel',        350.00, 120.00, 250.00, 40, CURRENT_TIMESTAMP);

-- 2. Category: Trees
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at) VALUES
  (6, 'Narra',               25.00,   5.00,  10.00, 40, CURRENT_TIMESTAMP),
  (6, 'Mahogany (2-3 ft)',   30.00,   5.00,  10.00, 40, CURRENT_TIMESTAMP),
  (6, 'Kamagong',            20.00,   5.00,  20.00, 40, CURRENT_TIMESTAMP),
  (6, 'Baligang',            20.00,   5.00,  20.00, 40, CURRENT_TIMESTAMP),
  (6, 'Coffee Robusta',      20.00,   5.00,  15.00, 40, CURRENT_TIMESTAMP),
  (6, 'Pine Tree (XL, 4 ft)',800.00, 500.00, 600.00, 40, CURRENT_TIMESTAMP);
