const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const url = require('node:url');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 5096;
const DB_PATH = path.join(__dirname, 'rootstock.db');
const ADMIN_EMAIL = 'justin123@gmail.com';
const SESSION_SECRET = 'rootstock-super-secret-key-2026';

// Initialize SQLite database
if (!fs.existsSync(DB_PATH)) {
  console.error(`Database file not found at ${DB_PATH}. Run "node scripts/build_database.js" first.`);
}
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');

// Automatic schema migration for order discount, price tier, snapshot pricing, and personnel commissions
try {
  // Ensure PERSONNEL table exists
  db.exec(`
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
  `);

  const orderCols = db.prepare('PRAGMA table_info(PLANT_ORDER)').all().map(c => c.name);
  if (!orderCols.includes('order_discount')) {
    db.exec('ALTER TABLE PLANT_ORDER ADD COLUMN order_discount NUMERIC DEFAULT 0;');
  }
  if (!orderCols.includes('price_type')) {
    db.exec("ALTER TABLE PLANT_ORDER ADD COLUMN price_type TEXT DEFAULT 'retail';");
  }
  if (!orderCols.includes('personnel_ID')) {
    db.exec('ALTER TABLE PLANT_ORDER ADD COLUMN personnel_ID INTEGER REFERENCES PERSONNEL(personnel_ID);');
  }
  if (!orderCols.includes('commission_amount')) {
    db.exec('ALTER TABLE PLANT_ORDER ADD COLUMN commission_amount NUMERIC DEFAULT 0;');
  }
  if (!orderCols.includes('commission_rate')) {
    db.exec('ALTER TABLE PLANT_ORDER ADD COLUMN commission_rate NUMERIC DEFAULT 0.10;');
  }

  const inclusionCols = db.prepare('PRAGMA table_info(ORDER_INCLUSION)').all().map(c => c.name);
  if (!inclusionCols.includes('unit_price')) {
    db.exec('ALTER TABLE ORDER_INCLUSION ADD COLUMN unit_price NUMERIC;');
  }
  if (!inclusionCols.includes('cost_price')) {
    db.exec('ALTER TABLE ORDER_INCLUSION ADD COLUMN cost_price NUMERIC;');
  }

  const plantCols = db.prepare('PRAGMA table_info(PLANT)').all().map(c => c.name);
  if (!plantCols.includes('plant_PickupPrice')) {
    db.exec('ALTER TABLE PLANT ADD COLUMN plant_PickupPrice NUMERIC;');
  }
  if (!plantCols.includes('plant_ResellerPrice')) {
    db.exec('ALTER TABLE PLANT ADD COLUMN plant_ResellerPrice NUMERIC;');
  }
  if (!plantCols.includes('plant_PreviousCostPrice')) {
    db.exec('ALTER TABLE PLANT ADD COLUMN plant_PreviousCostPrice NUMERIC;');
  }

  const custCols = db.prepare('PRAGMA table_info(CUSTOMER)').all().map(c => c.name);
  if (!custCols.includes('customer_lead_status')) {
    db.exec("ALTER TABLE CUSTOMER ADD COLUMN customer_lead_status TEXT DEFAULT 'new';");
  }

  // Backfill ORDER_INCLUSION snapshot prices if null
  db.exec(`
    UPDATE ORDER_INCLUSION
    SET unit_price = (SELECT plant_Price FROM PLANT WHERE PLANT.plant_ID = ORDER_INCLUSION.plant_ID)
    WHERE unit_price IS NULL;

    UPDATE ORDER_INCLUSION
    SET cost_price = (SELECT plant_CostPrice FROM PLANT WHERE PLANT.plant_ID = ORDER_INCLUSION.plant_ID)
    WHERE cost_price IS NULL;
  `);

  // Seed initial personnel if table is empty
  const countRow = db.prepare('SELECT COUNT(*) as count FROM PERSONNEL').get();
  if (!countRow || countRow.count === 0) {
    const insertSeed = db.prepare(`
      INSERT INTO PERSONNEL (first_Name, last_Name, contact_No, email, address, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertSeed.run('Juan', 'Dela Cruz', '0917-555-0101', 'juan.delacruz@rootstock.local', 'Legazpi City, Albay', 'active');
    insertSeed.run('Maria', 'Santos', '0918-555-0202', 'maria.santos@rootstock.local', 'Daraga, Albay', 'active');
    insertSeed.run('Rico', 'Navarro', '0919-555-0303', 'rico.navarro@rootstock.local', 'Camalig, Albay', 'active');
  }
} catch (migErr) {
  console.error('Schema migration check error:', migErr.message);
}


// Password hashing compatible with PasswordHasher.cs
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const iterations = 100000;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  return `pbkdf2$${iterations}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  if (!stored.startsWith('pbkdf2$')) {
    return password === stored;
  }
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const iterations = parseInt(parts[1], 10);
  const salt = Buffer.from(parts[2], 'base64');
  const expectedHash = Buffer.from(parts[3], 'base64');
  const actualHash = crypto.pbkdf2Sync(password, salt, iterations, expectedHash.length, 'sha256');
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

// Session Helpers
function createSessionToken(user) {
  const payload = JSON.stringify({
    userId: user.admin_ID,
    username: user.username,
    email: user.email,
    role: user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user',
    ts: Date.now()
  });
  const b64 = Buffer.from(payload).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    return JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (rc) {
    rc.split(';').forEach((cookie) => {
      const parts = cookie.split('=');
      list[parts.shift().trim()] = decodeURI(parts.join('='));
    });
  }
  return list;
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return 'N/A';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'N/A';
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const year = String(d.getFullYear()).slice(-2);
  return `${month}/${day}/${year}`;
}

function normalizeFullName(first, last) {
  const f = String(first || '').trim();
  const l = String(last || '').trim();
  const cleanF = (f.toLowerCase() === 'n/a') ? '' : f;
  const cleanL = (l.toLowerCase() === 'n/a') ? '' : l;
  return `${cleanF} ${cleanL}`.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  const token = cookies['RootStock.Auth'];
  const session = verifySessionToken(token);
  if (!session) return null;
  
  const user = db.prepare('SELECT * FROM ADMIN_ACCOUNTS WHERE admin_ID = ? AND status = ?')
    .get(session.userId, 'active');
  if (!user) return null;
  
  return {
    userId: user.admin_ID,
    username: user.username,
    email: user.email,
    role: user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user',
    firstName: user.first_Name || '',
    lastName: user.last_Name || '',
    address: user.address || '',
    phoneNumber: user.phone_number || ''
  };
}

// Request helpers
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': 'http://localhost:5096',
    'Access-Control-Allow-Credentials': 'true',
    ...headers
  });
  res.end(body);
}

function sendError(res, statusCode, message, errors = null) {
  sendJson(res, statusCode, {
    success: false,
    message,
    errors: errors || undefined
  });
}

// Content Type mapping
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

function serveStaticFile(req, res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('500 Internal Server Error');
      }
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    }
  });
}

// HTTP Server
const server = http.createServer(async (req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    return res.end();
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const method = req.method;

  try {
    // -------------------------------------------------------------
    // API ENDPOINTS
    // -------------------------------------------------------------
    if (pathname.startsWith('/api/')) {
      // 1. Health
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { success: true, message: 'RootStock API is running.' });
      }

      // 2. Auth: Register
      if (pathname === '/api/auth/register' && method === 'POST') {
        const body = await readJsonBody(req);
        const email = (body.email || '').trim();
        const password = body.password || '';

        if (!email || !password) {
          return sendError(res, 400, 'Email and password are required.');
        }

        const existing = db.prepare('SELECT admin_ID FROM ADMIN_ACCOUNTS WHERE email = ? COLLATE NOCASE').get(email);
        if (existing) {
          return sendError(res, 400, 'An account with that email already exists.', {
            email: ['That email address is already registered.']
          });
        }

        const emailUserPart = email.split('@')[0].replace(/[^a-zA-Z0-9]/g, '');
        let username = emailUserPart || 'user';
        let uCheck = db.prepare('SELECT admin_ID FROM ADMIN_ACCOUNTS WHERE username = ? COLLATE NOCASE').get(username);
        let counter = 1;
        while (uCheck) {
          username = `${emailUserPart}${counter++}`;
          uCheck = db.prepare('SELECT admin_ID FROM ADMIN_ACCOUNTS WHERE username = ? COLLATE NOCASE').get(username);
        }

        const pwdHash = hashPassword(password);
        db.prepare(`
          INSERT INTO ADMIN_ACCOUNTS (username, password_hash, email, status)
          VALUES (?, ?, ?, 'active')
        `).run(username, pwdHash, email);

        const newUser = db.prepare('SELECT * FROM ADMIN_ACCOUNTS WHERE username = ?').get(username);
        return sendJson(res, 201, {
          success: true,
          message: `Account created successfully. Your username is ${username}. Redirecting to login...`,
          data: {
            userId: newUser.admin_ID,
            username: newUser.username,
            email: newUser.email,
            role: newUser.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user'
          }
        });
      }

      // 3. Auth: Login
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        const identifier = (body.loginIdentifier || '').trim();
        const password = body.password || '';

        if (!identifier || !password) {
          return sendError(res, 400, 'Please provide both username/email and password.');
        }

        const user = db.prepare(`
          SELECT * FROM ADMIN_ACCOUNTS
          WHERE (username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE)
        `).get(identifier, identifier);

        if (!user || !verifyPassword(password, user.password_hash)) {
          return sendError(res, 401, 'Invalid username/email or password.');
        }

        if (user.status !== 'active') {
          return sendError(res, 403, 'Your account is inactive. Please contact an administrator.');
        }

        const token = createSessionToken(user);
        const cookieHeader = `RootStock.Auth=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`;

        return sendJson(res, 200, {
          success: true,
          message: `Welcome back, ${user.username}.`,
          data: {
            userId: user.admin_ID,
            username: user.username,
            email: user.email,
            role: user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user',
            firstName: user.first_Name || '',
            lastName: user.last_Name || '',
            address: user.address || '',
            phoneNumber: user.phone_number || ''
          }
        }, { 'Set-Cookie': cookieHeader });
      }

      // 4. Auth: Logout
      if (pathname === '/api/auth/logout' && method === 'POST') {
        return sendJson(res, 200, { success: true, message: 'Logged out successfully.' }, {
          'Set-Cookie': 'RootStock.Auth=; Path=/; HttpOnly; Max-Age=0'
        });
      }

      // 5. Auth: Password Reset Request
      if (pathname === '/api/auth/password-reset-requests' && method === 'POST') {
        const body = await readJsonBody(req);
        const email = (body.email || '').trim();
        if (!email) return sendError(res, 400, 'Email is required.');

        const user = db.prepare('SELECT * FROM ADMIN_ACCOUNTS WHERE email = ? COLLATE NOCASE').get(email);
        if (!user) {
          return sendError(res, 404, 'No account found with that email address.');
        }

        const fullName = `${user.first_Name || ''} ${user.last_Name || ''}`.trim() || user.username;
        db.prepare(`
          INSERT INTO PASSWORD_RESET_REQUESTS (requested_user_ID, requested_username, requested_email, requested_full_name, status)
          VALUES (?, ?, ?, ?, 'pending')
        `).run(user.admin_ID, user.username, user.email, fullName);

        return sendJson(res, 201, {
          success: true,
          message: 'Password reset request submitted. Please wait for an administrator to review it.'
        });
      }

      // Auth Required for all following endpoints
      const currentUser = getAuthenticatedUser(req);
      if (!currentUser) {
        return sendError(res, 401, 'Unauthorized');
      }

      // 6. Profile Me
      if (pathname === '/api/profile/me') {
        if (method === 'GET') {
          return sendJson(res, 200, {
            success: true,
            data: currentUser
          });
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          db.prepare(`
            UPDATE ADMIN_ACCOUNTS
            SET first_Name = ?, last_Name = ?, address = ?, phone_number = ?
            WHERE admin_ID = ?
          `).run(
            body.firstName || null,
            body.lastName || null,
            body.address || null,
            body.phoneNumber || null,
            currentUser.userId
          );

          if (body.newPassword) {
            const newHash = hashPassword(body.newPassword);
            db.prepare('UPDATE ADMIN_ACCOUNTS SET password_hash = ? WHERE admin_ID = ?')
              .run(newHash, currentUser.userId);
          }

          const updated = db.prepare('SELECT * FROM ADMIN_ACCOUNTS WHERE admin_ID = ?').get(currentUser.userId);
          return sendJson(res, 200, {
            success: true,
            message: 'Profile updated successfully.',
            data: {
              userId: updated.admin_ID,
              username: updated.username,
              email: updated.email,
              role: updated.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user',
              firstName: updated.first_Name || '',
              lastName: updated.last_Name || '',
              address: updated.address || '',
              phoneNumber: updated.phone_number || ''
            }
          });
        }
        if (method === 'DELETE') {
          db.prepare('DELETE FROM ADMIN_ACCOUNTS WHERE admin_ID = ?').run(currentUser.userId);
          return sendJson(res, 200, { success: true, message: 'Account deleted successfully.' }, {
            'Set-Cookie': 'RootStock.Auth=; Path=/; HttpOnly; Max-Age=0'
          });
        }
      }

      if (pathname === '/api/profile/me/deactivate' && method === 'POST') {
        db.prepare('UPDATE ADMIN_ACCOUNTS SET status = "inactive" WHERE admin_ID = ?').run(currentUser.userId);
        return sendJson(res, 200, { success: true, message: 'Account deactivated.' }, {
          'Set-Cookie': 'RootStock.Auth=; Path=/; HttpOnly; Max-Age=0'
        });
      }

      // 7. Customers
      if (pathname === '/api/customers/batch' && method === 'POST') {
        const body = await readJsonBody(req);
        const rawList = Array.isArray(body) ? body : (Array.isArray(body?.customers) ? body.customers : []);

        if (!rawList.length) {
          return sendError(res, 400, 'Please provide at least one customer to add.');
        }

        const validCustomers = [];
        const skipped = [];
        const existingNames = new Set();
        const batchNames = new Set();

        const allExisting = db.prepare('SELECT customer_Fname as f, customer_Lname as l FROM CUSTOMER').all();
        allExisting.forEach(row => {
          const norm = normalizeFullName(row.f, row.l);
          if (norm) existingNames.add(norm);
        });

        for (let i = 0; i < rawList.length; i++) {
          const item = rawList[i];
          const fName = (item?.firstName || '').trim() || 'N/A';
          const lName = (item?.lastName || '').trim() || 'N/A';
          const contact = (item?.contactNumber || '').trim() || 'N/A';
          const address = (item?.address || '').trim() || 'N/A';
          const leadStatus = (item?.leadStatus || 'new').trim().toLowerCase() || 'new';

          if (fName === 'N/A' && lName === 'N/A' && contact === 'N/A' && address === 'N/A') {
            continue;
          }

          if (fName === 'N/A' && lName === 'N/A') {
            skipped.push(`Row ${i + 1}: Customer name is required.`);
            continue;
          }

          if (fName.length > 45 || lName.length > 45) {
            skipped.push(`Row ${i + 1}: Customer names must be 45 characters or fewer.`);
            continue;
          }

          if (contact !== 'N/A' && contact.length > 30) {
            skipped.push(`Row ${i + 1}: Contact number must be 30 characters or fewer.`);
            continue;
          }

          if (address !== 'N/A' && address.length > 160) {
            skipped.push(`Row ${i + 1}: Address must be 160 characters or fewer.`);
            continue;
          }

          const norm = normalizeFullName(fName, lName);
          const displayName = `${fName === 'N/A' ? '' : fName} ${lName === 'N/A' ? '' : lName}`.trim() || `${fName} ${lName}`;
          if (norm && batchNames.has(norm)) {
            return sendError(res, 400, `Duplicate customer "${displayName}" appears multiple times in batch.`);
          }
          if (norm) batchNames.add(norm);

          if (norm && existingNames.has(norm)) {
            skipped.push(`Customer "${displayName}" already exists.`);
            continue;
          }

          validCustomers.push({ fName, lName, contact, address, leadStatus });
        }

        if (validCustomers.length === 0) {
          return sendError(res, 400, skipped.length ? skipped.join(' ') : 'No valid customers provided.');
        }

        const insertStmt = db.prepare(`
          INSERT INTO CUSTOMER (customer_Fname, customer_Lname, customer_contactNo, customer_address, customer_lead_status, customer_created_at)
          VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
        `);

        const createdList = [];
        for (const cust of validCustomers) {
          const info = insertStmt.run(cust.fName, cust.lName, cust.contact, cust.address, cust.leadStatus);
          const inserted = db.prepare('SELECT * FROM CUSTOMER WHERE customer_ID = ?').get(info.lastInsertRowid);

          const savedFirst = (inserted.customer_Fname || '').trim() || 'N/A';
          const savedLast = (inserted.customer_Lname || '').trim() || 'N/A';
          const savedFull = (savedFirst !== 'N/A' && savedLast !== 'N/A') 
            ? `${savedFirst} ${savedLast}` 
            : (savedFirst !== 'N/A' ? savedFirst : (savedLast !== 'N/A' ? savedLast : 'N/A'));

          createdList.push({
            customerId: inserted.customer_ID,
            formattedCustomerId: String(inserted.customer_ID).padStart(3, '0'),
            firstName: savedFirst,
            lastName: savedLast,
            fullName: savedFull,
            contactNumber: (inserted.customer_contactNo || '').trim() || 'N/A',
            address: (inserted.customer_address || '').trim() || 'N/A',
            leadStatus: inserted.customer_lead_status || 'new',
            createdAt: inserted.customer_created_at,
            dateAdded: formatDisplayDate(inserted.customer_created_at)
          });
        }

        return sendJson(res, 201, {
          success: true,
          message: `Successfully added ${createdList.length} customer(s).${skipped.length ? ` (${skipped.length} skipped)` : ''}`,
          addedCount: createdList.length,
          skippedCount: skipped.length,
          data: createdList,
          errors: skipped
        });
      }

      if (pathname === '/api/customers') {
        if (method === 'GET') {
          const query = (parsedUrl.query.query || '').trim().toLowerCase();
          const rows = db.prepare(`
            SELECT customer_ID, customer_Fname, customer_Lname, customer_contactNo, customer_address, customer_lead_status, customer_created_at
            FROM CUSTOMER
            ORDER BY customer_created_at DESC, customer_ID DESC
          `).all();

          let customers = rows.map((r) => {
            const fName = (r.customer_Fname || '').trim() || 'N/A';
            const lName = (r.customer_Lname || '').trim() || 'N/A';
            const fullName = `${fName} ${lName}`.replace(/N\/A\s*N\/A/g, 'N/A').trim() || 'Valued Customer';
            const createdAt = r.customer_created_at || new Date().toISOString();
            return {
              customerId: r.customer_ID,
              formattedCustomerId: String(r.customer_ID).padStart(3, '0'),
              firstName: fName,
              lastName: lName,
              fullName: (fName !== 'N/A' && lName !== 'N/A') ? `${fName} ${lName}` : (fName !== 'N/A' ? fName : (lName !== 'N/A' ? lName : 'N/A')),
              contactNumber: (r.customer_contactNo || '').trim() || 'N/A',
              address: (r.customer_address || '').trim() || 'N/A',
              leadStatus: r.customer_lead_status || 'new',
              createdAt,
              dateAdded: formatDisplayDate(createdAt)
            };
          });

          if (query) {
            customers = customers.filter(c => 
              c.fullName.toLowerCase().includes(query) ||
              c.formattedCustomerId.includes(query) ||
              c.contactNumber.toLowerCase().includes(query) ||
              c.address.toLowerCase().includes(query) ||
              c.leadStatus.toLowerCase().includes(query) ||
              c.dateAdded.toLowerCase().includes(query)
            );
          }

          return sendJson(res, 200, {
            success: true,
            message: 'Customers loaded successfully.',
            data: customers
          });
        }

        if (method === 'POST') {
          const body = await readJsonBody(req);
          const fName = (body.firstName || '').trim() || 'N/A';
          const lName = (body.lastName || '').trim() || 'N/A';
          const contact = (body.contactNumber || '').trim() || 'N/A';
          const address = (body.address || '').trim() || 'N/A';
          const leadStatus = (body.leadStatus || 'new').trim().toLowerCase() || 'new';

          if (fName === 'N/A' && lName === 'N/A') {
            return sendError(res, 400, 'Customer name is required.');
          }

          const existingCust = db.prepare(`
            SELECT customer_ID, customer_Fname, customer_Lname FROM CUSTOMER
          `).all();

          const newNorm = normalizeFullName(fName, lName);
          const duplicate = newNorm ? existingCust.find(c => normalizeFullName(c.customer_Fname, c.customer_Lname) === newNorm) : null;

          if (duplicate) {
            const displayName = `${fName === 'N/A' ? '' : fName} ${lName === 'N/A' ? '' : lName}`.trim();
            return sendError(res, 400, `A customer named "${displayName}" already exists.`);
          }

          db.prepare(`
            INSERT INTO CUSTOMER (customer_Fname, customer_Lname, customer_contactNo, customer_address, customer_lead_status, customer_created_at)
            VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
          `).run(fName, lName, contact, address, leadStatus);

          const inserted = db.prepare('SELECT * FROM CUSTOMER ORDER BY customer_ID DESC LIMIT 1').get();
          const savedFirst = (inserted.customer_Fname || '').trim() || 'N/A';
          const savedLast = (inserted.customer_Lname || '').trim() || 'N/A';
          const savedFull = (savedFirst !== 'N/A' && savedLast !== 'N/A') 
            ? `${savedFirst} ${savedLast}` 
            : (savedFirst !== 'N/A' ? savedFirst : (savedLast !== 'N/A' ? savedLast : 'N/A'));

          return sendJson(res, 201, {
            success: true,
            message: 'Customer created successfully.',
            data: {
              customerId: inserted.customer_ID,
              formattedCustomerId: String(inserted.customer_ID).padStart(3, '0'),
              firstName: savedFirst,
              lastName: savedLast,
              fullName: savedFull,
              contactNumber: (inserted.customer_contactNo || '').trim() || 'N/A',
              address: (inserted.customer_address || '').trim() || 'N/A',
              leadStatus: inserted.customer_lead_status || 'new',
              createdAt: inserted.customer_created_at,
              dateAdded: formatDisplayDate(inserted.customer_created_at)
            }
          });
        }

        if (method === 'DELETE') {
          const body = await readJsonBody(req);
          const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(id => Number.isInteger(id) && id > 0) : [];
          if (ids.length === 0) {
            return sendError(res, 400, 'No customer IDs provided for deletion.');
          }

          for (const id of ids) {
            const orders = db.prepare('SELECT order_ID FROM PLANT_ORDER WHERE customer_ID = ?').all(id);
            for (const o of orders) {
              db.prepare('DELETE FROM ORDER_INCLUSION WHERE order_ID = ?').run(o.order_ID);
            }
            db.prepare('DELETE FROM PLANT_ORDER WHERE customer_ID = ?').run(id);
            db.prepare('DELETE FROM CUSTOMER WHERE customer_ID = ?').run(id);
          }

          return sendJson(res, 200, {
            success: true,
            message: `${ids.length} customer(s) deleted successfully.`
          });
        }
      }

      const customerIdMatch = pathname.match(/^\/api\/customers\/(\d+)$/);
      if (customerIdMatch && method === 'GET') {
        const id = parseInt(customerIdMatch[1], 10);
        const r = db.prepare('SELECT * FROM CUSTOMER WHERE customer_ID = ?').get(id);
        if (!r) return sendError(res, 404, 'Customer not found.');
        const fName = (r.customer_Fname || '').trim() || 'N/A';
        const lName = (r.customer_Lname || '').trim() || 'N/A';
        const fullName = (fName !== 'N/A' && lName !== 'N/A') ? `${fName} ${lName}` : (fName !== 'N/A' ? fName : (lName !== 'N/A' ? lName : 'N/A'));
        return sendJson(res, 200, {
          success: true,
          data: {
            customerId: r.customer_ID,
            formattedCustomerId: String(r.customer_ID).padStart(3, '0'),
            firstName: fName,
            lastName: lName,
            fullName,
            contactNumber: (r.customer_contactNo || '').trim() || 'N/A',
            address: (r.customer_address || '').trim() || 'N/A',
            leadStatus: r.customer_lead_status || 'new',
            createdAt: r.customer_created_at,
            dateAdded: formatDisplayDate(r.customer_created_at)
          }
        });
      }

      if (customerIdMatch && method === 'PUT') {
        const id = parseInt(customerIdMatch[1], 10);
        const body = await readJsonBody(req);
        const fName = (body.firstName || '').trim() || 'N/A';
        const lName = (body.lastName || '').trim() || 'N/A';

        if (fName !== 'N/A' || lName !== 'N/A') {
          const existingCust = db.prepare(`
            SELECT customer_ID, customer_Fname, customer_Lname FROM CUSTOMER WHERE customer_ID != ?
          `).all(id);

          const newNorm = normalizeFullName(fName, lName);
          const duplicate = newNorm ? existingCust.find(c => normalizeFullName(c.customer_Fname, c.customer_Lname) === newNorm) : null;

          if (duplicate) {
            const displayName = `${fName === 'N/A' ? '' : fName} ${lName === 'N/A' ? '' : lName}`.trim();
            return sendError(res, 400, `A customer named "${displayName}" already exists.`);
          }
        }

        db.prepare(`
          UPDATE CUSTOMER
          SET customer_Fname = ?, customer_Lname = ?, customer_contactNo = ?, customer_address = ?
          WHERE customer_ID = ?
        `).run(
          fName,
          lName,
          (body.contactNumber || '').trim() || 'N/A',
          (body.address || '').trim() || 'N/A',
          id
        );

        if (body.leadStatus) {
          db.prepare('UPDATE CUSTOMER SET customer_lead_status = ? WHERE customer_ID = ?').run(body.leadStatus, id);
        }

        return sendJson(res, 200, { success: true, message: 'Customer updated successfully.' });
      }

      if (customerIdMatch && method === 'DELETE') {
        const id = parseInt(customerIdMatch[1], 10);
        const orders = db.prepare('SELECT order_ID FROM PLANT_ORDER WHERE customer_ID = ?').all(id);
        for (const o of orders) {
          db.prepare('DELETE FROM ORDER_INCLUSION WHERE order_ID = ?').run(o.order_ID);
        }
        db.prepare('DELETE FROM PLANT_ORDER WHERE customer_ID = ?').run(id);
        db.prepare('DELETE FROM CUSTOMER WHERE customer_ID = ?').run(id);
        return sendJson(res, 200, { success: true, message: 'Customer deleted successfully.' });
      }

      const customerLeadStatusMatch = pathname.match(/^\/api\/customers\/(\d+)\/lead-status$/);
      if (customerLeadStatusMatch && method === 'PUT') {
        const id = parseInt(customerLeadStatusMatch[1], 10);
        const body = await readJsonBody(req);
        const leadStatus = (body.leadStatus || '').trim().toLowerCase();
        if (!['new', 'no_reply', 'converted'].includes(leadStatus)) {
          return sendError(res, 400, 'Invalid lead status. Must be new, no_reply, or converted.');
        }
        db.prepare('UPDATE CUSTOMER SET customer_lead_status = ? WHERE customer_ID = ?').run(leadStatus, id);
        return sendJson(res, 200, {
          success: true,
          message: 'Customer lead status updated successfully.',
          data: {
            customerId: id,
            leadStatus
          }
        });
      }

      const customerOrdersMatch = pathname.match(/^\/api\/customers\/(\d+)\/orders$/);
      if (customerOrdersMatch && method === 'GET') {
        const custId = parseInt(customerOrdersMatch[1], 10);
        const rows = db.prepare(`
          SELECT
            o.order_ID,
            o.customer_ID,
            o.date_Ordered,
            o.order_status,
            COALESCE(o.order_discount, 0) AS order_discount,
            COALESCE(o.price_type, 'retail') AS price_type,
            c.customer_Fname,
            c.customer_Lname,
            c.customer_contactNo,
            c.customer_address
          FROM PLANT_ORDER o
          JOIN CUSTOMER c ON o.customer_ID = c.customer_ID
          WHERE o.customer_ID = ?
          ORDER BY o.date_Ordered DESC, o.order_ID DESC
        `).all(custId);

        const data = rows.map(o => {
          const inclusions = db.prepare(`
            SELECT
              oi.quantity,
              oi.unit_price,
              oi.cost_price,
              p.plant_ID,
              p.plant_Name,
              p.plant_Price,
              p.plant_CostPrice
            FROM ORDER_INCLUSION oi
            JOIN PLANT p ON oi.plant_ID = p.plant_ID
            WHERE oi.order_ID = ?
          `).all(o.order_ID);

          const items = inclusions.map(i => {
            const unitPrice = (i.unit_price !== null && i.unit_price !== undefined) ? Number(i.unit_price) : Number(i.plant_Price);
            const rawCost = (i.cost_price !== null && i.cost_price !== undefined) ? i.cost_price : i.plant_CostPrice;
            const isNumericCost = rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost));
            const costPrice = isNumericCost ? Number(rawCost) : null;
            const lineTotal = unitPrice * i.quantity;
            const unitProfit = costPrice !== null ? (unitPrice - costPrice) : null;
            const lineProfit = unitProfit !== null ? (unitProfit * i.quantity) : null;

            return {
              plantId: i.plant_ID,
              plantName: i.plant_Name,
              quantity: i.quantity,
              unitPrice,
              costPrice,
              lineTotal,
              unitProfit,
              lineProfit
            };
          });

          const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
          const discount = Number(o.order_discount || 0);
          const totalAmount = Math.max(0, subtotal - discount);
          const totalCost = items.reduce((sum, item) => sum + (item.costPrice !== null ? item.costPrice * item.quantity : 0), 0);
          const totalProfit = totalAmount - totalCost;

          return {
            orderId: o.order_ID,
            customerId: o.customer_ID,
            customerName: `${o.customer_Fname || ''} ${o.customer_Lname || ''}`.trim() || 'Valued Customer',
            contactNumber: o.customer_contactNo || '',
            address: o.customer_address || '',
            dateOrdered: o.date_Ordered,
            orderDate: o.date_Ordered,
            formattedDate: formatDisplayDate(o.date_Ordered),
            status: o.order_status,
            subtotal,
            discount,
            priceType: o.price_type,
            amount: totalAmount,
            totalAmount: totalAmount,
            totalCost,
            profit: totalProfit,
            totalProfit,
            formattedAmount: `PHP ${totalAmount.toFixed(2)}`,
            formattedTotalCost: `PHP ${totalCost.toFixed(2)}`,
            formattedTotalProfit: `PHP ${totalProfit.toFixed(2)}`,
            formattedProfit: `PHP ${totalProfit.toFixed(2)}`,
            items
          };
        });

        return sendJson(res, 200, { success: true, data });
      }

      // 8. Inventory
      if (pathname === '/api/inventory') {
        if (method === 'GET') {
          const rows = db.prepare(`
            SELECT p.plant_ID, p.plant_Name, p.plant_Price, p.plant_CostPrice, p.plant_PreviousCostPrice, p.plant_PickupPrice, p.plant_ResellerPrice, p.plant_StockQuantity, c.class_Name, p.plant_last_restocked_at
            FROM PLANT p
            JOIN CLASSIFICATION c ON p.class_ID = c.class_ID
            ORDER BY p.class_ID ASC, p.plant_ID ASC
          `).all();

          const data = rows.map((r) => {
            const retailPrice = Number(r.plant_Price);
            const pickupPrice = (r.plant_PickupPrice !== null && r.plant_PickupPrice !== undefined)
              ? Number(r.plant_PickupPrice)
              : Math.round(retailPrice * 0.95);
            const resellerPrice = (r.plant_ResellerPrice !== null && r.plant_ResellerPrice !== undefined)
              ? Number(r.plant_ResellerPrice)
              : Math.round(retailPrice * 0.85);

            return {
              plantId: r.plant_ID,
              plantName: (r.plant_Name || '').trim() || 'N/A',
              price: retailPrice,
              pickupPrice,
              resellerPrice,
              costPrice: (r.plant_CostPrice !== null && r.plant_CostPrice !== undefined) ? Number(r.plant_CostPrice) : 'N/A',
              previousCostPrice: (r.plant_PreviousCostPrice !== null && r.plant_PreviousCostPrice !== undefined) ? Number(r.plant_PreviousCostPrice) : null,
              stockQuantity: r.plant_StockQuantity,
              classificationName: (r.class_Name || '').trim() || 'N/A',
              lastRestockedAt: r.plant_last_restocked_at
            };
          });

          return sendJson(res, 200, { success: true, data });
        }

        if (method === 'POST') {
          const body = await readJsonBody(req);
          const plantName = (body.plantName || '').trim() || 'N/A';
          const categoryName = (body.classificationName || '').trim() || 'N/A';
          const price = (body.price !== undefined && body.price !== null && body.price !== '' && !isNaN(parseFloat(body.price))) ? parseFloat(body.price) : 0;
          const costPrice = (body.costPrice !== undefined && body.costPrice !== null && body.costPrice !== '' && !isNaN(parseFloat(body.costPrice))) ? parseFloat(body.costPrice) : null;
          const pickupPrice = (body.pickupPrice !== undefined && body.pickupPrice !== null && body.pickupPrice !== '' && !isNaN(parseFloat(body.pickupPrice))) ? parseFloat(body.pickupPrice) : null;
          const resellerPrice = (body.resellerPrice !== undefined && body.resellerPrice !== null && body.resellerPrice !== '' && !isNaN(parseFloat(body.resellerPrice))) ? parseFloat(body.resellerPrice) : null;
          const stock = (body.stockQuantity !== undefined && body.stockQuantity !== null && body.stockQuantity !== '' && !isNaN(parseInt(body.stockQuantity, 10))) ? parseInt(body.stockQuantity, 10) : 0;

          if (plantName === 'N/A') {
            return sendError(res, 400, 'Product name is required.');
          }

          const existingPlant = db.prepare('SELECT plant_ID FROM PLANT WHERE LOWER(TRIM(plant_Name)) = LOWER(TRIM(?))').get(plantName);
          if (existingPlant) {
            return sendError(res, 400, `A product named "${plantName}" already exists.`);
          }

          let cat = db.prepare('SELECT class_ID FROM CLASSIFICATION WHERE class_Name = ?').get(categoryName);
          if (!cat) {
            db.prepare('INSERT INTO CLASSIFICATION (class_Name) VALUES (?)').run(categoryName);
            cat = db.prepare('SELECT class_ID FROM CLASSIFICATION WHERE class_Name = ?').get(categoryName);
          }

          db.prepare(`
            INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_CostPrice, plant_PickupPrice, plant_ResellerPrice, plant_StockQuantity, plant_last_restocked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
          `).run(cat.class_ID, plantName, price, costPrice, pickupPrice, resellerPrice, stock);

          const inserted = db.prepare('SELECT * FROM PLANT ORDER BY plant_ID DESC LIMIT 1').get();
          return sendJson(res, 201, {
            success: true,
            message: 'Product created successfully.',
            data: {
              plantId: inserted.plant_ID,
              plantName: inserted.plant_Name,
              price: Number(inserted.plant_Price),
              pickupPrice: inserted.plant_PickupPrice !== null ? Number(inserted.plant_PickupPrice) : Math.round(Number(inserted.plant_Price) * 0.95),
              resellerPrice: inserted.plant_ResellerPrice !== null ? Number(inserted.plant_ResellerPrice) : Math.round(Number(inserted.plant_Price) * 0.85),
              costPrice: (inserted.plant_CostPrice !== null && inserted.plant_CostPrice !== undefined) ? Number(inserted.plant_CostPrice) : 'N/A',
              stockQuantity: inserted.plant_StockQuantity,
              classificationName: categoryName
            }
          });
        }

        if (method === 'DELETE') {
          const body = await readJsonBody(req);
          const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(id => Number.isInteger(id) && id > 0) : [];
          if (ids.length === 0) {
            return sendError(res, 400, 'No product IDs provided for deletion.');
          }

          for (const id of ids) {
            db.prepare('DELETE FROM ORDER_INCLUSION WHERE plant_ID = ?').run(id);
            db.prepare('DELETE FROM PLANT WHERE plant_ID = ?').run(id);
          }

          return sendJson(res, 200, {
            success: true,
            message: `${ids.length} product(s) deleted successfully.`
          });
        }
      }

      const plantIdMatch = pathname.match(/^\/api\/inventory\/(\d+)$/);
      if (plantIdMatch && method === 'PUT') {
        const id = parseInt(plantIdMatch[1], 10);
        const body = await readJsonBody(req);
        const plantName = (body.plantName || '').trim() || 'N/A';
        const categoryName = (body.classificationName || '').trim() || 'N/A';
        const price = (body.price !== undefined && body.price !== null && body.price !== '' && !isNaN(parseFloat(body.price))) ? parseFloat(body.price) : 0;
        const costPrice = (body.costPrice !== undefined && body.costPrice !== null && body.costPrice !== '' && !isNaN(parseFloat(body.costPrice))) ? parseFloat(body.costPrice) : null;
        const pickupPrice = (body.pickupPrice !== undefined && body.pickupPrice !== null && body.pickupPrice !== '' && !isNaN(parseFloat(body.pickupPrice))) ? parseFloat(body.pickupPrice) : null;
        const resellerPrice = (body.resellerPrice !== undefined && body.resellerPrice !== null && body.resellerPrice !== '' && !isNaN(parseFloat(body.resellerPrice))) ? parseFloat(body.resellerPrice) : null;
        const stock = (body.stockQuantity !== undefined && body.stockQuantity !== null && body.stockQuantity !== '' && !isNaN(parseInt(body.stockQuantity, 10))) ? parseInt(body.stockQuantity, 10) : 0;

        if (plantName === 'N/A') {
          return sendError(res, 400, 'Product name is required.');
        }

        const existingPlant = db.prepare('SELECT plant_ID FROM PLANT WHERE LOWER(TRIM(plant_Name)) = LOWER(TRIM(?)) AND plant_ID != ?').get(plantName, id);
        if (existingPlant) {
          return sendError(res, 400, `A product named "${plantName}" already exists.`);
        }

        let cat = db.prepare('SELECT class_ID FROM CLASSIFICATION WHERE class_Name = ?').get(categoryName);
        if (!cat) {
          db.prepare('INSERT INTO CLASSIFICATION (class_Name) VALUES (?)').run(categoryName);
          cat = db.prepare('SELECT class_ID FROM CLASSIFICATION WHERE class_Name = ?').get(categoryName);
        }

        db.prepare(`
          UPDATE PLANT
          SET class_ID = ?, plant_Name = ?, plant_Price = ?,
              plant_PreviousCostPrice = CASE WHEN ? IS NOT NULL AND plant_CostPrice != ? AND plant_CostPrice IS NOT NULL THEN plant_CostPrice ELSE plant_PreviousCostPrice END,
              plant_CostPrice = ?, plant_PickupPrice = ?, plant_ResellerPrice = ?, plant_StockQuantity = ?, plant_last_restocked_at = datetime('now', 'localtime')
          WHERE plant_ID = ?
        `).run(cat.class_ID, plantName, price, costPrice, costPrice, costPrice, pickupPrice, resellerPrice, stock, id);

        // Plant price updated in inventory without automatically altering past orders in database
        return sendJson(res, 200, { success: true, message: 'Product updated successfully.' });
      }

      if (plantIdMatch && method === 'DELETE') {
        const id = parseInt(plantIdMatch[1], 10);
        db.prepare('DELETE FROM ORDER_INCLUSION WHERE plant_ID = ?').run(id);
        db.prepare('DELETE FROM PLANT WHERE plant_ID = ?').run(id);
        return sendJson(res, 200, { success: true, message: 'Product deleted successfully.' });
      }

      // 9. Orders
      if (pathname === '/api/orders' && method === 'GET') {
        const orders = db.prepare(`
          SELECT
            o.order_ID,
            o.customer_ID,
            o.date_Ordered,
            o.order_status,
            COALESCE(o.order_discount, 0) AS order_discount,
            COALESCE(o.price_type, 'retail') AS price_type,
            o.personnel_ID,
            COALESCE(o.commission_amount, 0) AS commission_amount,
            COALESCE(o.commission_rate, 0.10) AS commission_rate,
            c.customer_Fname,
            c.customer_Lname,
            c.customer_contactNo,
            c.customer_address,
            pers.first_Name AS personnel_Fname,
            pers.last_Name AS personnel_Lname
          FROM PLANT_ORDER o
          JOIN CUSTOMER c ON o.customer_ID = c.customer_ID
          LEFT JOIN PERSONNEL pers ON o.personnel_ID = pers.personnel_ID
          ORDER BY o.order_ID DESC
        `).all();

        const data = orders.map((o) => {
          const inclusions = db.prepare(`
            SELECT
              oi.inclusion_ID,
              oi.quantity,
              oi.unit_price,
              oi.cost_price,
              p.plant_ID,
              p.plant_Name,
              p.plant_Price,
              p.plant_CostPrice,
              c.class_Name
            FROM ORDER_INCLUSION oi
            JOIN PLANT p ON oi.plant_ID = p.plant_ID
            JOIN CLASSIFICATION c ON p.class_ID = c.class_ID
            WHERE oi.order_ID = ?
          `).all(o.order_ID);

          const items = inclusions.map(i => {
            const unitPrice = (i.unit_price !== null && i.unit_price !== undefined) ? Number(i.unit_price) : Number(i.plant_Price);
            const rawCost = (i.cost_price !== null && i.cost_price !== undefined) ? i.cost_price : i.plant_CostPrice;
            const isNumericCost = rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost));
            const costPrice = isNumericCost ? Number(rawCost) : null;
            const lineTotal = unitPrice * i.quantity;
            const unitProfit = costPrice !== null ? (unitPrice - costPrice) : null;
            const lineProfit = unitProfit !== null ? (unitProfit * i.quantity) : null;

            return {
              inclusionId: i.inclusion_ID,
              plantId: i.plant_ID,
              plantName: i.plant_Name,
              classificationName: i.class_Name,
              unitPrice,
              costPrice,
              formattedCostPrice: costPrice !== null ? `PHP ${costPrice.toFixed(2)}` : 'N/A',
              quantity: i.quantity,
              lineTotal,
              unitProfit,
              lineProfit,
              formattedLineProfit: lineProfit !== null ? `PHP ${lineProfit.toFixed(2)}` : 'N/A'
            };
          });

          const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
          const discount = Number(o.order_discount || 0);
          const totalAmount = Math.max(0, subtotal - discount);
          const totalCost = items.reduce((sum, item) => sum + (item.costPrice !== null ? item.costPrice * item.quantity : 0), 0);
          const totalProfit = totalAmount - totalCost;
          const commissionAmount = Number(o.commission_amount || 0);

          return {
            orderId: o.order_ID,
            customerId: o.customer_ID,
            customerName: `${o.customer_Fname || ''} ${o.customer_Lname || ''}`.trim() || 'Valued Customer',
            address: (o.customer_address || '').trim() || 'N/A',
            contactNumber: (o.customer_contactNo || '').trim() || 'N/A',
            dateOrdered: o.date_Ordered,
            status: (o.order_status === 'pending' || o.order_status === 'no_reply') ? 'will_order' : (o.order_status === 'to_be_delivered' ? 'waiting_delivery' : o.order_status),
            subtotal,
            discount,
            priceType: o.price_type,
            amount: totalAmount,
            totalAmount,
            totalCost,
            profit: totalProfit,
            totalProfit,
            personnelId: o.personnel_ID || null,
            personnelName: o.personnel_Fname ? `${o.personnel_Fname} ${o.personnel_Lname || ''}`.trim() : null,
            commissionAmount,
            commissionRate: Number(o.commission_rate || 0.10),
            formattedCommissionAmount: `PHP ${commissionAmount.toFixed(2)}`,
            formattedAmount: `PHP ${totalAmount.toFixed(2)}`,
            formattedTotalCost: `PHP ${totalCost.toFixed(2)}`,
            formattedTotalProfit: `PHP ${totalProfit.toFixed(2)}`,
            formattedProfit: `PHP ${totalProfit.toFixed(2)}`,
            itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
            items
          };
        });

        return sendJson(res, 200, { success: true, data });
      }

      const orderDetailMatch = pathname.match(/^\/api\/orders\/(\d+)$/);
      if (orderDetailMatch && method === 'GET') {
        const orderId = parseInt(orderDetailMatch[1], 10);
        const o = db.prepare(`
          SELECT
            o.order_ID,
            o.customer_ID,
            o.date_Ordered,
            o.order_status,
            COALESCE(o.order_discount, 0) AS order_discount,
            COALESCE(o.price_type, 'retail') AS price_type,
            o.personnel_ID,
            COALESCE(o.commission_amount, 0) AS commission_amount,
            COALESCE(o.commission_rate, 0.10) AS commission_rate,
            c.customer_Fname,
            c.customer_Lname,
            c.customer_contactNo,
            c.customer_address,
            pers.first_Name AS personnel_Fname,
            pers.last_Name AS personnel_Lname
          FROM PLANT_ORDER o
          JOIN CUSTOMER c ON o.customer_ID = c.customer_ID
          LEFT JOIN PERSONNEL pers ON o.personnel_ID = pers.personnel_ID
          WHERE o.order_ID = ?
        `).get(orderId);

        if (!o) return sendError(res, 404, 'Order not found.');

        const inclusions = db.prepare(`
          SELECT
            oi.inclusion_ID,
            oi.quantity,
            oi.unit_price,
            oi.cost_price,
            p.plant_ID,
            p.plant_Name,
            p.plant_Price,
            p.plant_CostPrice,
            c.class_Name
          FROM ORDER_INCLUSION oi
          JOIN PLANT p ON oi.plant_ID = p.plant_ID
          JOIN CLASSIFICATION c ON p.class_ID = c.class_ID
          WHERE oi.order_ID = ?
        `).all(orderId);

        const items = inclusions.map(i => {
          const unitPrice = (i.unit_price !== null && i.unit_price !== undefined) ? Number(i.unit_price) : Number(i.plant_Price);
          const rawCost = (i.cost_price !== null && i.cost_price !== undefined) ? i.cost_price : i.plant_CostPrice;
          const isNumericCost = rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost));
          const costPrice = isNumericCost ? Number(rawCost) : null;
          const lineTotal = unitPrice * i.quantity;
          const unitProfit = costPrice !== null ? (unitPrice - costPrice) : null;
          const lineProfit = unitProfit !== null ? (unitProfit * i.quantity) : null;

          return {
            inclusionId: i.inclusion_ID,
            plantId: i.plant_ID,
            plantName: i.plant_Name,
            classificationName: i.class_Name,
            unitPrice,
            costPrice,
            formattedCostPrice: costPrice !== null ? `PHP ${costPrice.toFixed(2)}` : 'N/A',
            quantity: i.quantity,
            lineTotal,
            unitProfit,
            lineProfit,
            formattedLineProfit: lineProfit !== null ? `PHP ${lineProfit.toFixed(2)}` : 'N/A'
          };
        });

        const normStatus = (o.order_status === 'pending' || o.order_status === 'no_reply') ? 'will_order' : (o.order_status === 'to_be_delivered' ? 'waiting_delivery' : o.order_status);
        const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
        const discount = Number(o.order_discount || 0);
        const totalAmount = Math.max(0, subtotal - discount);
        const totalCost = items.reduce((sum, item) => sum + (item.costPrice !== null ? item.costPrice * item.quantity : 0), 0);
        const totalProfit = totalAmount - totalCost;
        const commissionAmount = Number(o.commission_amount || 0);

        return sendJson(res, 200, {
          success: true,
          data: {
            orderId: o.order_ID,
            customerId: o.customer_ID,
            customerName: `${o.customer_Fname || ''} ${o.customer_Lname || ''}`.trim(),
            contactNumber: o.customer_contactNo || '',
            address: o.customer_address || '',
            dateOrdered: o.date_Ordered,
            status: normStatus,
            subtotal,
            discount,
            priceType: o.price_type,
            amount: totalAmount,
            totalAmount,
            totalCost,
            profit: totalProfit,
            totalProfit,
            personnelId: o.personnel_ID || null,
            personnelName: o.personnel_Fname ? `${o.personnel_Fname} ${o.personnel_Lname || ''}`.trim() : null,
            commissionAmount,
            commissionRate: Number(o.commission_rate || 0.10),
            formattedCommissionAmount: `PHP ${commissionAmount.toFixed(2)}`,
            formattedAmount: `PHP ${totalAmount.toFixed(2)}`,
            formattedTotalCost: `PHP ${totalCost.toFixed(2)}`,
            formattedTotalProfit: `PHP ${totalProfit.toFixed(2)}`,
            formattedProfit: `PHP ${totalProfit.toFixed(2)}`,
            items
          }
        });
      }

      if (orderDetailMatch && method === 'PUT') {
        const orderId = parseInt(orderDetailMatch[1], 10);
        const body = await readJsonBody(req);
        const existing = db.prepare('SELECT order_ID, order_status FROM PLANT_ORDER WHERE order_ID = ?').get(orderId);
        if (!existing) return sendError(res, 404, 'Order not found.');

        const isCurrentlyDelivered = (existing.order_status || '').toLowerCase() === 'delivered';

        const status = body.status;
        const customerId = body.customerId ? parseInt(body.customerId, 10) : null;
        const dateOrdered = body.dateOrdered;
        const discount = (body.discount !== undefined && body.discount !== null && !isNaN(parseFloat(body.discount))) ? Math.max(0, parseFloat(body.discount)) : null;
        const priceType = body.priceType ? body.priceType.trim().toLowerCase() : null;
        const items = Array.isArray(body.items) ? body.items : null;
        const personnelId = body.personnelId ? parseInt(body.personnelId, 10) : null;

        if (isCurrentlyDelivered) {
          if (status && status.toLowerCase() !== 'delivered') {
            return sendError(res, 400, 'Delivered orders cannot have their status changed.');
          }
        } else if (status) {
          if (status.toLowerCase() === 'delivered' && personnelId) {
            db.prepare('UPDATE PLANT_ORDER SET order_status = ?, personnel_ID = ? WHERE order_ID = ?').run(status, personnelId, orderId);
          } else {
            db.prepare('UPDATE PLANT_ORDER SET order_status = ? WHERE order_ID = ?').run(status, orderId);
          }
        }
        if (personnelId && isCurrentlyDelivered) {
          db.prepare('UPDATE PLANT_ORDER SET personnel_ID = ? WHERE order_ID = ?').run(personnelId, orderId);
        }
        if (customerId) {
          db.prepare('UPDATE PLANT_ORDER SET customer_ID = ? WHERE order_ID = ?').run(customerId, orderId);
        }
        if (dateOrdered !== undefined) {
          const formattedDate = (!dateOrdered || String(dateOrdered).trim() === '' || String(dateOrdered).trim().toUpperCase() === 'N/A') ? 'N/A' : String(dateOrdered).trim();
          db.prepare('UPDATE PLANT_ORDER SET date_Ordered = ? WHERE order_ID = ?').run(formattedDate, orderId);
        }
        if (discount !== null) {
          db.prepare('UPDATE PLANT_ORDER SET order_discount = ? WHERE order_ID = ?').run(discount, orderId);
        }
        if (priceType) {
          db.prepare('UPDATE PLANT_ORDER SET price_type = ? WHERE order_ID = ?').run(priceType, orderId);
        }
        if (items !== null && Array.isArray(items)) {
          db.prepare('DELETE FROM ORDER_INCLUSION WHERE order_ID = ?').run(orderId);
          if (items.length > 0) {
            const insertItem = db.prepare('INSERT INTO ORDER_INCLUSION (order_ID, plant_ID, quantity, unit_price, cost_price) VALUES (?, ?, ?, ?, ?)');
            for (const item of items) {
              const plant = db.prepare('SELECT plant_Price, plant_CostPrice FROM PLANT WHERE plant_ID = ?').get(item.plantId);
              const uPrice = (item.unitPrice !== undefined && item.unitPrice !== null && !isNaN(parseFloat(item.unitPrice)))
                ? parseFloat(item.unitPrice)
                : (plant ? Number(plant.plant_Price) : 0);
              const cPrice = (item.costPrice !== undefined && item.costPrice !== null && !isNaN(parseFloat(item.costPrice)))
                ? parseFloat(item.costPrice)
                : (plant && plant.plant_CostPrice !== null && !isNaN(Number(plant.plant_CostPrice)) ? Number(plant.plant_CostPrice) : null);

              insertItem.run(orderId, item.plantId, item.quantity, uPrice, cPrice);
            }
          }
        }

        // Calculate updated totals
        const updatedInclusions = db.prepare(`
          SELECT oi.quantity, oi.unit_price, oi.cost_price, p.plant_Price, p.plant_CostPrice
          FROM ORDER_INCLUSION oi
          JOIN PLANT p ON oi.plant_ID = p.plant_ID
          WHERE oi.order_ID = ?
        `).all(orderId);

        let subtotal = 0;
        let totalCost = 0;
        for (const inc of updatedInclusions) {
          const uPrice = (inc.unit_price !== null && inc.unit_price !== undefined) ? Number(inc.unit_price) : Number(inc.plant_Price);
          const rawCost = (inc.cost_price !== null && inc.cost_price !== undefined) ? inc.cost_price : inc.plant_CostPrice;
          const cPrice = (rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost))) ? Number(rawCost) : 0;
          subtotal += uPrice * inc.quantity;
          totalCost += cPrice * inc.quantity;
        }
        const ordRow = db.prepare('SELECT order_discount FROM PLANT_ORDER WHERE order_ID = ?').get(orderId);
        const finalDiscount = Number(ordRow?.order_discount || 0);
        const amount = Math.max(0, subtotal - finalDiscount);
        const profit = amount - totalCost;

        return sendJson(res, 200, {
          success: true,
          message: 'Order updated successfully.',
          data: {
            orderId,
            subtotal,
            discount: finalDiscount,
            amount,
            profit,
            totalAmount: amount,
            totalCost,
            totalProfit: profit
          }
        });
      }

      if (orderDetailMatch && method === 'DELETE') {
        const orderId = parseInt(orderDetailMatch[1], 10);
        db.prepare('DELETE FROM ORDER_INCLUSION WHERE order_ID = ?').run(orderId);
        db.prepare('DELETE FROM PLANT_ORDER WHERE order_ID = ?').run(orderId);
        return sendJson(res, 200, { success: true, message: 'Order deleted successfully.' });
      }

      if (pathname === '/api/orders' && method === 'DELETE') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(id => Number.isInteger(id) && id > 0) : [];
        if (ids.length === 0) {
          return sendError(res, 400, 'No order IDs provided for deletion.');
        }

        for (const id of ids) {
          db.prepare('DELETE FROM ORDER_INCLUSION WHERE order_ID = ?').run(id);
          db.prepare('DELETE FROM PLANT_ORDER WHERE order_ID = ?').run(id);
        }

        return sendJson(res, 200, {
          success: true,
          message: `${ids.length} order(s) deleted successfully.`
        });
      }

      if (pathname === '/api/orders' && method === 'POST') {
        const body = await readJsonBody(req);
        const customerId = parseInt(body.customerId, 10);
        let status = body.status || 'will_order';
        if (status === 'no_reply') status = 'will_order';
        const rawDate = body.dateOrdered;
        const dateOrdered = (!rawDate || String(rawDate).trim() === '' || String(rawDate).trim().toUpperCase() === 'N/A') ? 'N/A' : String(rawDate).trim();
        const discount = (body.discount !== undefined && body.discount !== null && !isNaN(parseFloat(body.discount))) ? Math.max(0, parseFloat(body.discount)) : 0;
        const priceType = (body.priceType || 'retail').trim().toLowerCase();
        const items = Array.isArray(body.items) ? body.items : [];

        if (!customerId) {
          return sendError(res, 400, 'Customer is required.');
        }

        db.prepare(`
          INSERT INTO PLANT_ORDER (customer_ID, date_Ordered, order_status, order_discount, price_type)
          VALUES (?, ?, ?, ?, ?)
        `).run(customerId, dateOrdered, status, discount, priceType);

        // Auto set customer lead status to converted
        db.prepare("UPDATE CUSTOMER SET customer_lead_status = 'converted' WHERE customer_ID = ?").run(customerId);

        const newOrder = db.prepare('SELECT order_ID FROM PLANT_ORDER ORDER BY order_ID DESC LIMIT 1').get();

        let subtotal = 0;
        let totalCost = 0;
        if (items.length > 0) {
          const insertItem = db.prepare(`
            INSERT INTO ORDER_INCLUSION (order_ID, plant_ID, quantity, unit_price, cost_price)
            VALUES (?, ?, ?, ?, ?)
          `);

          for (const item of items) {
            const plant = db.prepare('SELECT plant_Price, plant_CostPrice, plant_PickupPrice, plant_ResellerPrice FROM PLANT WHERE plant_ID = ?').get(item.plantId);
            let uPrice = (item.unitPrice !== undefined && item.unitPrice !== null && !isNaN(parseFloat(item.unitPrice)))
              ? parseFloat(item.unitPrice)
              : (plant ? Number(plant.plant_Price) : 0);

            if ((item.unitPrice === undefined || item.unitPrice === null) && plant) {
              if (priceType === 'pickup' && plant.plant_PickupPrice) {
                uPrice = Number(plant.plant_PickupPrice);
              } else if (priceType === 'reseller' && plant.plant_ResellerPrice) {
                uPrice = Number(plant.plant_ResellerPrice);
              }
            }

            const cPrice = (item.costPrice !== undefined && item.costPrice !== null && !isNaN(parseFloat(item.costPrice)))
              ? parseFloat(item.costPrice)
              : (plant && plant.plant_CostPrice !== null && !isNaN(Number(plant.plant_CostPrice)) ? Number(plant.plant_CostPrice) : null);

            insertItem.run(newOrder.order_ID, item.plantId, item.quantity, uPrice, cPrice);
            subtotal += uPrice * item.quantity;
            if (cPrice !== null) totalCost += cPrice * item.quantity;

            db.prepare('UPDATE PLANT SET plant_StockQuantity = MAX(0, plant_StockQuantity - ?) WHERE plant_ID = ?')
              .run(item.quantity, item.plantId);
          }
        }

        const totalAmount = Math.max(0, subtotal - discount);
        const totalProfit = totalAmount - totalCost;
        const custInfo = db.prepare('SELECT customer_Fname, customer_Lname, customer_contactNo, customer_address FROM CUSTOMER WHERE customer_ID = ?').get(customerId);

        return sendJson(res, 201, {
          success: true,
          message: 'Order created successfully.',
          data: {
            orderId: newOrder.order_ID,
            customerId,
            customerName: custInfo ? `${custInfo.customer_Fname || ''} ${custInfo.customer_Lname || ''}`.trim() : 'Valued Customer',
            address: (custInfo?.customer_address || '').trim() || 'N/A',
            contactNumber: (custInfo?.customer_contactNo || '').trim() || 'N/A',
            status,
            dateOrdered,
            subtotal,
            discount,
            priceType,
            amount: totalAmount,
            totalAmount,
            totalCost,
            totalProfit,
            profit: totalProfit
          }
        });
      }

      // Batch Deliver Orders
      if (pathname === '/api/orders/batch-deliver' && method === 'POST') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.orderIds || body.ids) ? (body.orderIds || body.ids).map(id => parseInt(id, 10)).filter(Boolean) : [];
        const personnelId = body.personnelId ? parseInt(body.personnelId, 10) : null;

        if (ids.length === 0) {
          return sendError(res, 400, 'Please select at least one order to deliver.');
        }

        if (!personnelId) {
          return sendError(res, 400, 'Please choose a delivery personnel.');
        }

        const pers = db.prepare('SELECT personnel_ID, first_Name, last_Name FROM PERSONNEL WHERE personnel_ID = ?').get(personnelId);
        if (!pers) {
          return sendError(res, 404, 'Selected delivery personnel was not found.');
        }

        let deliveredCount = 0;
        let totalCommission = 0;
        let totalProfit = 0;

        const updateOrder = db.prepare(`
          UPDATE PLANT_ORDER
          SET order_status = 'delivered', personnel_ID = ?, commission_amount = ?, commission_rate = 0.10
          WHERE order_ID = ?
        `);

        for (const orderId of ids) {
          const order = db.prepare('SELECT order_ID, order_status, order_discount FROM PLANT_ORDER WHERE order_ID = ?').get(orderId);
          if (!order) continue;
          if ((order.order_status || '').toLowerCase() === 'delivered') continue;

          const inclusions = db.prepare(`
            SELECT oi.quantity, oi.unit_price, oi.cost_price, p.plant_Price, p.plant_CostPrice
            FROM ORDER_INCLUSION oi
            JOIN PLANT p ON oi.plant_ID = p.plant_ID
            WHERE oi.order_ID = ?
          `).all(orderId);

          const subtotal = inclusions.reduce((sum, item) => {
            const uPrice = (item.unit_price !== null && item.unit_price !== undefined) ? Number(item.unit_price) : Number(item.plant_Price);
            return sum + (uPrice * item.quantity);
          }, 0);
          const totalCost = inclusions.reduce((sum, item) => {
            const rawCost = (item.cost_price !== null && item.cost_price !== undefined) ? item.cost_price : item.plant_CostPrice;
            const isNumericCost = rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost));
            return sum + (isNumericCost ? Number(rawCost) * item.quantity : 0);
          }, 0);
          const discount = Number(order.order_discount || 0);
          const amount = Math.max(0, subtotal - discount);
          const profit = amount - totalCost;
          const commission = Math.max(0, Math.round(profit * 0.10 * 100) / 100);

          updateOrder.run(personnelId, commission, orderId);
          deliveredCount++;
          totalCommission += commission;
          totalProfit += profit;
        }

        return sendJson(res, 200, {
          success: true,
          message: `Batch delivery successful! ${deliveredCount} order(s) marked as delivered by ${pers.first_Name} ${pers.last_Name || ''}. Total commission (10% profit): PHP ${totalCommission.toFixed(2)}.`,
          deliveredCount,
          totalCommission,
          totalProfit,
          personnelName: `${pers.first_Name} ${pers.last_Name || ''}`.trim()
        });
      }

      const orderStatusMatch = pathname.match(/^\/api\/orders\/(\d+)\/status$/);
      if (orderStatusMatch && method === 'PUT') {
        const orderId = parseInt(orderStatusMatch[1], 10);
        const body = await readJsonBody(req);
        const status = body.status;
        const personnelId = body.personnelId ? parseInt(body.personnelId, 10) : null;
        if (!status) return sendError(res, 400, 'Status is required.');
        const existing = db.prepare('SELECT order_ID, order_status, order_discount FROM PLANT_ORDER WHERE order_ID = ?').get(orderId);
        if (!existing) return sendError(res, 404, 'Order not found.');

        if ((existing.order_status || '').toLowerCase() === 'delivered') {
          return sendError(res, 400, 'Delivered orders cannot have their status changed.');
        }

        if (status.toLowerCase() === 'delivered') {
          const inclusions = db.prepare(`
            SELECT oi.quantity, oi.unit_price, oi.cost_price, p.plant_Price, p.plant_CostPrice
            FROM ORDER_INCLUSION oi
            JOIN PLANT p ON oi.plant_ID = p.plant_ID
            WHERE oi.order_ID = ?
          `).all(orderId);

          const subtotal = inclusions.reduce((sum, item) => {
            const uPrice = (item.unit_price !== null && item.unit_price !== undefined) ? Number(item.unit_price) : Number(item.plant_Price);
            return sum + (uPrice * item.quantity);
          }, 0);
          const totalCost = inclusions.reduce((sum, item) => {
            const rawCost = (item.cost_price !== null && item.cost_price !== undefined) ? item.cost_price : item.plant_CostPrice;
            const isNumericCost = rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost));
            return sum + (isNumericCost ? Number(rawCost) * item.quantity : 0);
          }, 0);
          const discount = Number(existing.order_discount || 0);
          const amount = Math.max(0, subtotal - discount);
          const profit = amount - totalCost;
          const commission = Math.max(0, Math.round(profit * 0.10 * 100) / 100);

          if (personnelId) {
            db.prepare(`
              UPDATE PLANT_ORDER
              SET order_status = ?, personnel_ID = ?, commission_amount = ?, commission_rate = 0.10
              WHERE order_ID = ?
            `).run(status, personnelId, commission, orderId);
          } else {
            db.prepare(`
              UPDATE PLANT_ORDER
              SET order_status = ?, commission_amount = ?, commission_rate = 0.10
              WHERE order_ID = ?
            `).run(status, commission, orderId);
          }

          return sendJson(res, 200, {
            success: true,
            message: 'Order status updated successfully.',
            commission,
            profit
          });
        } else {
          db.prepare('UPDATE PLANT_ORDER SET order_status = ? WHERE order_ID = ?').run(status, orderId);
          return sendJson(res, 200, { success: true, message: 'Order status updated successfully.' });
        }
      }

      // Personnel Management Endpoints
      if (pathname === '/api/personnel' && method === 'GET') {
        const rows = db.prepare(`
          SELECT
            p.personnel_ID,
            p.first_Name,
            p.last_Name,
            p.contact_No,
            p.email,
            p.address,
            p.status,
            p.created_at,
            COUNT(CASE WHEN LOWER(o.order_status) = 'delivered' THEN o.order_ID END) AS deliveries_count,
            COALESCE(SUM(CASE WHEN LOWER(o.order_status) = 'delivered' THEN o.commission_amount ELSE 0 END), 0) AS total_commission
          FROM PERSONNEL p
          LEFT JOIN PLANT_ORDER o ON p.personnel_ID = o.personnel_ID
          GROUP BY p.personnel_ID
          ORDER BY p.personnel_ID DESC
        `).all();

        const data = rows.map(r => ({
          personnelId: r.personnel_ID,
          firstName: r.first_Name,
          lastName: r.last_Name,
          fullName: `${r.first_Name || ''} ${r.last_Name || ''}`.trim(),
          contactNo: r.contact_No || 'N/A',
          email: r.email || 'N/A',
          address: r.address || 'N/A',
          status: r.status || 'active',
          createdAt: r.created_at,
          deliveriesCount: Number(r.deliveries_count || 0),
          totalCommission: Number(r.total_commission || 0),
          formattedCommission: `PHP ${Number(r.total_commission || 0).toFixed(2)}`
        }));

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/personnel' && method === 'POST') {
        const body = await readJsonBody(req);
        const firstName = (body.firstName || '').trim();
        const lastName = (body.lastName || '').trim();
        const contactNo = (body.contactNo || body.phoneNumber || '').trim();
        const email = (body.email || '').trim();
        const address = (body.address || '').trim();
        const status = (body.status || 'active').trim().toLowerCase();

        if (!firstName) return sendError(res, 400, 'First name is required.');
        if (!lastName) return sendError(res, 400, 'Last name is required.');

        const result = db.prepare(`
          INSERT INTO PERSONNEL (first_Name, last_Name, contact_No, email, address, status)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(firstName, lastName, contactNo, email, address, status);

        const newId = Number(result.lastInsertRowid);
        return sendJson(res, 201, {
          success: true,
          message: 'Personnel added successfully.',
          data: {
            personnelId: newId,
            firstName,
            lastName,
            fullName: `${firstName} ${lastName}`,
            contactNo,
            email,
            address,
            status,
            deliveriesCount: 0,
            totalCommission: 0,
            formattedCommission: 'PHP 0.00'
          }
        });
      }

      const personnelDetailMatch = pathname.match(/^\/api\/personnel\/(\d+)$/);
      if (personnelDetailMatch && method === 'GET') {
        const id = parseInt(personnelDetailMatch[1], 10);
        const p = db.prepare('SELECT * FROM PERSONNEL WHERE personnel_ID = ?').get(id);
        if (!p) return sendError(res, 404, 'Personnel not found.');

        const orders = db.prepare(`
          SELECT
            o.order_ID,
            o.date_Ordered,
            o.order_status,
            COALESCE(o.order_discount, 0) AS order_discount,
            COALESCE(o.commission_amount, 0) AS commission_amount,
            c.customer_Fname,
            c.customer_Lname
          FROM PLANT_ORDER o
          JOIN CUSTOMER c ON o.customer_ID = c.customer_ID
          WHERE o.personnel_ID = ? AND LOWER(o.order_status) = 'delivered'
          ORDER BY o.order_ID DESC
        `).all(id);

        const deliveries = orders.map(ord => {
          const inclusions = db.prepare(`
            SELECT oi.quantity, oi.unit_price, oi.cost_price, p.plant_Price, p.plant_CostPrice
            FROM ORDER_INCLUSION oi
            JOIN PLANT p ON oi.plant_ID = p.plant_ID
            WHERE oi.order_ID = ?
          `).all(ord.order_ID);

          const subtotal = inclusions.reduce((sum, item) => {
            const uPrice = (item.unit_price !== null && item.unit_price !== undefined) ? Number(item.unit_price) : Number(item.plant_Price);
            return sum + (uPrice * item.quantity);
          }, 0);
          const totalCost = inclusions.reduce((sum, item) => {
            const rawCost = (item.cost_price !== null && item.cost_price !== undefined) ? item.cost_price : item.plant_CostPrice;
            const isNumericCost = rawCost !== null && rawCost !== undefined && rawCost !== 'N/A' && !isNaN(Number(rawCost));
            return sum + (isNumericCost ? Number(rawCost) * item.quantity : 0);
          }, 0);
          const discount = Number(ord.order_discount || 0);
          const totalAmount = Math.max(0, subtotal - discount);
          const profit = totalAmount - totalCost;

          return {
            orderId: ord.order_ID,
            customerName: `${ord.customer_Fname || ''} ${ord.customer_Lname || ''}`.trim() || 'Customer',
            dateOrdered: ord.date_Ordered,
            amount: totalAmount,
            profit,
            commissionAmount: Number(ord.commission_amount || 0),
            formattedAmount: `PHP ${totalAmount.toFixed(2)}`,
            formattedProfit: `PHP ${profit.toFixed(2)}`,
            formattedCommission: `PHP ${Number(ord.commission_amount || 0).toFixed(2)}`
          };
        });

        const totalCommission = deliveries.reduce((sum, d) => sum + d.commissionAmount, 0);

        return sendJson(res, 200, {
          success: true,
          data: {
            personnelId: p.personnel_ID,
            firstName: p.first_Name,
            lastName: p.last_Name,
            fullName: `${p.first_Name || ''} ${p.last_Name || ''}`.trim(),
            contactNo: p.contact_No || 'N/A',
            email: p.email || 'N/A',
            address: p.address || 'N/A',
            status: p.status || 'active',
            createdAt: p.created_at,
            deliveriesCount: deliveries.length,
            totalCommission,
            formattedCommission: `PHP ${totalCommission.toFixed(2)}`,
            deliveries
          }
        });
      }

      if (personnelDetailMatch && method === 'PUT') {
        const id = parseInt(personnelDetailMatch[1], 10);
        const body = await readJsonBody(req);
        const existing = db.prepare('SELECT * FROM PERSONNEL WHERE personnel_ID = ?').get(id);
        if (!existing) return sendError(res, 404, 'Personnel not found.');

        const firstName = body.firstName !== undefined ? body.firstName.trim() : existing.first_Name;
        const lastName = body.lastName !== undefined ? body.lastName.trim() : existing.last_Name;
        const contactNo = body.contactNo !== undefined ? body.contactNo.trim() : existing.contact_No;
        const email = body.email !== undefined ? body.email.trim() : existing.email;
        const address = body.address !== undefined ? body.address.trim() : existing.address;
        const status = body.status !== undefined ? body.status.trim().toLowerCase() : existing.status;

        if (!firstName) return sendError(res, 400, 'First name cannot be empty.');
        if (!lastName) return sendError(res, 400, 'Last name cannot be empty.');

        db.prepare(`
          UPDATE PERSONNEL
          SET first_Name = ?, last_Name = ?, contact_No = ?, email = ?, address = ?, status = ?
          WHERE personnel_ID = ?
        `).run(firstName, lastName, contactNo, email, address, status, id);

        return sendJson(res, 200, {
          success: true,
          message: 'Personnel updated successfully.',
          data: {
            personnelId: id,
            firstName,
            lastName,
            fullName: `${firstName} ${lastName}`,
            contactNo,
            email,
            address,
            status
          }
        });
      }

      if (pathname === '/api/personnel' && method === 'DELETE') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
        if (ids.length === 0) return sendError(res, 400, 'No personnel IDs provided.');

        let deletedCount = 0;
        let blockedCount = 0;

        for (const id of ids) {
          const hasDeliveries = db.prepare('SELECT COUNT(*) as count FROM PLANT_ORDER WHERE personnel_ID = ?').get(id)?.count || 0;
          if (hasDeliveries > 0) {
            blockedCount++;
            continue;
          }
          db.prepare('DELETE FROM PERSONNEL WHERE personnel_ID = ?').run(id);
          deletedCount++;
        }

        return sendJson(res, 200, {
          success: true,
          message: blockedCount > 0
            ? `Deleted ${deletedCount} personnel. ${blockedCount} personnel could not be deleted because they have delivery records.`
            : `Deleted ${deletedCount} personnel successfully.`,
          deletedCount,
          blockedCount
        });
      }

      if (personnelDetailMatch && method === 'DELETE') {
        const id = parseInt(personnelDetailMatch[1], 10);
        const existing = db.prepare('SELECT * FROM PERSONNEL WHERE personnel_ID = ?').get(id);
        if (!existing) return sendError(res, 404, 'Personnel not found.');

        const hasDeliveries = db.prepare('SELECT COUNT(*) as count FROM PLANT_ORDER WHERE personnel_ID = ?').get(id).count;
        if (hasDeliveries > 0) {
          return sendError(res, 400, 'Cannot delete personnel with delivery records. Please deactivate them instead.');
        }

        db.prepare('DELETE FROM PERSONNEL WHERE personnel_ID = ?').run(id);
        return sendJson(res, 200, { success: true, message: 'Personnel deleted successfully.' });
      }

      // 10. Reports
      if (pathname === '/api/reports/sales' && method === 'GET') {
        const rows = db.prepare(`
          SELECT
            o.order_ID,
            o.date_Ordered,
            o.order_status,
            c.customer_Fname,
            c.customer_Lname,
            c.customer_contactNo,
            p.plant_Name,
            oi.quantity,
            COALESCE(oi.unit_price, p.plant_Price) AS unit_price,
            (oi.quantity * COALESCE(oi.unit_price, p.plant_Price)) AS line_total
          FROM PLANT_ORDER o
          JOIN CUSTOMER c ON o.customer_ID = c.customer_ID
          JOIN ORDER_INCLUSION oi ON oi.order_ID = o.order_ID
          JOIN PLANT p ON p.plant_ID = oi.plant_ID
          ORDER BY o.date_Ordered DESC, o.order_ID DESC
        `).all();

        const data = rows.map(r => ({
          orderId: r.order_ID,
          dateOrdered: r.date_Ordered,
          orderStatus: r.order_status,
          customerName: `${r.customer_Fname || ''} ${r.customer_Lname || ''}`.trim(),
          contactNumber: r.customer_contactNo || '',
          plantName: r.plant_Name,
          quantity: r.quantity,
          unitPrice: Number(r.unit_price),
          lineTotal: Number(r.line_total)
        }));

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/reports/inventory' && method === 'GET') {
        const rows = db.prepare(`
          SELECT p.plant_ID, p.plant_Name, c.class_Name, p.plant_Price, p.plant_StockQuantity, p.plant_last_restocked_at
          FROM PLANT p
          JOIN CLASSIFICATION c ON p.class_ID = c.class_ID
          ORDER BY c.class_ID, p.plant_ID
        `).all();

        const data = rows.map(r => ({
          plantId: r.plant_ID,
          plantName: r.plant_Name,
          classificationName: r.class_Name,
          price: Number(r.plant_Price),
          stockQuantity: r.plant_StockQuantity,
          lastRestockedAt: r.plant_last_restocked_at
        }));

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/reports/customers' && method === 'GET') {
        const { startDate, endDate } = parsedUrl.query;
        let sql = `
          SELECT
            c.customer_ID,
            c.customer_Fname,
            c.customer_Lname,
            c.customer_contactNo,
            c.customer_address,
            c.customer_created_at,
            COUNT(DISTINCT o.order_ID) AS total_orders,
            COALESCE(SUM(oi.quantity * p.plant_Price), 0) AS total_spent
          FROM CUSTOMER c
          LEFT JOIN PLANT_ORDER o ON o.customer_ID = c.customer_ID
          LEFT JOIN ORDER_INCLUSION oi ON oi.order_ID = o.order_ID
          LEFT JOIN PLANT p ON p.plant_ID = oi.plant_ID
        `;
        const params = [];
        if (startDate && endDate) {
          sql += ` WHERE date(c.customer_created_at) >= date(?) AND date(c.customer_created_at) <= date(?)`;
          params.push(startDate, endDate);
        }
        sql += ` GROUP BY c.customer_ID ORDER BY c.customer_created_at ASC, c.customer_ID ASC`;

        const rows = db.prepare(sql).all(...params);

        const data = rows.map(r => {
          const firstName = (r.customer_Fname || '').trim();
          const lastName = (r.customer_Lname || '').trim();
          const parts = [firstName, lastName].filter(v => v && v !== 'N/A');
          const fullName = parts.length > 0 ? parts.join(' ') : (firstName || lastName || '');
          return {
            customerId: r.customer_ID,
            fullName,
            contactNumber: r.customer_contactNo || '',
            address: r.customer_address || '',
            createdAt: r.customer_created_at,
            totalOrders: r.total_orders,
            totalSpent: Number(r.total_spent)
          };
        });

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/reports/restock' && method === 'GET') {
        const rows = db.prepare(`
          SELECT p.plant_ID, p.plant_Name, c.class_Name, p.plant_StockQuantity
          FROM PLANT p
          JOIN CLASSIFICATION c ON p.class_ID = c.class_ID
          WHERE p.plant_StockQuantity < 20
          ORDER BY p.plant_StockQuantity ASC
        `).all();

        const data = rows.map(r => ({
          plantId: r.plant_ID,
          plantName: r.plant_Name,
          classificationName: r.class_Name,
          stockQuantity: r.plant_StockQuantity
        }));

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/reports/history' && method === 'GET') {
        const rows = db.prepare(`
          SELECT export_ID, file_name, report_type, exported_at
          FROM EXPORT_HISTORY
          ORDER BY exported_at DESC
        `).all();

        const data = rows.map(r => ({
          exportId: r.export_ID,
          fileName: r.file_name,
          reportType: r.report_type,
          exportedAt: r.exported_at
        }));

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/reports/history' && method === 'POST') {
        const body = await readJsonBody(req);
        const fileName = body.fileName || `Report_${Date.now()}.xlsx`;
        const reportType = body.reportType || 'Custom Report';
        const fileBase64 = body.fileDataBase64 || '';
        const buffer = Buffer.from(fileBase64, 'base64');

        db.prepare(`
          INSERT INTO EXPORT_HISTORY (file_name, report_type, file_data, exported_by_admin_ID, exported_at)
          VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(fileName, reportType, buffer, currentUser.userId);

        return sendJson(res, 201, { success: true, message: 'Export history saved.' });
      }

      // 11. Admin: Users
      if (pathname === '/api/admin/users' && method === 'GET') {
        const users = db.prepare(`
          SELECT admin_ID, username, email, first_Name, last_Name, status, address, phone_number, created_at
          FROM ADMIN_ACCOUNTS
          ORDER BY admin_ID ASC
        `).all();

        const data = users.map(u => ({
          userId: u.admin_ID,
          username: u.username,
          email: u.email,
          fullName: `${u.first_Name || ''} ${u.last_Name || ''}`.trim() || u.username,
          role: u.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user',
          status: u.status,
          address: u.address || '',
          phoneNumber: u.phone_number || '',
          createdAt: u.created_at
        }));

        return sendJson(res, 200, { success: true, data });
      }

      if (pathname === '/api/admin/users' && method === 'POST') {
        const body = await readJsonBody(req);
        const username = (body.username || '').trim();
        const email = (body.email || '').trim();
        const password = body.password || 'Temp1234!';
        const pwdHash = hashPassword(password);

        db.prepare(`
          INSERT INTO ADMIN_ACCOUNTS (username, password_hash, email, first_Name, last_Name, status, address, phone_number)
          VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
        `).run(
          username,
          pwdHash,
          email,
          body.firstName || null,
          body.lastName || null,
          body.address || null,
          body.phoneNumber || null
        );

        return sendJson(res, 201, { success: true, message: 'User created successfully.' });
      }

      const userStatusMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/status$/);
      if (userStatusMatch && method === 'PUT') {
        const id = parseInt(userStatusMatch[1], 10);
        const body = await readJsonBody(req);
        db.prepare('UPDATE ADMIN_ACCOUNTS SET status = ? WHERE admin_ID = ?').run(body.status || 'active', id);
        return sendJson(res, 200, { success: true, message: 'User status updated.' });
      }

      if (pathname === '/api/admin/password-reset-requests' && method === 'GET') {
        const rows = db.prepare(`
          SELECT request_ID, requested_user_ID, requested_username, requested_email, requested_full_name, status, requested_at
          FROM PASSWORD_RESET_REQUESTS
          ORDER BY requested_at DESC
        `).all();

        const data = rows.map(r => ({
          requestId: r.request_ID,
          userId: r.requested_user_ID,
          username: r.requested_username,
          email: r.requested_email,
          fullName: r.requested_full_name,
          status: r.status,
          requestedAt: r.requested_at
        }));

        return sendJson(res, 200, { success: true, data });
      }

      const resetApproveMatch = pathname.match(/^\/api\/admin\/password-reset-requests\/(\d+)\/approve$/);
      if (resetApproveMatch && method === 'POST') {
        const reqId = parseInt(resetApproveMatch[1], 10);
        const reqRow = db.prepare('SELECT * FROM PASSWORD_RESET_REQUESTS WHERE request_ID = ?').get(reqId);
        if (reqRow) {
          const tempHash = hashPassword('Temp1234');
          db.prepare('UPDATE ADMIN_ACCOUNTS SET password_hash = ? WHERE admin_ID = ?').run(tempHash, reqRow.requested_user_ID);
          db.prepare('UPDATE PASSWORD_RESET_REQUESTS SET status = "approved", reviewed_at = datetime("now", "localtime") WHERE request_ID = ?').run(reqId);
        }
        return sendJson(res, 200, { success: true, message: 'Reset request approved. Temporary password is Temp1234.' });
      }

      const resetDenyMatch = pathname.match(/^\/api\/admin\/password-reset-requests\/(\d+)\/deny$/);
      if (resetDenyMatch && method === 'POST') {
        const reqId = parseInt(resetDenyMatch[1], 10);
        db.prepare('UPDATE PASSWORD_RESET_REQUESTS SET status = "denied", reviewed_at = datetime("now", "localtime") WHERE request_ID = ?').run(reqId);
        return sendJson(res, 200, { success: true, message: 'Reset request denied.' });
      }

      // Endpoint not found
      return sendError(res, 404, `Cannot ${method} ${pathname}`);
    }

    // -------------------------------------------------------------
    // STATIC FILE SERVING
    // -------------------------------------------------------------
    let safePath = pathname === '/' ? '/index.html' : pathname;
    safePath = path.normalize(safePath).replace(/^(\.\.[\/\\])+/, '');
    const absolutePath = path.join(__dirname, safePath);

    if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) {
      return serveStaticFile(req, res, absolutePath);
    }

    // Fallback 404
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404 Not Found</h1>');
  } catch (err) {
    console.error('Server error:', err);
    sendError(res, 500, 'Internal Server Error: ' + err.message);
  }
});

server.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(` RootStock Server is running!`);
  console.log(` URL: http://localhost:${PORT}`);
  console.log(` Database: SQLite (${DB_PATH})`);
  console.log(` Default Admin: justin123@gmail.com / Password123!`);
  console.log(`=======================================================`);
});
