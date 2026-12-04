const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const dbPath = path.join(__dirname, '..', 'rootstock.db');
const db = new DatabaseSync(dbPath);

console.log('Connecting to database:', dbPath);

// 1. Delete all order items and orders
const delInclusions = db.prepare('DELETE FROM ORDER_INCLUSION').run();
console.log(`Deleted ${delInclusions.changes} rows from ORDER_INCLUSION.`);

const delOrders = db.prepare('DELETE FROM PLANT_ORDER').run();
console.log(`Deleted ${delOrders.changes} rows from PLANT_ORDER.`);

// Reset autoincrement for orders
try {
  db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('PLANT_ORDER', 'ORDER_INCLUSION')").run();
  console.log('Reset sqlite_sequence for PLANT_ORDER and ORDER_INCLUSION.');
} catch (e) {
  console.log('sqlite_sequence note:', e.message);
}

// 2. Reset all customers to 'new' status
const updateCust = db.prepare("UPDATE CUSTOMER SET customer_lead_status = 'new'").run();
console.log(`Updated ${updateCust.changes} customers to lead_status = 'new'.`);

// 3. Verify
const remainingOrders = db.prepare('SELECT COUNT(*) as count FROM PLANT_ORDER').get().count;
const remainingInclusions = db.prepare('SELECT COUNT(*) as count FROM ORDER_INCLUSION').get().count;
const customerStatuses = db.prepare('SELECT customer_lead_status, COUNT(*) as count FROM CUSTOMER GROUP BY customer_lead_status').all();

console.log('Verification:');
console.log('- Remaining orders in PLANT_ORDER:', remainingOrders);
console.log('- Remaining items in ORDER_INCLUSION:', remainingInclusions);
console.log('- Customer statuses breakdown:', customerStatuses);

db.close();
