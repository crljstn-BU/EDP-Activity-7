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
  console.log('=== Running Personnel & Batch Delivery Verification Suite ===\n');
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

  // 1. Static HTML & CSS Checks
  const personnelHtml = await request({ host: 'localhost', port: 5096, path: '/personnel.html', method: 'GET' });
  assert(personnelHtml.statusCode === 200, 'GET /personnel.html returns 200 OK');
  assert(personnelHtml.data.includes('DELIVERY PERSONNEL'), 'personnel.html has DELIVERY PERSONNEL header');
  assert(personnelHtml.data.includes('data-open-personnel-modal'), 'personnel.html includes Add Personnel button');
  assert(personnelHtml.data.includes('data-personnel-table-body'), 'personnel.html includes personnel table body');
  assert(personnelHtml.data.includes('data-personnel-history-modal'), 'personnel.html includes delivery history modal');

  const ordersHtml = await request({ host: 'localhost', port: 5096, path: '/orders.html', method: 'GET' });
  assert(ordersHtml.data.includes('data-orders-deliver-batch'), 'orders.html includes floating Deliver in Batch button');
  assert(ordersHtml.data.includes('<span>Deliver in Batch</span>'), 'orders.html Deliver in Batch button has text');
  assert(ordersHtml.data.includes('data-batch-deliver-modal'), 'orders.html includes batch deliver modal');
  assert(ordersHtml.data.includes('data-batch-personnel-select'), 'orders.html batch deliver modal has personnel select');
  assert(ordersHtml.data.includes('data-batch-deliver-proceed'), 'orders.html batch deliver modal has proceed button');
  assert(ordersHtml.data.includes('data-single-order-personnel'), 'orders.html delivered modal has personnel select');

  const stylesCss = await request({ host: 'localhost', port: 5096, path: '/styles.css', method: 'GET' });
  assert(stylesCss.data.includes('.floating-deliver-batch-btn'), 'styles.css defines .floating-deliver-batch-btn');
  assert(stylesCss.data.includes('.batch-deliver-modal'), 'styles.css defines .batch-deliver-modal');
  assert(stylesCss.data.includes('.personnel-table'), 'styles.css defines .personnel-table');

  // Check nav bar in all pages
  const pages = ['inventory.html', 'orders.html', 'customers.html', 'reports.html', 'users.html', 'profile.html', 'personnel.html'];
  for (const page of pages) {
    const res = await request({ host: 'localhost', port: 5096, path: `/${page}`, method: 'GET' });
    assert(res.data.includes('href="personnel.html"') && res.data.includes('Personnel'), `${page} includes Personnel navigation link`);
  }

  // 2. Authentication Login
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
  assert(loginRes.statusCode === 200, 'Login as admin succeeds');
  const authCookie = loginRes.headers['set-cookie']?.[0]?.split(';')?.[0] || '';

  // 3. Personnel API: List
  const listPersonnelRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/personnel',
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(listPersonnelRes.statusCode === 200, 'GET /api/personnel returns 200');
  assert(Array.isArray(listPersonnelRes.json?.data), 'GET /api/personnel returns an array');
  assert(listPersonnelRes.json?.data?.length > 0, 'Seeded personnel exist in database');

  // 4. Personnel API: Create
  const testNum = Date.now();
  const createPersonnelRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/personnel',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: 'Speedy',
    lastName: `Rider${testNum}`,
    contactNo: '0917-888-9999',
    email: `speedy.${testNum}@test.local`,
    address: 'Legazpi City',
    status: 'active'
  });
  assert(createPersonnelRes.statusCode === 201, 'POST /api/personnel returns 201 Created');
  const createdPersonnelId = createPersonnelRes.json?.data?.personnelId;
  assert(Boolean(createdPersonnelId), 'Created personnel has valid personnelId');

  // 5. Personnel API: Update
  const updatePersonnelRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/personnel/${createdPersonnelId}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: 'SpeedyUpdated',
    lastName: `Rider${testNum}`,
    contactNo: '0917-000-1111',
    address: 'Daraga, Albay',
    status: 'active'
  });
  assert(updatePersonnelRes.statusCode === 200, 'PUT /api/personnel/:id returns 200');
  assert(updatePersonnelRes.json?.data?.firstName === 'SpeedyUpdated', 'Updated firstName reflected');

  // 6. Create Customer & Product for Testing Orders
  const custRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/customers',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    firstName: 'BatchCust',
    lastName: `Test${testNum}`,
    contactNumber: '0917-123-4567',
    address: 'Albay'
  });
  const testCustId = custRes.json?.data?.customerId;

  const prodRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/inventory',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    plantName: `Batch Plant ${testNum}`,
    category: 'Indoor Plants',
    price: 500,
    costPrice: 200, // profit per plant = 300
    stockQuantity: 50
  });
  const testPlantId = prodRes.json?.data?.plantId;

  // 7. Create 2 Non-Delivered Orders
  const order1Res = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: testCustId,
    status: 'will_order',
    dateOrdered: '2026-09-23',
    discount: 0,
    priceType: 'retail',
    items: [{ plantId: testPlantId, quantity: 2, unitPrice: 500, costPrice: 200 }]
    // Rev: 1000, Cost: 400, Profit: 600. 10% commission = 60
  });
  const order1Id = order1Res.json?.data?.orderId;
  assert(order1Res.statusCode === 201, 'Order 1 created');
  assert(Number(order1Res.json?.data?.profit) === 600, 'Order 1 profit is 600');

  const order2Res = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: testCustId,
    status: 'will_order',
    dateOrdered: '2026-09-23',
    discount: 100,
    priceType: 'retail',
    items: [{ plantId: testPlantId, quantity: 1, unitPrice: 500, costPrice: 200 }]
    // Rev: 400, Cost: 200, Profit: 200. 10% commission = 20
  });
  const order2Id = order2Res.json?.data?.orderId;
  assert(order2Res.statusCode === 201, 'Order 2 created');
  assert(Number(order2Res.json?.data?.profit) === 200, 'Order 2 profit is 200');

  // 8. Batch Delivery Endpoint Execution
  const batchDeliverRes = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders/batch-deliver',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    orderIds: [order1Id, order2Id],
    personnelId: createdPersonnelId
  });
  assert(batchDeliverRes.statusCode === 200, 'POST /api/orders/batch-deliver returns 200 OK');
  assert(batchDeliverRes.json?.deliveredCount === 2, 'Batch deliver delivered 2 orders');
  assert(Number(batchDeliverRes.json?.totalProfit) === 800, 'Total batch profit is 800 (600 + 200)');
  assert(Number(batchDeliverRes.json?.totalCommission) === 80, 'Total 10% commission is 80 (60 + 20)');

  // 9. Verify Orders reflect Delivered Status and Personnel Assignment
  const checkOrder1 = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${order1Id}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(checkOrder1.json?.data?.status === 'delivered', 'Order 1 is now marked as delivered');
  assert(Number(checkOrder1.json?.data?.personnelId) === createdPersonnelId, 'Order 1 assigned to personnel');
  assert(Number(checkOrder1.json?.data?.commissionAmount) === 60, 'Order 1 commission is 60 (10% of 600)');
  assert(checkOrder1.json?.data?.personnelName?.includes('SpeedyUpdated'), 'Order 1 includes personnelName');

  const checkOrder2 = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${order2Id}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(checkOrder2.json?.data?.status === 'delivered', 'Order 2 is now marked as delivered');
  assert(Number(checkOrder2.json?.data?.personnelId) === createdPersonnelId, 'Order 2 assigned to personnel');
  assert(Number(checkOrder2.json?.data?.commissionAmount) === 20, 'Order 2 commission is 20 (10% of 200)');

  // 10. Verify Personnel Delivery & Commission History
  const checkPersonnelRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/personnel/${createdPersonnelId}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(checkPersonnelRes.statusCode === 200, 'GET /api/personnel/:id returns 200');
  assert(checkPersonnelRes.json?.data?.deliveriesCount === 2, 'Personnel delivery count is 2');
  assert(Number(checkPersonnelRes.json?.data?.totalCommission) === 80, 'Personnel accumulated 10% commission is 80 (60 + 20)');
  assert(checkPersonnelRes.json?.data?.deliveries?.length === 2, 'Personnel deliveries list contains both orders');

  // 11. Test Single Order Delivery with Personnel & 10% Commission
  const order3Res = await request({
    host: 'localhost',
    port: 5096,
    path: '/api/orders',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    customerId: testCustId,
    status: 'will_order',
    dateOrdered: '2026-09-23',
    items: [{ plantId: testPlantId, quantity: 1, unitPrice: 500, costPrice: 200 }]
    // Profit: 300, Commission: 30
  });
  const order3Id = order3Res.json?.data?.orderId;
  const deliverSingleRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/orders/${order3Id}/status`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Cookie': authCookie }
  }, {
    status: 'delivered',
    personnelId: createdPersonnelId
  });
  assert(deliverSingleRes.statusCode === 200, 'PUT /api/orders/:id/status updates status to delivered with personnel');
  assert(Number(deliverSingleRes.json?.commission) === 30, 'Commission on single delivery is 30 (10% of 300)');

  // Verify Personnel now has 3 deliveries and 110 total commission
  const checkPersonnelAfterSingle = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/personnel/${createdPersonnelId}`,
    method: 'GET',
    headers: { 'Cookie': authCookie }
  });
  assert(checkPersonnelAfterSingle.json?.data?.deliveriesCount === 3, 'Personnel delivery count is now 3');
  assert(Number(checkPersonnelAfterSingle.json?.data?.totalCommission) === 110, 'Personnel accumulated commission is now 110 (80 + 30)');

  // 12. Deletion Guard for Personnel with Deliveries
  const deletePersonnelRes = await request({
    host: 'localhost',
    port: 5096,
    path: `/api/personnel/${createdPersonnelId}`,
    method: 'DELETE',
    headers: { 'Cookie': authCookie }
  });
  assert(deletePersonnelRes.statusCode === 400, 'Prevent deleting personnel with completed delivery records (returns 400 Bad Request)');

  console.log(`\n=======================================================`);
  console.log(` Results: ${passed} PASSED, ${failed} FAILED`);
  console.log(`=======================================================\n`);

  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('Test run error:', err);
  process.exit(1);
});
