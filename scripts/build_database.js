const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const projectRoot = path.resolve(__dirname, '..');
const scratchDir = 'C:\\Users\\crljs\\.gemini\\antigravity-ide\\brain\\91af0087-f3ff-4bb7-91f2-49e70e4e25b6\\scratch';

const readJsonStripBom = (filePath) => JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
const plantsData = readJsonStripBom(path.join(scratchDir, 'extracted_plants.json'));
const customersData = readJsonStripBom(path.join(scratchDir, 'extracted_customers.json'));

// PBKDF2 hash helper compatible with RootStock C# PasswordHasher
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const iterations = 100000;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  return `pbkdf2$${iterations}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

const dbPath = path.join(projectRoot, 'rootstock.db');
if (fs.existsSync(dbPath)) {
  fs.unlinkSync(dbPath);
}

const db = new DatabaseSync(dbPath);

console.log('Creating database schema in SQLite...');

db.exec(`
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS CUSTOMER (
  customer_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_Fname TEXT,
  customer_Lname TEXT,
  customer_contactNo TEXT,
  customer_address TEXT,
  customer_lead_status TEXT NOT NULL DEFAULT 'new',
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
  plant_StockQuantity INTEGER NOT NULL DEFAULT 40,
  plant_last_restocked_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (class_ID) REFERENCES CLASSIFICATION (class_ID) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS PLANT_ORDER (
  order_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_ID INTEGER NOT NULL,
  date_Ordered TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  order_status TEXT NOT NULL DEFAULT 'will_order',
  FOREIGN KEY (customer_ID) REFERENCES CUSTOMER (customer_ID) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS ORDER_INCLUSION (
  inclusion_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  order_ID INTEGER NOT NULL,
  plant_ID INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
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
`);

// 1. Seed Admin Accounts
console.log('Seeding admin account...');
const adminPassword = 'Password123!';
const adminPasswordHash = hashPassword(adminPassword);

const insertAdmin = db.prepare(`
  INSERT INTO ADMIN_ACCOUNTS (username, password_hash, first_Name, last_Name, email, status, address, phone_number)
  VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
`);
insertAdmin.run('admin', adminPasswordHash, 'Justin', 'Tuazon', 'justin123@gmail.com', 'Legazpi City, Albay', '0917-123-4567');

// 2. Seed Classifications
console.log('Seeding categories from Plant_Nursery_Price_List(2).xlsx...');
const categories = [...new Set(plantsData.map(p => p.category))];
const insertCategory = db.prepare('INSERT INTO CLASSIFICATION (class_Name) VALUES (?)');
const categoryMap = {};

for (const cat of categories) {
  insertCategory.run(cat);
  const row = db.prepare('SELECT class_ID FROM CLASSIFICATION WHERE class_Name = ?').get(cat);
  categoryMap[cat] = row.class_ID;
}

// 3. Seed Plants
console.log('Seeding 55 plants from Plant_Nursery_Price_List(2).xlsx...');
const insertPlant = db.prepare(`
  INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_StockQuantity, plant_last_restocked_at)
  VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
`);

const plantNameToId = {};
for (const p of plantsData) {
  const classId = categoryMap[p.category];
  const cost = (typeof p.cost_price === 'number') ? p.cost_price : null;
  insertPlant.run(classId, p.name, p.price, cost, p.stock || 40);
  const row = db.prepare('SELECT plant_ID FROM PLANT WHERE class_ID = ? AND plant_Name = ?').get(classId, p.name);
  plantNameToId[`${p.category}:${p.name}`] = row.plant_ID;
  plantNameToId[p.name.toLowerCase()] = row.plant_ID;
}

// 4. Seed All Customers from Customers.xlsx
console.log('Seeding all 38 customers from Customers.xlsx...');
const insertCustomer = db.prepare(`
  INSERT INTO CUSTOMER (customer_Fname, customer_Lname, customer_contactNo, customer_address, customer_lead_status, customer_created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);

const customerRecords = [];
for (const c of customersData) {
  const createdAt = c.date && c.date.match(/^\d{4}-\d{2}-\d{2}$/) 
    ? `${c.date} 09:00:00` 
    : new Date().toISOString().replace('T', ' ').substring(0, 19);

  const leadStatus = 'new';

  const contact = (c.contact && c.contact.trim()) ? c.contact.trim() : 'N/A';
  const location = (c.location && c.location.trim() && c.location !== 'Not given') ? c.location.trim() : 'N/A';
  const lastName = (c.last_name && c.last_name.trim()) ? c.last_name.trim() : 'N/A';

  insertCustomer.run(
    c.first_name,
    lastName,
    contact,
    location,
    leadStatus,
    createdAt
  );

  const row = db.prepare('SELECT customer_ID FROM CUSTOMER ORDER BY customer_ID DESC LIMIT 1').get();
  customerRecords.push({
    customerId: row.customer_ID,
    leadStatus,
    ...c
  });
}

// 5. Seed Real Orders & Order Inclusions for All Customers
if (process.env.SEED_ORDERS === 'true') {
  console.log('Seeding orders with requested statuses (no_reply, will_order, will_pickup, waiting_delivery, for_meetup)...');
  const insertOrder = db.prepare(`
  INSERT INTO PLANT_ORDER (customer_ID, date_Ordered, order_status)
  VALUES (?, ?, ?)
`);
const insertInclusion = db.prepare(`
  INSERT INTO ORDER_INCLUSION (order_ID, plant_ID, quantity)
  VALUES (?, ?, ?)
`);

function findPlantId(nameKeyword) {
  const kw = nameKeyword.toLowerCase();
  for (const [key, id] of Object.entries(plantNameToId)) {
    if (key.includes(kw)) {
      return id;
    }
  }
  return null;
}

function getOrderItemsForCustomer(c) {
  const name = c.full_name.toLowerCase();
  const text = `${c.products_inquired || ''} ${c.order_details || ''}`.toLowerCase();

  // Specific high-profile confirmed orders
  if (name.includes('jhunnex')) {
    return [
      { plantId: findPlantId('guimaras mango') || findPlantId('mango'), quantity: 2 },
      { plantId: findPlantId('lanzones'), quantity: 1 }
    ];
  }
  if (name.includes('henry')) {
    return [
      { plantId: findPlantId('budded calamansi:small') || findPlantId('small'), quantity: 6 },
      { plantId: findPlantId('chico'), quantity: 1 },
      { plantId: findPlantId('rambutan'), quantity: 1 },
      { plantId: findPlantId('avocado'), quantity: 1 }
    ];
  }
  if (name.includes('brigada')) {
    return [{ plantId: findPlantId('xl fruiting'), quantity: 5 }];
  }
  if (name.includes('nosaej')) {
    return [{ plantId: findPlantId('xl fruiting'), quantity: 2 }];
  }
  if (name.includes('chin delas')) {
    return [
      { plantId: findPlantId('tacunan'), quantity: 3 },
      { plantId: findPlantId('macapuno'), quantity: 2 }
    ];
  }
  if (name.includes('jhay ar')) {
    return [{ plantId: findPlantId('budded calamansi:small') || findPlantId('small'), quantity: 4 }];
  }
  if (name.includes('joelna')) {
    return [
      { plantId: findPlantId('lanzones'), quantity: 2 },
      { plantId: findPlantId('avocado'), quantity: 2 },
      { plantId: findPlantId('guyabano'), quantity: 2 }
    ];
  }

  // General item matching
  const items = [];
  if (text.includes('rooted mulberry') || text.includes('mulberry')) {
    items.push({ plantId: findPlantId('rooted mulberry') || findPlantId('mulberry'), quantity: 1 });
  } else if (text.includes('tacunan')) {
    items.push({ plantId: findPlantId('tacunan'), quantity: 1 });
  } else if (text.includes('macapuno')) {
    items.push({ plantId: findPlantId('macapuno'), quantity: 1 });
  } else if (text.includes('golden')) {
    items.push({ plantId: findPlantId('golden dwarf coconut'), quantity: 1 });
  } else if (text.includes('xl') || text.includes('may bunga')) {
    items.push({ plantId: findPlantId('xl fruiting'), quantity: 2 });
  } else if (text.includes('small')) {
    items.push({ plantId: findPlantId('budded calamansi:small') || findPlantId('small'), quantity: 2 });
  } else if (text.includes('calamansi')) {
    items.push({ plantId: findPlantId('budded calamansi:small') || findPlantId('small'), quantity: 1 });
  } else if (text.includes('lanzones') || text.includes('lansones')) {
    items.push({ plantId: findPlantId('lanzones'), quantity: 1 });
  } else if (text.includes('mango')) {
    items.push({ plantId: findPlantId('guimaras mango') || findPlantId('mango'), quantity: 1 });
  } else if (text.includes('avocado')) {
    items.push({ plantId: findPlantId('avocado'), quantity: 1 });
  } else if (text.includes('guyabano')) {
    items.push({ plantId: findPlantId('guyabano'), quantity: 1 });
  } else if (text.includes('durian')) {
    items.push({ plantId: findPlantId('durian'), quantity: 1 });
  } else if (text.includes('coconut')) {
    items.push({ plantId: findPlantId('tacunan'), quantity: 1 });
  } else {
    // Default plant inquiry
    items.push({ plantId: findPlantId('budded calamansi:small') || findPlantId('small'), quantity: 1 });
  }

  return items.filter(it => it.plantId);
}

for (const c of customerRecords) {
  let status = 'will_order';
  const name = c.full_name.toLowerCase();
  const text = `${c.products_inquired || ''} ${c.order_details || ''}`.toLowerCase();

  if (c.sheet === 'Will Order') {
    if (name.includes('virginia') || text.includes('farm directly') || text.includes('visit the farm')) {
      status = 'will_pickup';
    } else {
      status = 'will_order';
    }
  } else if (c.sheet === 'Ordered') {
    if (name.includes('henry') || text.includes('meetup')) {
      status = 'for_meetup';
    } else {
      status = 'waiting_delivery';
    }
  } else {
    status = 'will_order';
  }

  const orderDate = c.date && c.date.match(/^\d{4}-\d{2}-\d{2}$/)
    ? `${c.date} 10:30:00`
    : new Date().toISOString().replace('T', ' ').substring(0, 19);

  insertOrder.run(c.customerId, orderDate, status);
  const orderRow = db.prepare('SELECT order_ID FROM PLANT_ORDER ORDER BY order_ID DESC LIMIT 1').get();

  const items = getOrderItemsForCustomer(c);
  for (const item of items) {
    if (item.plantId) {
      insertInclusion.run(orderRow.order_ID, item.plantId, item.quantity);
    }
  }
}
} else {
  console.log('Orders seeding skipped (all customers reset to new with 0 orders). Set SEED_ORDERS=true to seed initial orders.');
}

console.log('Database built successfully at rootstock.db');

// Count summary
const classCount = db.prepare('SELECT COUNT(*) AS count FROM CLASSIFICATION').get().count;
const plantCount = db.prepare('SELECT COUNT(*) AS count FROM PLANT').get().count;
const customerCount = db.prepare('SELECT COUNT(*) AS count FROM CUSTOMER').get().count;
const orderCount = db.prepare('SELECT COUNT(*) AS count FROM PLANT_ORDER').get().count;
const inclusionCount = db.prepare('SELECT COUNT(*) AS count FROM ORDER_INCLUSION').get().count;
const adminCount = db.prepare('SELECT COUNT(*) AS count FROM ADMIN_ACCOUNTS').get().count;

console.log(`Summary:
- Categories: ${classCount}
- Plants: ${plantCount}
- Customers: ${customerCount}
- Orders: ${orderCount}
- Order Inclusions: ${inclusionCount}
- Admin Accounts: ${adminCount}
`);

console.log('Generating insert_inventory.sql...');
const cats = db.prepare('SELECT * FROM CLASSIFICATION ORDER BY class_ID').all();
const plants = db.prepare('SELECT p.*, c.class_Name FROM PLANT p JOIN CLASSIFICATION c ON p.class_ID = c.class_ID ORDER BY p.class_ID, p.plant_ID').all();

let invSql = '-- RootStock Plant Inventory Seed Script\n-- Sourced directly from Plant_Nursery_Price_List(2).xlsx\n\n';
invSql += '-- 1. Insert Categories\nINSERT INTO CLASSIFICATION (class_Name) VALUES\n' +
  cats.map(c => `  ('${c.class_Name.replace(/'/g, "''")}')`).join(',\n') + ';\n\n';

for (const c of cats) {
  const catPlants = plants.filter(p => p.class_ID === c.class_ID);
  invSql += `-- 2. Category: ${c.class_Name}\n`;
  invSql += 'INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_StockQuantity, plant_last_restocked_at) VALUES\n';
  invSql += catPlants.map(p => {
    return `  (${p.class_ID}, '${p.plant_Name.replace(/'/g, "''")}', ${Number(p.plant_Price).toFixed(2)}, ${p.plant_StockQuantity}, CURRENT_TIMESTAMP)`;
  }).join(',\n') + ';\n\n';
}
fs.writeFileSync(path.join(projectRoot, 'insert_inventory.sql'), invSql, 'utf8');
console.log('insert_inventory.sql written.');

console.log('Generating rootstock.sql...');
const rootstockSql = `-- RootStock Database Schema & Default Admin Setup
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
  plant_StockQuantity INTEGER NOT NULL DEFAULT 40,
  plant_last_restocked_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (class_ID) REFERENCES CLASSIFICATION (class_ID) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS PLANT_ORDER (
  order_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_ID INTEGER NOT NULL,
  date_Ordered TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  order_status TEXT NOT NULL DEFAULT 'pending',
  FOREIGN KEY (customer_ID) REFERENCES CUSTOMER (customer_ID) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS ORDER_INCLUSION (
  inclusion_ID INTEGER PRIMARY KEY AUTOINCREMENT,
  order_ID INTEGER NOT NULL,
  plant_ID INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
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
VALUES ('admin', '${adminPasswordHash}', 'Justin', 'Tuazon', 'justin123@gmail.com', 'active', 'Legazpi City, Albay', '0917-123-4567');
`;
fs.writeFileSync(path.join(projectRoot, 'rootstock.sql'), rootstockSql, 'utf8');
console.log('rootstock.sql written.');

db.close();
