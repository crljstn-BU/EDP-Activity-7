USE rootstock;

-- Insert Classifications
INSERT INTO CLASSIFICATION (class_Name) VALUES ('Fruit-Bearing Trees'), ('Ornamental'), ('Forest Trees');

-- Get IDs
SET @c_fruit = (SELECT class_ID FROM CLASSIFICATION WHERE class_Name = 'Fruit-Bearing Trees' LIMIT 1);
SET @c_ornam = (SELECT class_ID FROM CLASSIFICATION WHERE class_Name = 'Ornamental' LIMIT 1);
SET @c_fores = (SELECT class_ID FROM CLASSIFICATION WHERE class_Name = 'Forest Trees' LIMIT 1);

-- Insert Fruit-Bearing
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_StockQuantity, plant_last_restocked_at) VALUES
(@c_fruit, 'Indian mango', 150.00, 40, CURRENT_TIMESTAMP),
(@c_fruit, 'Grafted Chico', 200.00, 30, CURRENT_TIMESTAMP),
(@c_fruit, 'Grafted Lanzones', 200.00, 25, CURRENT_TIMESTAMP),
(@c_fruit, 'Rambutan', 180.00, 45, CURRENT_TIMESTAMP),
(@c_fruit, 'Latexless Langka', 250.00, 20, CURRENT_TIMESTAMP),
(@c_fruit, 'Grafted Avocado', 180.00, 50, CURRENT_TIMESTAMP);

-- Insert Ornamental
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_StockQuantity, plant_last_restocked_at) VALUES
(@c_ornam, 'Bougainvillea', 120.00, 60, CURRENT_TIMESTAMP),
(@c_ornam, 'Chinese Bamboo', 250.00, 25, CURRENT_TIMESTAMP),
(@c_ornam, 'Pine tree', 300.00, 15, CURRENT_TIMESTAMP),
(@c_ornam, 'Snake plant', 100.00, 80, CURRENT_TIMESTAMP),
(@c_ornam, 'African talisay', 220.00, 30, CURRENT_TIMESTAMP),
(@c_ornam, 'Palawan cherry blossom', 350.00, 10, CURRENT_TIMESTAMP);

-- Insert Forest Trees
INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_StockQuantity, plant_last_restocked_at) VALUES
(@c_fores, 'Narra', 25.00, 70, CURRENT_TIMESTAMP),
(@c_fores, 'Kamagong', 30.00, 50, CURRENT_TIMESTAMP),
(@c_fores, 'Mahogany', 20.00, 100, CURRENT_TIMESTAMP);
