-- RootStock Database Schema & Default Admin Setup
-- Compatible with SQLite and portable SQL (No XAMPP or MySQL daemon required)

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS CUSTOMER (
  customer_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_Fname TEXT,
  customer_Lname TEXT,
  customer_contactNo TEXT,
  customer_address TEXT,
  customer_created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS CLASSIFICATION (
  class_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  class_Name TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS PLANT (
  plant_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  class_ID INTEGER NOT NULL,
  plant_Name TEXT NOT NULL,
  plant_Price NUMERIC NOT NULL,
  plant_CostPrice NUMERIC,
  plant_PreviousCostPrice NUMERIC,
  plant_PickupPrice NUMERIC,
  plant_ResellerPrice NUMERIC,
  plant_StockQuantity INTEGER NOT NULL DEFAULT 40,
  plant_last_restocked_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (class_ID) REFERENCES CLASSIFICATION (class_ID) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS PERSONNEL (
  personnel_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  first_Name TEXT NOT NULL,
  last_Name TEXT NOT NULL,
  contact_No TEXT,
  email TEXT,
  address TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS PLANT_ORDER (
  order_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_ID INTEGER NOT NULL,
  personnel_ID INTEGER,
  date_Ordered TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  order_status TEXT NOT NULL DEFAULT 'pending',
  order_discount NUMERIC DEFAULT 0,
  price_type TEXT DEFAULT 'retail',
  commission_amount NUMERIC DEFAULT 0,
  commission_rate NUMERIC DEFAULT 0.10,
  FOREIGN KEY (customer_ID) REFERENCES CUSTOMER (customer_ID) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (personnel_ID) REFERENCES PERSONNEL (personnel_ID) ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS ORDER_INCLUSION (
  inclusion_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  order_ID INTEGER NOT NULL,
  plant_ID INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price NUMERIC,
  cost_price NUMERIC,
  FOREIGN KEY (order_ID) REFERENCES PLANT_ORDER (order_ID) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (plant_ID) REFERENCES PLANT (plant_ID) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS ADMIN_ACCOUNTS (
  admin_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  first_Name TEXT,
  last_Name TEXT,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  address TEXT,
  phone_number TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS PASSWORD_RESET_REQUESTS (
  request_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  requested_user_ID INTEGER NOT NULL,
  requested_username TEXT NOT NULL,
  requested_email TEXT NOT NULL,
  requested_full_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  reviewed_at TEXT,
  reviewed_by_user_ID INTEGER,
  FOREIGN KEY (requested_user_ID) REFERENCES ADMIN_ACCOUNTS (admin_ID) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS EXPORT_HISTORY (
  export_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL,
  report_type TEXT NOT NULL,
  file_data BLOB NOT NULL,
  exported_by_admin_ID INTEGER NOT NULL,
  exported_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (exported_by_admin_ID) REFERENCES ADMIN_ACCOUNTS (admin_ID) ON DELETE CASCADE
);

-- Default Admin Account
INSERT OR IGNORE INTO ADMIN_ACCOUNTS (username, password_hash, first_Name, last_Name, email, status, address, phone_number)
VALUES ('admin', 'pbkdf2$100000$+iHZ55J2DC8sWou4sx/Cug==$E/T0y8Hm1d0MPGH4lmKNjhzUVu67AEqRFLvnfkcbsxw=', 'Justin', 'Tuazon', 'justin123@gmail.com', 'active', 'Legazpi City, Albay', '0917-123-4567');
