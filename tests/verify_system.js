const http = require('node:http');

function request(options, postData = null) {
  return new Promise((resolve, reject) => {
    const opts = { ...options, headers: { ...(options.headers || {}) } };
    let payload = null;
    if (postData !== null && postData !== undefined) {
      payload = typeof postData === 'string' ? postData : JSON.stringify(postData);
      opts.headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data,
          json
        });
      });
    });
    req.on('error', reject);
    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

async function runTests() {
  console.log('=== Running RootStock Automated Verification Suite ===\n');
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  // 1. Health check
  const health = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/health',
    method: 'GET'
  });
  assert(health.statusCode === 200, 'Health endpoint returns 200');
  assert(health.json && health.json.success === true, 'Health returns success: true');

  // 2. Static files
  const indexHtml = await request({ host: 'localhost', port: 5096, path: '/index.html', method: 'GET' });
  assert(indexHtml.statusCode === 200 && indexHtml.data.includes('ROOTSTOCK'), 'Serves index.html');

  const invHtml = await request({ host: 'localhost', port: 5096, path: '/inventory.html', method: 'GET' });
  assert(invHtml.statusCode === 200, 'Serves inventory.html');
  assert(invHtml.data.includes('PRODUCT #'), 'inventory.html contains PRODUCT # column header');
  assert(invHtml.data.includes('data-inventory-count'), 'inventory.html contains plant counter badge');

  const ordersHtml = await request({ host: 'localhost', port: 5096, path: '/orders.html', method: 'GET' });
  assert(ordersHtml.statusCode === 200, 'Serves orders.html');
  assert(!ordersHtml.data.includes('value="no_reply"'), 'orders.html modal does NOT contain no_reply status (removed)');
  assert(ordersHtml.data.includes('value="will_order"'), 'orders.html modal contains will_order status');
  assert(ordersHtml.data.includes('data-no-products-toggle'), 'orders.html contains no chosen product toggle option');
  assert(ordersHtml.data.includes('value="for_meetup"'), 'orders.html modal contains for_meetup status');
  assert(ordersHtml.data.includes('value="will_pickup"'), 'orders.html modal contains will_pickup status');
  assert(ordersHtml.data.includes('value="waiting_delivery"'), 'orders.html modal contains waiting_delivery status');

  const custHtml = await request({ host: 'localhost', port: 5096, path: '/customers.html', method: 'GET' });
  assert(custHtml.statusCode === 200, 'Serves customers.html');
  assert(custHtml.data.includes('data-sort-key="leadStatus"'), 'customers.html contains LEAD STATUS sortable column header');
  assert(custHtml.data.includes('data-convert-customer-modal'), 'customers.html contains Convert Customer confirmation modal');

  const stylesCss = await request({ host: 'localhost', port: 5096, path: '/styles.css', method: 'GET' });
  assert(stylesCss.statusCode === 200, 'Serves styles.css');
  assert(stylesCss.data.includes('.customer-lead-select'), 'styles.css has .customer-lead-select style');
  assert(stylesCss.data.includes('.is-converted'), 'styles.css has .is-converted badge style');
  assert(stylesCss.data.includes('.pos-no-product-banner'), 'styles.css has .pos-no-product-banner style');
  assert(stylesCss.data.includes('.order-status-badge.is-will-order') && stylesCss.data.includes('#15803d'), 'styles.css styles Will Order badge with light green (#15803d)');
  assert(stylesCss.data.includes('.order-status-badge.is-for-meetup') && stylesCss.data.includes('#a16207'), 'styles.css styles For Meetup badge with yellow (#a16207)');
  assert(stylesCss.data.includes('.order-status-badge.is-will-pickup') && stylesCss.data.includes('#c2410c'), 'styles.css styles Will Pickup badge with orange (#c2410c)');
  assert(ordersHtml.data.includes('data-pos-price-input'), 'orders.html includes editable UNIT PRICE input (data-pos-price-input)');

  // 3. Login
  const loginRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    loginIdentifier: 'justin123@gmail.com',
    password: 'Password123!'
  });
  assert(loginRes.statusCode === 200, 'Login returns 200 OK');
  assert(loginRes.json && loginRes.json.data && loginRes.json.data.role === 'admin', 'Logged in as Admin user');
  
  const setCookie = loginRes.headers['set-cookie'];
  assert(setCookie && setCookie.some(c => c.includes('RootStock.Auth')), 'Received RootStock.Auth session cookie');
  const authCookie = setCookie ? setCookie[0].split(';')[0] : '';

  // 4. Inventory Catalog
  const invRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(invRes.statusCode === 200, 'GET /api/inventory returns 200');
  assert(invRes.json.data.length >= 55, `Inventory contains at least 55 plants (found ${invRes.json.data.length})`);

  // 5. Customers Lead Status Verification
  const custRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(custRes.statusCode === 200, 'GET /api/customers returns 200');
  assert(Array.isArray(custRes.json.data), 'Customers data is an array');
  assert(custRes.json.data.length >= 38, `Customers count is >= 38 (found ${custRes.json.data.length})`);

  // Verify lead status presence on all customers
  const allHaveLeadStatus = custRes.json.data.every(c => c.leadStatus === 'new' || c.leadStatus === 'no_reply' || c.leadStatus === 'converted');
  assert(allHaveLeadStatus, 'All customers have valid leadStatus (new, no_reply, converted)');

  const newCount = custRes.json.data.filter(c => c.leadStatus === 'new').length;
  assert(newCount >= 35, `Majority of customers have 'new' status (found ${newCount}/${custRes.json.data.length})`);

  // 6. Test Creating a New Customer (Must default leadStatus to 'new')
  const testCustomerEmailNum = Date.now();
  const createCustRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: 'TestLead',
    lastName: `Customer${testCustomerEmailNum}`,
    contactNumber: '09123456789',
    address: 'Naga City, Camarines Sur'
  });
  assert(createCustRes.statusCode === 201, 'POST /api/customers returns 201 Created');
  assert(createCustRes.json?.data?.leadStatus === 'new', `Newly created customer has leadStatus defaulted to 'new' (got ${createCustRes.json?.data?.leadStatus})`);
  const createdCustomerId = createCustRes.json?.data?.customerId;

  // 7. Test Updating Lead Status to 'converted'
  if (createdCustomerId) {
    const updateLeadRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/customers/${createdCustomerId}/lead-status`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      leadStatus: 'converted'
    });
    assert(updateLeadRes.statusCode === 200, 'PUT /api/customers/:id/lead-status returns 200');
    assert(updateLeadRes.json?.data?.leadStatus === 'converted', 'Customer lead status successfully updated to converted');

    // Verify persisted
    const verifyLeadRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/customers/${createdCustomerId}`,
      method: 'GET',
      headers: { 'Cookie': authCookie }
    });
    assert(verifyLeadRes.json?.data?.leadStatus === 'converted', 'Customer lead status verified as converted in DB');
  }

  // 8. Orders Module Verification (No no_reply, supports "No chosen product yet" with will_order default)
  const ordersRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(ordersRes.statusCode === 200, 'GET /api/orders returns 200');
  assert(Array.isArray(ordersRes.json.data), 'Orders data is an array');

  // 9. Create an Order with "No chosen product yet" (items: [])
  let createEmptyOrderRes = null;
  let createdOrderId = null;
  if (createdCustomerId) {
    createEmptyOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: '/api/orders',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      customerId: createdCustomerId,
      status: 'will_order',
      dateOrdered: new Date().toISOString().split('T')[0],
      items: []
    });
    assert(createEmptyOrderRes.statusCode === 201, 'POST /api/orders allows empty items list when customer has not chosen products yet');
    assert(createEmptyOrderRes.json?.data?.status === 'will_order', 'Empty product order defaults to status "will_order"');
    assert(Number(createEmptyOrderRes.json?.data?.amount !== undefined ? createEmptyOrderRes.json?.data?.amount : (createEmptyOrderRes.json?.data?.totalAmount || 0)) === 0, 'Empty product order amount is 0.00');

    createdOrderId = createEmptyOrderRes.json?.data?.orderId;
    if (createdOrderId) {
      // Fetch order detail
      const fetchOrderRes = await request({
        host: 'localhost',
        port: 5096,
        path: `/api/orders/${createdOrderId}`,
        method: 'GET',
        headers: { 'Cookie': authCookie }
      });
      assert(fetchOrderRes.statusCode === 200, 'GET /api/orders/:id returns newly created inquiry order');
      assert(fetchOrderRes.json?.data?.status === 'will_order', 'Verified order has status "will_order"');
      assert(Array.isArray(fetchOrderRes.json?.data?.items) && fetchOrderRes.json.data.items.length === 0, 'Verified order has 0 line items');
    }
  }

  // 11. Cost Price & Inventory Enhancements
  assert(invHtml.data.includes('COST PRICE'), 'inventory.html contains COST PRICE column header');
  assert(invHtml.data.includes('id="product-cost-price"'), 'inventory.html contains Cost Price input field in create product modal');

  const invPlants = invRes.json.data;
  assert(invPlants.every(p => p.costPrice !== undefined), 'All inventory items return costPrice field');
  const plantsWithNaCost = invPlants.filter(p => p.costPrice === 'N/A');
  const plantsWithNumCost = invPlants.filter(p => typeof p.costPrice === 'number');
  assert(plantsWithNaCost.length > 0, `Plants with N/A cost price exist (found ${plantsWithNaCost.length}, e.g. Magic Fruit / Langka)`);
  assert(plantsWithNumCost.length > 0, `Plants with numeric cost price exist (found ${plantsWithNumCost.length})`);

  // Create product with blank cost price and classification -> should default to N/A
  const createBlankProdRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `Test Plant ${Date.now()}`,
    classificationName: '',
    price: 150,
    costPrice: '',
    stockQuantity: 10
  });
  assert(createBlankProdRes.statusCode === 201, 'POST /api/inventory with empty optional fields returns 201 Created');
  assert(createBlankProdRes.json?.data?.costPrice === 'N/A', 'Empty costPrice defaulted to "N/A"');
  assert(createBlankProdRes.json?.data?.classificationName === 'N/A', 'Empty classificationName defaulted to "N/A"');

  // Create product with explicit cost price
  const createCostProdRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `Cost Test Plant ${Date.now()}`,
    classificationName: 'Fruit-bearing Trees',
    price: 250,
    costPrice: 120,
    stockQuantity: 15
  });
  assert(createCostProdRes.statusCode === 201, 'POST /api/inventory with costPrice returns 201 Created');
  assert(createCostProdRes.json?.data?.costPrice === 120, 'Cost price correctly stored and returned as 120');

  // 12. Orders Table: ORDER ID Column Removed
  const ordersJs = await request({ host: 'localhost', port: 5096, path: '/orders.js', method: 'GET' });
  assert(ordersJs.statusCode === 200, 'Serves orders.js');
  assert(!ordersHtml.data.includes('>ORDER ID <'), 'orders.html does NOT contain ORDER ID column header');
  assert(!ordersJs.data.includes('<td>${orderId}</td>'), 'orders.js does NOT render orderId cell in table row');
  assert(!ordersJs.data.includes('"--/--/--"'), 'orders.js does NOT use "--/--/--" placeholder (replaced with "N/A")');

  // 13. Create Customer with missing optional fields -> defaults to N/A
  const createCustNaRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: 'OnlyFirst',
    lastName: '',
    contactNumber: '',
    address: ''
  });
  assert(createCustNaRes.statusCode === 201, 'POST /api/customers with blank optional fields returns 201 Created');
  assert(createCustNaRes.json?.data?.lastName === 'N/A', 'Missing lastName defaulted to "N/A"');
  assert(createCustNaRes.json?.data?.contactNumber === 'N/A', 'Missing contactNumber defaulted to "N/A"');
  assert(createCustNaRes.json?.data?.address === 'N/A', 'Missing address defaulted to "N/A"');

  // Check no "--" placeholders in any customers
  const verifyNoDashesInCust = custRes.json.data.every(c => c.contactNumber !== '--' && c.address !== '--');
  assert(verifyNoDashesInCust, 'All existing customer records have "--" replaced with "N/A" or real data');

  assert(stylesCss.data.includes('word-break: break-word'), 'styles.css includes word-break: break-word for text wrapping');
  assert(stylesCss.data.includes('.inventory-table th:nth-child(8)'), 'styles.css defines column widths for all 8 inventory columns');
  assert(stylesCss.data.includes('.orders-table th:nth-child(8)'), 'styles.css defines column widths for 8 orders columns (including PROFIT)');
  assert(ordersHtml.data.includes('>PROFIT <'), 'orders.html contains PROFIT column header');
  assert(ordersJs.data.includes('order-profit-cell'), 'orders.js renders order-profit-cell in table row');
  assert(ordersJs.data.includes('data-order-action="edit"'), 'orders.js row markup includes Edit button');

  // 15. Floating Delete Bar across modules
  assert(stylesCss.data.includes('.floating-bulk-bar'), 'styles.css defines .floating-bulk-bar');
  assert(stylesCss.data.includes('.floating-bulk-bar.is-visible'), 'styles.css defines .floating-bulk-bar.is-visible');

  assert(custHtml.data.includes('data-customers-bulk-bar'), 'customers.html includes data-customers-bulk-bar');
  assert(custHtml.data.includes('data-select-all-customers'), 'customers.html includes data-select-all-customers');
  assert(custHtml.data.includes('data-delete-confirm-modal'), 'customers.html includes data-delete-confirm-modal');

  assert(ordersHtml.data.includes('data-orders-bulk-bar'), 'orders.html includes data-orders-bulk-bar');
  assert(ordersHtml.data.includes('data-select-all-orders'), 'orders.html includes data-select-all-orders');
  assert(ordersHtml.data.includes('data-order-delete-confirm-modal'), 'orders.html includes data-order-delete-confirm-modal');

  assert(invHtml.data.includes('data-inventory-bulk-bar'), 'inventory.html includes data-inventory-bulk-bar');
  assert(invHtml.data.includes('data-select-all-inventory'), 'inventory.html includes data-select-all-inventory');
  assert(invHtml.data.includes('data-inventory-delete-confirm-modal'), 'inventory.html includes data-inventory-delete-confirm-modal');

  // 16. Customers Table: Customer ID (001-n) and Date Added (MM/DD/YY)
  assert(custHtml.data.includes('CUSTOMER ID'), 'customers.html includes CUSTOMER ID header');
  assert(custHtml.data.includes('DATE ADDED'), 'customers.html includes DATE ADDED header');
  assert(custRes.json.data[0].formattedCustomerId !== undefined, 'Customer object contains formattedCustomerId');
  assert(/^\d{3,}$/.test(custRes.json.data[0].formattedCustomerId), `Customer ID is formatted as 001-n (got ${custRes.json.data[0].formattedCustomerId})`);
  assert(custRes.json.data[0].dateAdded !== undefined, 'Customer object contains dateAdded');
  assert(/^\d{2}\/\d{2}\/\d{2}$/.test(custRes.json.data[0].dateAdded), `Date added is formatted as MM/DD/YY (got ${custRes.json.data[0].dateAdded})`);

  // Newly created customer also receives formattedCustomerId and current dateAdded
  assert(createCustNaRes.json?.data?.formattedCustomerId !== undefined, 'Created customer has formattedCustomerId');
  assert(/^\d{2}\/\d{2}\/\d{2}$/.test(createCustNaRes.json?.data?.dateAdded), `Created customer has current dateAdded (got ${createCustNaRes.json?.data?.dateAdded})`);

  // 17. Orders Table: View button opens Invoice Modal, Export button exports to spreadsheet
  assert(ordersJs.data.includes('data-order-action="view"'), 'orders.js row markup includes View button');
  assert(ordersJs.data.includes('data-order-action="export"'), 'orders.js row markup includes Export button');
  assert(ordersJs.data.includes('data-order-action="export"'), 'orders.js row markup includes Export button');
  assert(ordersJs.data.includes('openInvoiceChoiceModal'), 'orders.js connects View button to openInvoiceChoiceModal');
  assert(ordersJs.data.includes('openAdminInvoiceModal'), 'orders.js includes openAdminInvoiceModal');
  assert(ordersJs.data.includes('openInvoiceModal'), 'orders.js includes openInvoiceModal');
  assert(ordersJs.data.includes('exportSingleOrderReport'), 'orders.js connects Export button to exportSingleOrderReport');
  assert(ordersJs.data.includes('is-export') && stylesCss.data.includes('.user-action-button.is-export'), 'orders Export button has is-export class');
  assert(stylesCss.data.includes('#ea580c'), 'styles.css styles Export button as orange (#ea580c)');

  // 18. Invoice Modal Specification:
  // - "Leni's Nursery"
  // - "09764718866"
  // - No subtotal
  // - No delivery fee
  // - No PDF export button
  // - Close button present and right-aligned
  // - Top right close X icon
  // - No logo box (removed per user request)
  // - Scrollable modal card (max-height & overflow-y: auto)
  assert(ordersHtml.data.includes('data-invoice-modal'), 'orders.html includes data-invoice-modal');
  assert(ordersHtml.data.includes("Leni's Nursery"), 'orders.html Invoice modal includes "Leni\'s Nursery" in FROM');
  assert(ordersHtml.data.includes('09764718866'), 'orders.html Invoice modal includes "09764718866" in FROM');
  assert(!ordersHtml.data.includes('SUBTOTAL') && !ordersJs.data.includes('SUBTOTAL'), 'Invoice modal has SUBTOTAL removed');
  assert(!ordersHtml.data.includes('DELIVERY FEE') && !ordersJs.data.includes('DELIVERY FEE'), 'Invoice modal has DELIVERY FEE removed');
  assert(!ordersHtml.data.includes('Save as PDF') && !ordersHtml.data.includes('Export to PDF'), 'Invoice modal does NOT contain Save/Export to PDF');
  assert(!ordersHtml.data.includes('class="invoice-close-btn"'), 'orders.html has red close button removed from floating invoices');
  assert(!custHtml.data.includes('data-close-invoice class="invoice-close-btn"'), 'customers.html has red close button removed from floating invoice');
  assert(ordersHtml.data.includes('data-export-invoice-png="customer"'), 'orders.html includes Export as PNG button for Customer Invoice');
  assert(ordersHtml.data.includes('data-export-invoice-png="admin"'), 'orders.html includes Export as PNG button for Admin Invoice');
  assert(custHtml.data.includes('data-export-invoice-png="customer"'), 'customers.html includes Export as PNG button for Customer Invoice');
  assert(ordersJs.data.includes('buildInvoicePngFilename'), 'orders.js defines buildInvoicePngFilename');
  assert(ordersJs.data.includes('exportInvoiceCardAsPng'), 'orders.js defines exportInvoiceCardAsPng');
  assert(ordersJs.data.includes('e.shiftKey'), 'orders.js supports Shift-click range checkbox selection');
  assert(!ordersHtml.data.includes('invoice-logo-box'), 'orders.html invoice modal has logo removed');
  assert(stylesCss.data.includes('overflow-y: auto') && stylesCss.data.includes('max-height: calc(100vh'), 'styles.css defines scrollable invoice-modal-card');
  assert(stylesCss.data.includes('.invoice-export-png-btn'), 'styles.css defines .invoice-export-png-btn');
  assert(stylesCss.data.includes('bottom: 24px !important') && stylesCss.data.includes('right: 28px !important'), 'styles.css positions floating delete button fixed in the bottom-right corner');

  // Floating Delete button label and single-click behavior
  assert(ordersHtml.data.includes('data-orders-bulk-delete') && ordersHtml.data.includes('<span>Delete</span>'), 'orders.html has single floating Delete button labeled Delete');
  assert(invHtml.data.includes('data-inventory-bulk-delete') && invHtml.data.includes('<span>Delete</span>'), 'inventory.html has single floating Delete button labeled Delete');
  assert(custHtml.data.includes('data-customers-bulk-delete') && custHtml.data.includes('<span>Delete</span>'), 'customers.html has single floating Delete button labeled Delete');

  // Customer Purchase History Modal verification
  assert(custHtml.data.includes('data-customer-history-modal'), 'customers.html includes data-customer-history-modal');
  assert(custHtml.data.includes('CUSTOMER PURCHASE HISTORY'), 'customers.html contains CUSTOMER PURCHASE HISTORY header');
  assert(custHtml.data.includes('data-customer-history-table-body'), 'customers.html contains purchase history table body');
  assert(custHtml.data.includes('data-invoice-modal'), 'customers.html includes floating invoice modal for order click preview');
  assert(custHtml.data.includes('customer-history-footer'), 'customers.html includes customer-history-footer with Close button');
  assert(stylesCss.data.includes('.customer-history-modal'), 'styles.css defines .customer-history-modal');
  assert(stylesCss.data.includes('.customer-history-table'), 'styles.css defines .customer-history-table');

  const custJs = await request({ host: 'localhost', port: 5096, path: '/customers.js', method: 'GET' });
  assert(custJs.data.includes('data-customer-action="view-history"'), 'customers.js renders View button for purchase history');
  assert(custJs.data.includes('openCustomerHistoryModal'), 'customers.js defines openCustomerHistoryModal');
  assert(custJs.data.includes('closeCustomerPurchaseHistoryModal'), 'customers.js defines closeCustomerPurchaseHistoryModal');
  assert(custJs.data.includes('openInvoiceModal'), 'customers.js defines openInvoiceModal for row click');

  // Test Customer Orders API endpoint
  const custOrdersRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers/27/orders',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(custOrdersRes.statusCode === 200, 'GET /api/customers/:id/orders returns 200 OK');
  assert(Array.isArray(custOrdersRes.json?.data), 'Customer orders returned as array');
  if (custOrdersRes.json?.data?.length > 0) {
    const firstOrder = custOrdersRes.json.data[0];
    assert(firstOrder.orderId !== undefined && firstOrder.orderDate !== undefined && firstOrder.totalAmount !== undefined, 'Customer order contains orderId, orderDate, and totalAmount');
  }

  // 19. Waiting for Delivery Flow and Modals
  assert(ordersHtml.data.includes('data-waiting-delivery-modal'), 'orders.html includes data-waiting-delivery-modal confirmation modal');
  assert(ordersJs.data.includes('applyWaitingDeliveryStatus'), 'orders.js includes applyWaitingDeliveryStatus flow');
  assert(ordersJs.data.includes('openOrderCreateForCustomer'), 'orders.js includes openOrderCreateForCustomer method');

  // 20. Invoice Choice and Admin Invoice Modal with Cost Price and Profit
  assert(ordersHtml.data.includes('data-invoice-choice-modal'), 'orders.html includes data-invoice-choice-modal');
  assert(ordersHtml.data.includes('data-choose-invoice-type="customer"'), 'orders.html choice modal has Customer Invoice card');
  assert(ordersHtml.data.includes('data-choose-invoice-type="admin"'), 'orders.html choice modal has Admin Invoice card');
  assert(ordersHtml.data.includes('data-admin-invoice-modal'), 'orders.html includes data-admin-invoice-modal');
  assert(ordersHtml.data.includes('data-admin-invoice-total-revenue'), 'orders.html admin invoice has Total Revenue');
  assert(ordersHtml.data.includes('data-admin-invoice-total-cost'), 'orders.html admin invoice has Total Cost');
  assert(ordersHtml.data.includes('data-admin-invoice-total-profit'), 'orders.html admin invoice has Total Profit');

  const testOrderDetailRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${createdOrderId || 1}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  if (testOrderDetailRes.statusCode === 200 && testOrderDetailRes.json?.data) {
    const orderData = testOrderDetailRes.json.data;
    assert(orderData.totalCost !== undefined, 'Order detail API returns totalCost');
    assert(orderData.totalProfit !== undefined, 'Order detail API returns totalProfit');
  }

  // 21. 0-Stock Nursery Sourcing Confirmation Modal
  assert(ordersHtml.data.includes('data-nursery-confirm-modal'), 'orders.html includes data-nursery-confirm-modal');
  assert(ordersHtml.data.includes('supplied from other nurseries'), 'orders.html nursery confirmation asks if supplied from other nurseries');
  assert(ordersJs.data.includes('0 in stock (external nursery)'), 'orders.js permits selecting 0-stock products with external nursery badge');

  // 22. Historical Price Immutability and Profit Verification
  const costProdId = createCostProdRes.json?.data?.plantId;
  let testOrderId = null;
  if (createdCustomerId && costProdId) {
    const createOrderWithItemsRes = await request({
      host: 'localhost',
      port: 5096,
      path: '/api/orders',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      customerId: createdCustomerId,
      status: 'will_order',
      dateOrdered: '2026-09-14',
      discount: 20,
      priceType: 'retail',
      items: [
        { plantId: costProdId, quantity: 2, unitPrice: 250, costPrice: 120 }
      ]
    });
    assert(createOrderWithItemsRes.statusCode === 201, 'POST /api/orders with items, discount and priceType returns 201');
    testOrderId = createOrderWithItemsRes.json?.data?.orderId;
    
    // Total should be (250 * 2) - 20 = 480
    // Total cost is 120 * 2 = 240
    // Profit is 480 - 240 = 240
    assert(Number(createOrderWithItemsRes.json?.data?.amount) === 480, `Order amount factored discount (expected 480, got ${createOrderWithItemsRes.json?.data?.amount})`);
    assert(Number(createOrderWithItemsRes.json?.data?.profit) === 240, `Order profit calculated (expected 240, got ${createOrderWithItemsRes.json?.data?.profit})`);

    // Now change plant price in inventory to 300, costPrice 150
    await request({
      host: 'localhost',
      port: 5096,
      path: `/api/inventory/${costProdId}`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      plantName: 'Cost Test Plant Updated',
      price: 300,
      costPrice: 150,
      stockQuantity: 15
    });

    // Re-fetch order from GET /api/orders/:id and verify existing order in DB is NOT modified automatically
    const checkOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}`,
      method: 'GET',
      headers: { 'Cookie': authCookie }
    });
    const orderItems = checkOrderRes.json?.data?.items || [];
    assert(orderItems.length === 1, 'Order has 1 item');
    assert(Number(orderItems[0].unitPrice) === 250, `Past order price in DB remains 250 when inventory price changed (got ${orderItems[0].unitPrice})`);
    assert(Number(checkOrderRes.json?.data?.totalAmount) === 480, `Past order total amount remains 480 (got ${checkOrderRes.json?.data?.totalAmount})`);
    assert(Number(checkOrderRes.json?.data?.totalProfit) === 240, `Past order profit remains 240 (got ${checkOrderRes.json?.data?.totalProfit})`);

    // 23. Test Editing Order Details on Non-Delivered Order (PUT /api/orders/:id) using the updated plant price (300)
    const editOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      customerId: createdCustomerId,
      status: 'for_meetup',
      dateOrdered: '2026-09-14',
      discount: 50,
      priceType: 'retail',
      items: [
        { plantId: costProdId, quantity: 3, unitPrice: 300, costPrice: 150 }
      ]
    });
    assert(editOrderRes.statusCode === 200, 'PUT /api/orders/:id updates order details for non-delivered order with updated plant price');
    assert(Number(editOrderRes.json?.data?.amount) === 850, `Updated order amount is 850 (got ${editOrderRes.json?.data?.amount})`);
    assert(Number(editOrderRes.json?.data?.profit) === 400, `Updated order profit is 400 (got ${editOrderRes.json?.data?.profit})`);

    // 24. Test Delivered Order Protection: Prevent changing status and editing once delivered
    const deliverOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}/status`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      status: 'delivered'
    });
    assert(deliverOrderRes.statusCode === 200, 'PUT /api/orders/:id/status updates status to delivered');

    // Attempt to change status of delivered order -> must be prevented (400 Bad Request)
    const changeDeliveredStatusRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}/status`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      status: 'will_order'
    });
    assert(changeDeliveredStatusRes.statusCode === 400, 'Prevent changing status of delivered order (returns 400 Bad Request)');

    // Attempt to change status of delivered order via edit -> must be prevented (400 Bad Request)
    const changeStatusDeliveredRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      customerId: createdCustomerId,
      status: 'will_order',
      dateOrdered: '2026-09-14',
      discount: 10
    });
    assert(changeStatusDeliveredRes.statusCode === 400, 'Prevent changing status of delivered order in edit (returns 400 Bad Request)');

    // Editing delivered order details (discount, items, cost price) while keeping status delivered -> allowed (200 OK)
    const editDeliveredOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      customerId: createdCustomerId,
      status: 'delivered',
      dateOrdered: '2026-09-14',
      discount: 50,
      items: [{
        plantId: costProdId,
        quantity: 3,
        unitPrice: 300,
        costPrice: 120
      }]
    });
    assert(editDeliveredOrderRes.statusCode === 200, 'Allow editing delivered order without changing status (returns 200 OK)');

    // Now change plant price in inventory again (to 999) and verify delivered order prices do NOT change
    await request({
      host: 'localhost',
      port: 5096,
      path: `/api/inventory/${costProdId}`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      plantName: 'Cost Test Plant Updated 999',
      price: 999,
      costPrice: 500,
      stockQuantity: 15
    });

    const checkDeliveredOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${testOrderId}`,
      method: 'GET',
      headers: { 'Cookie': authCookie }
    });
    const deliveredItems = checkDeliveredOrderRes.json?.data?.items || [];
    assert(deliveredItems.length === 1, 'Delivered order has 1 item');
    assert(Number(deliveredItems[0].unitPrice) === 300, `Delivered order price remains 300 and does not change after delivery (got ${deliveredItems[0].unitPrice})`);
    assert(Number(deliveredItems[0].costPrice) === 120, `Delivered order cost price updated to 120 (got ${deliveredItems[0].costPrice})`);
    assert(Number(checkDeliveredOrderRes.json?.data?.totalAmount) === 850, `Delivered order total amount is 850 after discount 50 (got ${checkDeliveredOrderRes.json?.data?.totalAmount})`);

    // Clean up test order
    await request({
      host: 'localhost',
      port: 5096,
      path: '/api/orders',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      ids: [testOrderId]
    });

    // Clean up test plant
    await request({
      host: 'localhost',
      port: 5096,
      path: '/api/inventory',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      ids: [costProdId]
    });
  }

  // 24. Deletion Functionality (Bulk & Single) for Customers, Orders, Inventory
  // Test deleting the temporary customer created in test #13
  const tempCustId = createCustNaRes.json?.data?.customerId;
  if (tempCustId) {
    const delCustRes = await request({
      host: 'localhost',
      port: 5096,
      path: '/api/customers',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      ids: [tempCustId]
    });
    assert(delCustRes.statusCode === 200, 'DELETE /api/customers successfully bulk deletes selected customers');

    const verifyDelCust = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/customers/${tempCustId}`,
      method: 'GET',
      headers: { 'Cookie': authCookie }
    });
    assert(verifyDelCust.statusCode === 404, 'Deleted customer is no longer found in DB');
  }

  // Test deleting the temporary product created in test #11
  const tempProdId = createBlankProdRes.json?.data?.plantId;
  if (tempProdId) {
    const delProdRes = await request({
      host: 'localhost',
      port: 5096,
      path: '/api/inventory',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      ids: [tempProdId]
    });
    assert(delProdRes.statusCode === 200, 'DELETE /api/inventory successfully bulk deletes selected products');
  }

  // Test deleting order created in test #9
  const tempOrderId = createEmptyOrderRes?.json?.data?.orderId;
  if (tempOrderId) {
    const delOrderRes = await request({
      host: 'localhost',
      port: 5096,
      path: '/api/orders',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      ids: [tempOrderId]
    });
    assert(delOrderRes.statusCode === 200, 'DELETE /api/orders successfully bulk deletes selected orders');

    const verifyDelOrder = await request({
      host: 'localhost',
      port: 5096,
      path: `/api/orders/${tempOrderId}`,
      method: 'GET',
      headers: { 'Cookie': authCookie }
    });
    assert(verifyDelOrder.statusCode === 404, 'Deleted order is no longer found in DB');
  }

  // 26. Orange date tracking for upcoming orders within 7 days
  assert(ordersJs.data.includes('isOrderDateSoon'), 'orders.js includes isOrderDateSoon helper');
  assert(ordersJs.data.includes('order-date-soon'), 'orders.js attaches order-date-soon class');
  assert(stylesCss.data.includes('.order-date-soon'), 'styles.css defines .order-date-soon class');
  assert(stylesCss.data.includes('#ea580c'), 'styles.css defines #ea580c orange color for order dates soon');

  // 27. Bottom right placement of export button and full unclipped export
  assert(stylesCss.data.includes('.invoice-footer-bar'), 'styles.css defines .invoice-footer-bar');
  assert(stylesCss.data.includes('position: sticky'), 'styles.css .invoice-footer-bar uses sticky docking');
  assert(stylesCss.data.includes('justify-content: flex-end'), 'styles.css .invoice-footer-bar aligns export button to bottom right');
  assert(ordersJs.data.includes('cardElement.cloneNode(true)'), 'orders.js clones invoice card for full unclipped PNG export');
  assert(ordersJs.data.includes('clone.scrollHeight'), 'orders.js measures full scrollHeight for full unclipped export');
  assert(custJs.data.includes('cardElement.cloneNode(true)'), 'customers.js clones invoice card for full unclipped PNG export');
  assert(custJs.data.includes('clone.scrollHeight'), 'customers.js measures full scrollHeight for full unclipped export');

    // 28. Delivered Order Lock UI validation & Cost price input
    assert(ordersHtml.data.includes('data-pos-cost-input'), 'orders.html includes data-pos-cost-input for cost price');
    assert(ordersJs.data.includes('costInput'), 'orders.js supports cost price input in order modal');
    assert(ordersJs.data.includes('Delivered orders cannot have their status changed'), 'orders.js blocks changing status of delivered orders');
    assert(stylesCss.data.includes('.user-action-button:disabled'), 'styles.css defines disabled state for user-action-button');
    assert(stylesCss.data.includes('.order-status-badge:disabled'), 'styles.css defines disabled state for order-status-badge');

  // 29. Date Ordered N/A Support
  const createOrderNaRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: createdCustomerId,
    dateOrdered: 'N/A',
    noChosenProduct: true,
    items: []
  });
  assert(createOrderNaRes.statusCode === 201, 'POST /api/orders succeeds with dateOrdered: "N/A"');
  assert(createOrderNaRes.json?.data?.dateOrdered === 'N/A', 'Created order response preserves dateOrdered as "N/A"');
  const naOrderId = createOrderNaRes.json?.data?.orderId;

  const getNaOrderRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${naOrderId}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(getNaOrderRes.statusCode === 200, 'GET /api/orders/:id retrieves order with dateOrdered: "N/A"');
  assert(getNaOrderRes.json?.data?.dateOrdered === 'N/A', 'GET /api/orders/:id returns dateOrdered: "N/A"');

  // Test empty string dateOrdered defaults to "N/A"
  const createOrderBlankDateRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: createdCustomerId,
    dateOrdered: '',
    noChosenProduct: true,
    items: []
  });
  assert(createOrderBlankDateRes.statusCode === 201, 'POST /api/orders succeeds with empty dateOrdered');
  assert(createOrderBlankDateRes.json?.data?.dateOrdered === 'N/A', 'Empty dateOrdered defaults to "N/A"');
  const blankDateOrderId = createOrderBlankDateRes.json?.data?.orderId;

  // Cleanup naOrderId and blankDateOrderId
  await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    ids: [naOrderId, blankDateOrderId]
  });

  assert(ordersHtml.data.includes('data-order-date-na'), 'orders.html has data-order-date-na toggle checkbox');
  assert(ordersJs.data.includes('data-order-date-na'), 'orders.js references data-order-date-na toggle checkbox');
  assert(ordersJs.data.includes('let dateOrdered = "N/A"'), 'orders.js normalizes missing or N/A dates to "N/A"');

  // 30. Customer Address Field on Orders Table
  assert(ordersHtml.data.includes('data-sort-key="address">ADDRESS'), 'orders.html includes sortable ADDRESS column header');
  const addressHeaderIdx = ordersHtml.data.indexOf('data-sort-key="address"');
  const contactHeaderIdx = ordersHtml.data.indexOf('data-sort-key="contactNumber"');
  assert(addressHeaderIdx !== -1 && contactHeaderIdx !== -1 && addressHeaderIdx < contactHeaderIdx, 'orders.html places ADDRESS column header before CONTACT NO.');

  assert(ordersJs.data.includes('<td>${address}</td>'), 'orders.js renders address cell in order row markup');
  const addressCellIdx = ordersJs.data.indexOf('<td>${address}</td>');
  const contactCellIdx = ordersJs.data.indexOf('<td>${contactNumber}</td>');
  assert(addressCellIdx !== -1 && contactCellIdx !== -1 && addressCellIdx < contactCellIdx, 'orders.js renders ADDRESS cell before CONTACT NUMBER cell');

  assert(stylesCss.data.includes('.orders-table th:nth-child(9)'), 'styles.css defines column widths for all 9 orders columns');
  assert(stylesCss.data.includes('.orders-table th:nth-child(10)'), 'styles.css defines column widths for all 10 orders columns');
  assert(ordersHtml.data.includes('data-sort-key="orderId">ID'), 'orders.html includes sortable ID column header');
  const idHeaderIdx = ordersHtml.data.indexOf('data-sort-key="orderId"');
  const statusHeaderIdx = ordersHtml.data.indexOf('data-sort-key="status"');
  assert(idHeaderIdx !== -1 && statusHeaderIdx !== -1 && idHeaderIdx < statusHeaderIdx, 'orders.html places ID column before STATUS');
  assert(ordersJs.data.includes('#${orderId}</td>'), 'orders.js renders formatted order ID in order row markup');
  assert(ordersJs.data.includes('orderId: (o) => Number(o.orderId) || 0'), 'orders.js includes numeric orderId sort extractor');

  const ordersListRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(ordersListRes.statusCode === 200, 'GET /api/orders returns 200 OK');
  assert(Array.isArray(ordersListRes.json?.data) && ordersListRes.json.data.length > 0, 'GET /api/orders returns orders array');
  const allOrdersHaveAddress = ordersListRes.json.data.every(o => typeof o.address === 'string' && o.address.length > 0);
  assert(allOrdersHaveAddress, 'All orders returned by GET /api/orders have an address string field');

  // 31. Duplication Checks (Customers & Inventory), Orders Repeat Allowance, Order Editing Single-Instance, and Delivered Confirmation
  const runId = Date.now();

  // A. Customer duplicate checks
  const createCust1 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `DupUnique_${runId}`,
    lastName: `CustOne_${runId}`,
    contactNumber: '09123456789',
    address: '123 Unique St'
  });
  assert(createCust1.statusCode === 201, 'POST /api/customers creates unique customer (201)');
  const cust1Id = createCust1.json?.data?.customerId;

  const createCustDuplicate = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `  dupunique_${runId}  `,
    lastName: `  custone_${runId}  `,
    contactNumber: '09999999999',
    address: '456 Other St'
  });
  assert(createCustDuplicate.statusCode === 400, 'POST /api/customers rejects duplicate customer name (400 Bad Request)');
  assert(String(createCustDuplicate.json?.message || '').toLowerCase().includes('already exists'), 'Duplicate customer returns clear message');

  const createCust2 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `DupUniqueTwo_${runId}`,
    lastName: `CustTwo_${runId}`,
    contactNumber: '09223456789',
    address: '789 Unique Ave'
  });
  assert(createCust2.statusCode === 201, 'POST /api/customers creates second unique customer (201)');
  const cust2Id = createCust2.json?.data?.customerId;

  const updateCustToDuplicate = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/customers/${cust2Id}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `DupUnique_${runId}`,
    lastName: `CustOne_${runId}`,
    contactNumber: '09223456789',
    address: '789 Unique Ave'
  });
  assert(updateCustToDuplicate.statusCode === 400, 'PUT /api/customers/:id rejects renaming to another customer name (400 Bad Request)');

  const updateCustSelf = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/customers/${cust2Id}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `DupUniqueTwo_${runId}`,
    lastName: `CustTwo_${runId}`,
    contactNumber: '09223456789',
    address: '789 Unique Ave Suite B'
  });
  assert(updateCustSelf.statusCode === 200, 'PUT /api/customers/:id allows updating customer with same name (self-update)');

  // B. Plant duplicate checks
  const createPlant1 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `DupPlantAlpha_${runId}`,
    price: 350,
    costPrice: 150,
    stockQuantity: 20
  });
  assert(createPlant1.statusCode === 201, 'POST /api/inventory creates unique plant (201)');
  const plant1Id = createPlant1.json?.data?.plantId;

  const createPlantDuplicate = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `  dupplantalpha_${runId}  `,
    price: 400,
    costPrice: 200,
    stockQuantity: 10
  });
  assert(createPlantDuplicate.statusCode === 400, 'POST /api/inventory rejects duplicate plant name (400 Bad Request)');
  assert(String(createPlantDuplicate.json?.message || '').toLowerCase().includes('already exists'), 'Duplicate plant returns clear message');

  const createPlant2 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `DupPlantBeta_${runId}`,
    price: 500,
    costPrice: 250,
    stockQuantity: 15
  });
  assert(createPlant2.statusCode === 201, 'POST /api/inventory creates second unique plant (201)');
  const plant2Id = createPlant2.json?.data?.plantId;

  const updatePlantToDuplicate = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/inventory/${plant2Id}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `DupPlantAlpha_${runId}`,
    price: 500,
    costPrice: 250,
    stockQuantity: 15
  });
  assert(updatePlantToDuplicate.statusCode === 400, 'PUT /api/inventory/:id rejects renaming to another plant name (400 Bad Request)');

  const updatePlantSelf = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/inventory/${plant2Id}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `DupPlantBeta_${runId}`,
    price: 520,
    costPrice: 260,
    stockQuantity: 18
  });
  assert(updatePlantSelf.statusCode === 200, 'PUT /api/inventory/:id allows updating plant with same name (self-update)');

  // C. Orders allow repeat customer orders (exemption)
  const createRepeatOrder1 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: cust1Id,
    status: 'will_order',
    priceType: 'retail',
    items: [{ plantId: plant1Id, quantity: 1, unitPrice: 350 }]
  });
  assert(createRepeatOrder1.statusCode === 201, 'POST /api/orders creates initial order for customer (201)');
  const order1Id = createRepeatOrder1.json?.data?.orderId;

  const createRepeatOrder2 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: cust1Id,
    status: 'will_order',
    priceType: 'retail',
    items: [{ plantId: plant1Id, quantity: 2, unitPrice: 350 }]
  });
  assert(createRepeatOrder2.statusCode === 201, 'POST /api/orders allows repeat orders for the same customer (201)');
  const order2Id = createRepeatOrder2.json?.data?.orderId;

  // D. Order editing preserves single instance without creating duplicate
  const ordersBeforeEditRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  const countBeforeEdit = ordersBeforeEditRes.json?.data?.length || 0;

  const editOrderRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${order1Id}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: cust1Id,
    status: 'for_meetup',
    priceType: 'retail',
    discount: 25,
    items: [{ plantId: plant1Id, quantity: 3, unitPrice: 350 }]
  });
  assert(editOrderRes.statusCode === 200, 'PUT /api/orders/:id successfully updates order (200)');

  const ordersAfterEditRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  const countAfterEdit = ordersAfterEditRes.json?.data?.length || 0;
  assert(countBeforeEdit === countAfterEdit, `Editing an order does NOT create a duplicate instance (count was ${countBeforeEdit}, now ${countAfterEdit})`);

  const editedOrderCheck = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${order1Id}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(editedOrderCheck.json?.data?.status === 'for_meetup', 'Edited order status correctly updated');
  assert(Number(editedOrderCheck.json?.data?.discount) === 25, 'Edited order discount correctly updated');

  // E. Delivered Confirmation Modal & Badge Styling
  assert(ordersHtml.data.includes('data-delivered-confirm-modal'), 'orders.html includes data-delivered-confirm-modal');
  assert(ordersHtml.data.includes('data-delivered-confirm-proceed'), 'orders.html includes data-delivered-confirm-proceed button');
  assert(ordersHtml.data.includes('data-delivered-confirm-cancel'), 'orders.html includes data-delivered-confirm-cancel button');
  assert(ordersJs.data.includes('data-delivered-confirm-modal'), 'orders.js references data-delivered-confirm-modal');
  assert(ordersJs.data.includes('data-delivered-confirm-proceed'), 'orders.js hooks into proceed button');
  assert(ordersJs.data.includes('data-delivered-confirm-cancel'), 'orders.js hooks into cancel button');
  const customersJs = await request({ host: 'localhost', port: 5096, path: '/customers.js', method: 'GET' });
  const inventoryJs = await request({ host: 'localhost', port: 5096, path: '/inventory.js', method: 'GET' });
  assert(customersJs.data.includes('validateCustomerPayload'), 'customers.js includes validateCustomerPayload with duplicate detection');
  assert(inventoryJs.data.includes('validateInventoryProductPayload'), 'inventory.js includes validateInventoryProductPayload with duplicate detection');

  // Status badge colors in styles.css
  assert(stylesCss.data.includes('.order-status-badge.is-will-order'), 'styles.css styles is-will-order badge');
  assert(stylesCss.data.includes('.order-status-badge.is-for-meetup'), 'styles.css styles is-for-meetup badge');
  assert(stylesCss.data.includes('.order-status-badge.is-will-pickup'), 'styles.css styles is-will-pickup badge');
  assert(stylesCss.data.includes('#15803d'), 'styles.css uses light green (#15803d) for will_order');
  assert(stylesCss.data.includes('#a16207'), 'styles.css uses yellow (#a16207) for for_meetup');
  assert(stylesCss.data.includes('#c2410c'), 'styles.css uses orange (#c2410c) for will_pickup');

  // 33. Batch Add Customers Verification (Choice modal with 1 or Multiple customers)
  assert(custHtml.data.includes('data-open-add-customer'), 'customers.html includes Add Customer button');
  assert(custHtml.data.includes('data-customer-choice-modal'), 'customers.html includes Customer Choice modal (Single vs Batch)');
  assert(custHtml.data.includes('data-choose-customer-type="single"'), 'Customer Choice modal includes Add 1 Customer option');
  assert(custHtml.data.includes('data-choose-customer-type="batch"'), 'Customer Choice modal includes Add Multiple Customers option');
  assert(custHtml.data.includes('data-batch-customer-modal'), 'customers.html includes data-batch-customer-modal');
  assert(custHtml.data.includes('data-batch-customer-tbody'), 'customers.html includes batch customers table body');
  assert(!custHtml.data.includes('data-batch-paste-box'), 'customers.html removed quick paste box');
  assert(!custHtml.data.includes('data-batch-toggle-paste'), 'customers.html removed paste from spreadsheet button');
  assert(!custHtml.data.includes('aria-label="Close modal"'), 'customers.html removed X close button from batch modal header');
  assert(custHtml.data.includes('LEAD STATUS'), 'batch-customers-grid includes LEAD STATUS header');
  assert(customersJs.data.includes('data-field="leadStatus"'), 'batch customer table row includes leadStatus select');
  assert(customersJs.data.includes('initializeBatchCustomerModal'), 'customers.js defines initializeBatchCustomerModal');
  assert(customersJs.data.includes('initializeCustomerChoiceModal'), 'customers.js defines initializeCustomerChoiceModal');
  assert(stylesCss.data.includes('.batch-customer-modal'), 'styles.css defines .batch-customer-modal');
  assert(stylesCss.data.includes('.customer-choice-modal'), 'styles.css defines .customer-choice-modal');
  assert(!custHtml.data.includes('data-switch-to-batch-customer'), 'customers.html removed switch to multiple customers button from single customer modal');
  assert(!custHtml.data.includes('data-switch-to-single-customer'), 'customers.html removed switch to single customer button from batch customer modal');
  assert(!custHtml.data.includes('customer-mode-tab-bar'), 'customers.html removed mode tabs from customer modals');
  assert(!custHtml.data.includes('data-batch-add-row'), 'customers.html removed Add Row button');
  assert(!custHtml.data.includes('batch-del-row-btn'), 'customers.html removed delete row button from markup');
  assert(!customersJs.data.includes('batch-del-row-btn'), 'customers.js removed delete row button from dynamic rows');
  assert(!customersJs.data.includes('data-batch-add-row'), 'customers.js removed add row button reference');

  // Test POST /api/customers/batch execution
  const batchCustPayload = {
    customers: [
      {
        firstName: `BatchCustA_${runId}`,
        lastName: `Test_${runId}`,
        contactNumber: '09112223344',
        address: '101 Batch Lane',
        leadStatus: 'converted'
      },
      {
        firstName: `BatchCustB_${runId}`,
        lastName: `Test_${runId}`,
        contactNumber: '09556667788',
        address: '102 Batch Boulevard',
        leadStatus: 'no_reply'
      }
    ]
  };

  const batchCustRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers/batch',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, batchCustPayload);

  assert(batchCustRes.statusCode === 201, 'POST /api/customers/batch returns 201 Created');
  assert(batchCustRes.json?.success === true, 'Batch customers response indicates success');
  assert(batchCustRes.json?.addedCount === 2, 'Batch customer addedCount is 2');
  assert(Array.isArray(batchCustRes.json?.data) && batchCustRes.json.data.length === 2, 'Batch response contains 2 customer objects');
  assert(batchCustRes.json?.data?.[0]?.leadStatus === 'converted', 'Batch customer 1 created with converted leadStatus');
  assert(batchCustRes.json?.data?.[1]?.leadStatus === 'no_reply', 'Batch customer 2 created with no_reply leadStatus');
  const batchCust1Id = batchCustRes.json?.data?.[0]?.customerId;
  const batchCust2Id = batchCustRes.json?.data?.[1]?.customerId;

  // Test duplicate prevention in batch
  const duplicateBatchRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers/batch',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customers: [
      {
        firstName: `BatchCustA_${runId}`,
        lastName: `Test_${runId}`,
        contactNumber: '09112223344',
        address: '101 Batch Lane'
      }
    ]
  });
  assert(duplicateBatchRes.statusCode === 400, 'Batch rejects duplicate customer');

  // Test user's exact example: Firstname: Juan, Lastname: Dela Cruz is the same as Firstname: Juan Dela, Lastname: Cruz
  const exactExampleRes1 = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `Juan ${runId}`,
    lastName: 'Dela Cruz',
    contactNumber: '09120000001',
    address: '100 Manila St'
  });
  assert(exactExampleRes1.statusCode === 201, 'Customer Juan Dela Cruz created');
  const exactExampleCustId = exactExampleRes1.json?.data?.customerId;

  // Try adding via batch with split name: First: "Juan <runId> Dela", Last: "Cruz"
  const splitDuplicateBatchRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers/batch',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customers: [
      {
        firstName: `Juan ${runId} Dela`,
        lastName: 'Cruz',
        contactNumber: '09120000002',
        address: '101 Manila St'
      }
    ]
  });
  assert(splitDuplicateBatchRes.statusCode === 400, 'Batch rejects duplicate customer with full name split across first/last names (Juan Dela Cruz)');

  // Test duplicate within the same batch when split differently
  const intraBatchDuplicateRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers/batch',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customers: [
      { firstName: `Pedro ${runId}`, lastName: 'Dela Rosa' },
      { firstName: `Pedro ${runId} Dela`, lastName: 'Rosa' }
    ]
  });
  assert(intraBatchDuplicateRes.statusCode === 400, 'Batch rejects duplicate customer names split differently within the same batch');
  assert(customersJs.data.includes('getCustomerNormalizedFullName'), 'customers.js includes getCustomerNormalizedFullName helper');
  assert(customersJs.data.includes('validateAndHighlightDuplicates'), 'customers.js defines validateAndHighlightDuplicates');
  assert(customersJs.data.includes('checkRowDuplicate'), 'customers.js defines checkRowDuplicate');
  assert(customersJs.data.includes('is-duplicate-name'), 'customers.js marks duplicate names with is-duplicate-name');
  assert(customersJs.data.includes('!isCurrentRowDuplicate'), 'customers.js prevents adding row automatically when row is duplicate');
  assert(stylesCss.data.includes('.is-duplicate-name'), 'styles.css defines .is-duplicate-name');
  assert(stylesCss.data.includes('#dc2626'), 'styles.css styles duplicate names with red border #dc2626');
  assert(stylesCss.data.includes('#fef2f2'), 'styles.css styles duplicate names with soft red background #fef2f2');

  assert(!custHtml.data.includes('data-batch-clear-rows'), 'customers.html removed clear all button from batch modal');
  assert(custHtml.data.includes('name="leadStatus"'), 'customers.html add customer form includes leadStatus field');
  assert(!customersJs.data.includes('orders.html?create=true'), 'customers.js does not redirect to create order modal when converting lead status');

  // Test customer creation with explicit status, and auto-conversion upon order creation
  const testAutoConvertCustomerRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: `AutoConvert_${runId}`,
    lastName: `Cust_${runId}`,
    contactNumber: '09887776655',
    address: '88 AutoConvert St',
    leadStatus: 'no_reply'
  });
  assert(testAutoConvertCustomerRes.statusCode === 201, 'POST /api/customers with explicit status returns 201');
  assert(testAutoConvertCustomerRes.json?.data?.leadStatus === 'no_reply', 'Customer created with specified leadStatus (no_reply)');
  const autoConvertCustId = testAutoConvertCustomerRes.json?.data?.customerId;

  // Create an order for this customer
  const testAutoConvertOrderRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: autoConvertCustId,
    status: 'will_order',
    dateOrdered: 'N/A',
    items: []
  });
  assert(testAutoConvertOrderRes.statusCode === 201, 'POST /api/orders for customer returns 201 Created');
  const autoConvertOrderId = testAutoConvertOrderRes.json?.data?.orderId;

  // Verify that the customer status was automatically updated to 'converted'
  const verifyAutoConvertCustRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/customers/${autoConvertCustId}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(verifyAutoConvertCustRes.json?.data?.leadStatus === 'converted', 'Customer lead status automatically updated to converted upon order creation');

  // Clean up auto-convert test entities
  if (autoConvertOrderId) {
    await request({
      host: 'localhost',
      port: 5096,
      path: '/api/orders',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, { ids: [autoConvertOrderId] });
  }
  if (autoConvertCustId) {
    await request({
      host: 'localhost',
      port: 5096,
      path: '/api/customers',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, { ids: [autoConvertCustId] });
  }

  // Clean up batch customers
  const batchCleanupIds = [batchCust1Id, batchCust2Id, exactExampleCustId].filter(Boolean);
  if (batchCleanupIds.length > 0) {
    await request({
      host: 'localhost',
      port: 5096,
      path: '/api/customers',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
    }, {
      ids: batchCleanupIds
    });
  }

  // Clean up created test entities
  await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    ids: [order1Id, order2Id]
  });
  await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    ids: [plant1Id, plant2Id]
  });
  await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    ids: [cust1Id, cust2Id]
  });

  console.log(`\n=======================================================`);
  console.log(` Results: ${passed} PASSED, ${failed} FAILED`);
  console.log(`=======================================================`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test run failed:', err);
  process.exit(1);
});

