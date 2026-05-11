const ordersPageState = {
  orders: [],
  customers: [],
  products: [],
  query: "",
  canManageOrders: true,
  posCart: [],
  posSelectedItemId: null,
  posSearchQuery: ""
}

document.addEventListener("DOMContentLoaded", () => {
  const currentUser = typeof getStoredUser === "function" ? getStoredUser() : null
  ordersPageState.canManageOrders = canManageOrders(currentUser)
  initializeOrdersPage(currentUser)
  void refreshOrdersPageUser(currentUser)
})

async function initializeOrdersPage(currentUser) {
  const tableBody = document.querySelector("[data-orders-table-body]")
  const feedbackElement = document.querySelector("[data-orders-feedback]")
  const searchInput = document.querySelector("[data-orders-search]")

  if (!(tableBody instanceof HTMLElement)) {
    return
  }

  ordersPageState.orders = []
  ordersPageState.query = searchInput instanceof HTMLInputElement ? searchInput.value.trim() : ""

  if (searchInput instanceof HTMLInputElement && searchInput.dataset.bound !== "true") {
    searchInput.dataset.bound = "true"
    searchInput.addEventListener("input", () => {
      ordersPageState.query = searchInput.value.trim()
      renderOrdersTable(tableBody, feedbackElement)
    })
  }

  await loadOrderSupportData(feedbackElement)
  initializeOrderModal(currentUser, tableBody, feedbackElement)
  bindOrdersTableActions(tableBody, feedbackElement)
  await loadOrdersData(tableBody, feedbackElement)
}

function initializeOrderModal(currentUser, tableBody, feedbackElement) {
  const modal = document.querySelector("[data-order-modal]")
  const form = document.querySelector("[data-order-form]")
  const openButton = document.querySelector("[data-open-order-modal]")
  const closeButtons = document.querySelectorAll("[data-close-order-modal]")
  const statusElement = document.getElementById("order-form-status")
  const pageStatusElement = document.querySelector("[data-orders-feedback]")
  
  const submitButton = form?.querySelector("[data-order-submit-button]")
  const submitLabel = form?.querySelector("[data-order-submit-label]")
  const titleElement = document.querySelector("[data-order-modal-title]")
  
  const customerSelect = form?.elements.customerId
  const statusInput = form?.elements.status
  const dateInput = form?.elements.dateOrdered
  const searchInput = document.querySelector("[data-pos-search]")
  
  const productGrid = document.querySelector("[data-pos-products]")
  const cartList = document.querySelector("[data-order-items]")
  const totalElement = document.querySelector("[data-order-total]")
  
  const qtyMinus = document.querySelector("[data-pos-qty-minus]")
  const qtyPlus = document.querySelector("[data-pos-qty-plus]")
  const qtyInput = document.querySelector("[data-pos-qty-input]")

  const modalState = {
    mode: "create",
    orderId: null
  }

  ordersPageState.canManageOrders = canManageOrders(currentUser)
  modal?.setAttribute("hidden", "")

  if (!(form instanceof HTMLFormElement)) return

  const renderPosProducts = () => {
    if (!productGrid) return
    const query = ordersPageState.posSearchQuery.trim().toLowerCase()
    const filtered = ordersPageState.products.filter(p => 
      p.plantName.toLowerCase().includes(query)
    )
    
    productGrid.innerHTML = filtered.map(p => {
      return `
        <div class="pos-product-card" data-plant-id="${p.plantId}" ${modalState.mode === 'view' ? 'style="opacity: 0.5; pointer-events: none;"' : ''}>
          <h4>${escapeOrderHtml(p.plantName)}</h4>
          <div class="price">${formatOrderCurrency(p.price)}</div>
        </div>
      `
    }).join("")
  }

  const renderPosCart = () => {
    if (!cartList) return
    cartList.innerHTML = ordersPageState.posCart.map((item, index) => {
      const isSelected = item.plantId === ordersPageState.posSelectedItemId
      return `
        <div class="pos-cart-item ${isSelected ? 'is-selected' : ''}" data-cart-index="${index}" data-plant-id="${item.plantId}">
          <span class="pos-cart-item-name">${escapeOrderHtml(item.plantName)}</span>
          <span>${item.quantity}</span>
          <span>${formatOrderCurrency(item.price)}</span>
          <span>${formatOrderCurrency(item.price * item.quantity)}</span>
        </div>
      `
    }).join("")

    // Update grand total
    const total = ordersPageState.posCart.reduce((sum, item) => sum + (item.price * item.quantity), 0)
    if (totalElement) {
      totalElement.textContent = formatOrderCurrency(total)
    }

    // Update quantity control
    const selectedItem = ordersPageState.posCart.find(i => i.plantId === ordersPageState.posSelectedItemId)
    if (qtyInput) {
      qtyInput.value = selectedItem ? selectedItem.quantity : 1
      qtyInput.disabled = !selectedItem || modalState.mode === 'view'
    }
    if (qtyMinus) qtyMinus.disabled = !selectedItem || modalState.mode === 'view'
    if (qtyPlus) qtyPlus.disabled = !selectedItem || modalState.mode === 'view'
  }

  const selectCartItem = (plantId) => {
    // The quantity controls operate on a single "active" cart item at a time.
    ordersPageState.posSelectedItemId = plantId
    renderPosCart()
  }

  // Bind product grid clicks
  if (productGrid && productGrid.dataset.bound !== "true") {
    productGrid.dataset.bound = "true"
    productGrid.addEventListener("click", (e) => {
      if (modalState.mode === 'view') return
      
      const card = e.target.closest(".pos-product-card")
      if (!card) return
      
      const plantId = Number(card.dataset.plantId)
      const product = ordersPageState.products.find(p => p.plantId === plantId)
      if (!product) return

      renderStatus(statusElement, "", "")

      const existingItem = ordersPageState.posCart.find(i => i.plantId === plantId)
      if (existingItem) {
        existingItem.quantity += 1
      } else {
        // Snapshot the product details into the cart so later UI updates do not depend on re-querying the catalog.
        ordersPageState.posCart.push({
          plantId: product.plantId,
          plantName: product.plantName,
          price: product.price,
          quantity: 1
        })
      }
      
      selectCartItem(plantId)
    })
  }

  // Bind cart list clicks
  if (cartList && cartList.dataset.bound !== "true") {
    cartList.dataset.bound = "true"
    cartList.addEventListener("click", (e) => {
      const row = e.target.closest(".pos-cart-item")
      if (!row) return
      const plantId = Number(row.dataset.plantId)
      selectCartItem(plantId)
    })
  }

  // Bind Search
  if (searchInput && searchInput.dataset.bound !== "true") {
    searchInput.dataset.bound = "true"
    searchInput.addEventListener("input", () => {
      ordersPageState.posSearchQuery = searchInput.value
      renderPosProducts()
    })
  }

  // Bind Quantity Controls
  if (qtyMinus && qtyMinus.dataset.bound !== "true") {
    qtyMinus.dataset.bound = "true"
    qtyMinus.addEventListener("click", () => {
      if (modalState.mode === 'view') return
      const selectedId = ordersPageState.posSelectedItemId
      if (!selectedId) return
      
      const idx = ordersPageState.posCart.findIndex(i => i.plantId === selectedId)
      if (idx !== -1) {
        if (ordersPageState.posCart[idx].quantity > 1) {
          ordersPageState.posCart[idx].quantity -= 1
        } else {
          ordersPageState.posCart.splice(idx, 1)
          ordersPageState.posSelectedItemId = null
        }
        renderStatus(statusElement, "", "")
        renderPosCart()
      }
    })
  }

  if (qtyPlus && qtyPlus.dataset.bound !== "true") {
    qtyPlus.dataset.bound = "true"
    qtyPlus.addEventListener("click", () => {
      if (modalState.mode === 'view') return
      const selectedId = ordersPageState.posSelectedItemId
      if (!selectedId) return
      
      const idx = ordersPageState.posCart.findIndex(i => i.plantId === selectedId)
      if (idx !== -1) {
        ordersPageState.posCart[idx].quantity += 1
        renderStatus(statusElement, "", "")
        renderPosCart()
      }
    })
  }

  if (qtyInput && qtyInput.dataset.bound !== "true") {
    qtyInput.dataset.bound = "true"
    qtyInput.addEventListener("change", () => {
      if (modalState.mode === 'view') return
      const selectedId = ordersPageState.posSelectedItemId
      if (!selectedId) return
      
      let newQty = parseInt(qtyInput.value, 10)
      if (isNaN(newQty) || newQty < 1) newQty = 1
      
      const idx = ordersPageState.posCart.findIndex(i => i.plantId === selectedId)
      if (idx !== -1) {
        ordersPageState.posCart[idx].quantity = newQty
        renderStatus(statusElement, "", "")
        renderPosCart()
      }
    })
  }

  const configureCreateMode = () => {
    modalState.mode = "create"
    modalState.orderId = null
    form.reset()
    // Reset the POS state so each new order starts with a clean cart and search context.
    ordersPageState.posCart = []
    ordersPageState.posSelectedItemId = null
    ordersPageState.posSearchQuery = ""
    if (searchInput) searchInput.value = ""
    
    populateOrderCustomerOptions(customerSelect)
    renderStatus(statusElement, "", "")

    if (dateInput instanceof HTMLInputElement) {
      dateInput.value = getTodayDateValue()
    }

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Add Order"
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Add Order"
    }

    setOrderFormReadOnly(form, false)
    renderPosProducts()
    renderPosCart()
  }

  const configureEditMode = (order) => {
    modalState.mode = "edit"
    modalState.orderId = order.orderId
    form.reset()
    ordersPageState.posSearchQuery = ""
    if (searchInput) searchInput.value = ""
    
    populateOrderCustomerOptions(customerSelect)
    renderStatus(statusElement, "", "")

    if (customerSelect instanceof HTMLSelectElement) {
      customerSelect.value = String(order.customerId)
    }

    if (statusInput instanceof HTMLInputElement || statusInput instanceof HTMLSelectElement) {
      statusInput.value = order.status
    }

    if (dateInput instanceof HTMLInputElement) {
      dateInput.value = formatOrderInputDate(order.dateOrdered)
    }

    // Load cart
    ordersPageState.posCart = order.items.map(i => ({
      plantId: i.plantId,
      plantName: i.plantName,
      price: i.unitPrice,
      quantity: i.quantity
    }))
    ordersPageState.posSelectedItemId = null

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Edit Order"
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Save Changes"
    }

    setOrderFormReadOnly(form, false)
    renderPosProducts()
    renderPosCart()
  }

  const configureViewMode = (order) => {
    modalState.mode = "view"
    modalState.orderId = order.orderId
    form.reset()
    ordersPageState.posSearchQuery = ""
    if (searchInput) searchInput.value = ""
    
    populateOrderCustomerOptions(customerSelect)
    renderStatus(statusElement, "", "")

    if (customerSelect instanceof HTMLSelectElement) {
      customerSelect.value = String(order.customerId)
    }

    if (statusInput instanceof HTMLInputElement) {
      statusInput.value = order.status
    }

    if (dateInput instanceof HTMLInputElement) {
      dateInput.value = formatOrderInputDate(order.dateOrdered)
    }

    // Load cart
    ordersPageState.posCart = order.items.map(i => ({
      plantId: i.plantId,
      plantName: i.plantName,
      price: i.unitPrice,
      quantity: i.quantity
    }))
    ordersPageState.posSelectedItemId = null

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = `Order ${formatOrderId(order.orderId)}`
    }

    setOrderFormReadOnly(form, true)
    renderPosProducts()
    renderPosCart()
  }

  const openModal = () => {
    renderStatus(pageStatusElement, "", "")
    modal?.removeAttribute("hidden")
    document.body.classList.add("modal-open")
    if (searchInput) searchInput.focus()
  }

  const closeModal = () => {
    configureCreateMode()
    modal?.setAttribute("hidden", "")
    document.body.classList.remove("modal-open")
  }

  configureCreateMode()

  if (openButton instanceof HTMLButtonElement && openButton.dataset.bound !== "true") {
    openButton.dataset.bound = "true"
    openButton.addEventListener("click", () => {
      if (ordersPageState.customers.length === 0 || ordersPageState.products.length === 0) {
        renderStatus(pageStatusElement, "Add at least one customer and one product before creating orders.", "is-error")
        return
      }

      configureCreateMode()
      openModal()
    })
  }

  closeButtons.forEach((button) => {
    if (button instanceof HTMLButtonElement && button.dataset.bound !== "true") {
      button.dataset.bound = "true"
      button.addEventListener("click", closeModal)
    }
  })

  if (modal instanceof HTMLElement && modal.dataset.bound !== "true") {
    modal.dataset.bound = "true"
    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        closeModal()
      }
    })
  }

  if (document.body.dataset.ordersModalEscapeBound !== "true") {
    document.body.dataset.ordersModalEscapeBound = "true"
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && modal && !modal.hasAttribute("hidden")) {
        closeModal()
      }
    })
  }

  if (form.dataset.submitBound === "true") {
    return
  }

  form.dataset.submitBound = "true"
  form.addEventListener("submit", async (event) => {
    event.preventDefault()

    if (modalState.mode === "view") {
      return
    }

    renderStatus(statusElement, "", "")

    const payload = getOrderPayload(form)
    const validationError = validateOrderPayload(payload)

    if (validationError) {
      renderStatus(statusElement, validationError.message, "is-error")
      // focus logic handled implicitly or omitted for brevity
      if (validationError.fieldName === 'customerId') customerSelect?.focus()
      if (validationError.fieldName === 'dateOrdered') dateInput?.focus()
      return
    }

    const originalButtonLabel = submitLabel instanceof HTMLElement ? submitLabel.textContent : ""

    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = true
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = modalState.mode === "edit" ? "Saving..." : "Adding..."
    }

    try {
      const endpoint = modalState.mode === "edit"
        ? `${ROOTSTOCK_API_BASE}/api/orders/${modalState.orderId}`
        : `${ROOTSTOCK_API_BASE}/api/orders`
      const method = modalState.mode === "edit" ? "PUT" : "POST"
      const response = await fetch(endpoint, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      })

      const result = typeof readJsonResponse === "function"
        ? await readJsonResponse(response, "The server returned an unreadable response.")
        : await response.json()

      if (response.status === 401) {
        handleSignedOutState()
        return
      }

      if (!response.ok) {
        renderStatus(
          statusElement,
          result.message || `Unable to ${modalState.mode === "edit" ? "update" : "create"} order.`,
          "is-error"
        )
        return
      }

      await loadOrdersData(tableBody, feedbackElement)
      renderStatus(
        statusElement,
        result.message || (modalState.mode === "edit" ? "Order updated successfully." : "Order created successfully."),
        "is-success"
      )

      window.setTimeout(closeModal, 500)
    } catch {
      renderStatus(
        statusElement,
        "Unable to reach the C# API. Start RootStock.Api and try again.",
        "is-error"
      )
    } finally {
      if (submitButton instanceof HTMLButtonElement) {
        submitButton.disabled = false
      }

      if (submitLabel instanceof HTMLElement) {
        submitLabel.textContent = originalButtonLabel || "Add Order"
      }
    }
  })

  form.openOrderEditModal = (order) => {
    configureEditMode(order)
    openModal()
  }

  form.openOrderViewModal = (order) => {
    configureViewMode(order)
    openModal()
  }
}


function bindOrdersTableActions(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement) || tableBody.dataset.boundOrderActions === "true") {
    return
  }

  tableBody.dataset.boundOrderActions = "true"

  tableBody.addEventListener("change", async (event) => {
    const statusSelect = event.target.closest("[data-order-status-select]")
    if (statusSelect instanceof HTMLSelectElement) {
      const orderId = Number(statusSelect.dataset.orderStatusSelect || 0)
      const newStatus = statusSelect.value

      if (!Number.isInteger(orderId) || orderId <= 0) {
        return
      }

      try {
        const orderDetail = await loadOrderDetail(orderId)
        if (!orderDetail) {
          renderStatus(feedbackElement, "Unable to load that order.", "is-error")
          return
        }

        const payload = {
          customerId: orderDetail.customerId,
          status: newStatus,
          dateOrdered: formatOrderInputDate(orderDetail.dateOrdered),
          items: orderDetail.items.map(i => ({ plantId: i.plantId, quantity: i.quantity }))
        }

        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}`, {
          method: "PUT",
          credentials: "include",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        })

        if (!response.ok) {
          renderStatus(feedbackElement, "Failed to update order status.", "is-error")
          statusSelect.value = orderDetail.status
          return
        }

        statusSelect.className = `order-status-badge is-${newStatus.replaceAll("_", "-")}`
        
        const localOrder = ordersPageState.orders.find(o => o.orderId === orderId)
        if (localOrder) {
          localOrder.status = newStatus
        }

      } catch {
        renderStatus(feedbackElement, "Unable to update status right now.", "is-error")
        const localOrder = ordersPageState.orders.find(o => o.orderId === orderId)
        if (localOrder) {
          statusSelect.value = localOrder.status
        }
      }
    }
  })

  tableBody.addEventListener("click", async (event) => {
    if (!(event.target instanceof Element)) {
      return
    }

    const actionButton = event.target.closest("[data-order-action]")

    if (!(actionButton instanceof HTMLButtonElement)) {
      return
    }

    const action = actionButton.dataset.orderAction || ""

    if (action === "view") {
      const orderId = Number(actionButton.dataset.orderId || 0)

      if (!Number.isInteger(orderId) || orderId <= 0) {
        renderStatus(feedbackElement, "Unable to load that order.", "is-error")
        return
      }

      setOrderActionBusy(actionButton, true)
      renderStatus(feedbackElement, `Preparing export for order ${formatOrderId(orderId)}...`, "")

      try {
        const orderDetail = await loadOrderDetail(orderId)

        if (!orderDetail) {
          renderStatus(feedbackElement, "Unable to load that order.", "is-error")
          return
        }

        const exportResult = await exportSingleOrderReport(orderDetail)

        renderStatus(
          feedbackElement,
          exportResult.message,
          exportResult.historySaved ? "is-success" : "is-error"
        )
      } catch {
        renderStatus(feedbackElement, "Unable to export that order right now.", "is-error")
      } finally {
        setOrderActionBusy(actionButton, false)
      }
    }
  })
}

async function refreshOrdersPageUser(storedUser) {
  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/profile/me`, {
      method: "GET",
      credentials: "include"
    })

    const result = typeof readJsonResponse === "function"
      ? await readJsonResponse(response, "Unable to load your profile.")
      : await response.json()

    if (response.status === 401) {
      handleSignedOutState()
      return
    }

    if (!response.ok || !result?.data) {
      return
    }

    const currentUser = typeof mergeUserData === "function"
      ? mergeUserData(storedUser, result.data)
      : { ...(storedUser || {}), ...result.data }

    ordersPageState.canManageOrders = canManageOrders(currentUser)

    if (typeof applyRoleVisibility === "function") {
      applyRoleVisibility(currentUser)
    }

    if (typeof applyHomeLink === "function") {
      applyHomeLink(currentUser)
    }

    if (typeof populateUserChrome === "function") {
      populateUserChrome(currentUser)
    }

    const tableBody = document.querySelector("[data-orders-table-body]")
    const feedbackElement = document.querySelector("[data-orders-feedback]")
    initializeOrderModal(currentUser, tableBody, feedbackElement)
  } catch {
    // Keep the page usable with local auth state if the profile refresh is unavailable.
  }
}

async function loadOrderSupportData(feedbackElement) {
  try {
    const [customersResponse, inventoryResponse] = await Promise.all([
      fetch(`${ROOTSTOCK_API_BASE}/api/customers`, {
        method: "GET",
        credentials: "include"
      }),
      fetch(`${ROOTSTOCK_API_BASE}/api/inventory`, {
        method: "GET",
        credentials: "include"
      })
    ])

    if (customersResponse.status === 401 || inventoryResponse.status === 401) {
      handleSignedOutState()
      return
    }

    const customersResult = typeof readJsonResponse === "function"
      ? await readJsonResponse(customersResponse, "Unable to load customers.")
      : await customersResponse.json()
    const inventoryResult = typeof readJsonResponse === "function"
      ? await readJsonResponse(inventoryResponse, "Unable to load inventory.")
      : await inventoryResponse.json()

    ordersPageState.customers = Array.isArray(customersResult?.data)
      ? customersResult.data.map((customer) => normalizeOrderCustomer(customer))
      : []
    ordersPageState.products = Array.isArray(inventoryResult?.data)
      ? inventoryResult.data.map((product) => normalizeOrderProduct(product))
      : []

    if (ordersPageState.customers.length === 0 || ordersPageState.products.length === 0) {
      renderStatus(feedbackElement, "Orders need at least one saved customer and one saved product.", "is-error")
    }
  } catch {
    renderStatus(feedbackElement, "Unable to load the customer and product lists needed for orders.", "is-error")
  }
}

async function loadOrdersData(tableBody, feedbackElement) {
  renderOrdersLoadingState(tableBody)

  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders`, {
      method: "GET",
      credentials: "include"
    })

    const result = typeof readJsonResponse === "function"
      ? await readJsonResponse(response, "Unable to load orders.")
      : await response.json()

    if (response.status === 401) {
      handleSignedOutState()
      return
    }

    if (!response.ok || !Array.isArray(result.data)) {
      renderStatus(
        feedbackElement,
        result.message || "Failed to load orders.",
        "is-error"
      )
      tableBody.innerHTML = '<tr><td colspan="8">Unable to load orders.</td></tr>'
      return
    }

    ordersPageState.orders = result.data.map((order) => normalizeOrder(order)).sort((a, b) => b.orderId - a.orderId)
    renderStatus(feedbackElement, "", "")
    renderOrdersTable(tableBody, feedbackElement)
  } catch {
    renderStatus(
      feedbackElement,
      "Unable to reach the C# API. Start RootStock.Api and try again.",
      "is-error"
    )
    tableBody.innerHTML = '<tr><td colspan="8">Unable to reach the API.</td></tr>'
  }
}

async function loadOrderDetail(orderId) {
  const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}`, {
    method: "GET",
    credentials: "include"
  })

  const result = typeof readJsonResponse === "function"
    ? await readJsonResponse(response, "Unable to load the requested order.")
    : await response.json()

  if (response.status === 401) {
    handleSignedOutState()
    return null
  }

  if (!response.ok || !result?.data) {
    return null
  }

  return normalizeOrderDetail(result.data)
}

async function exportSingleOrderReport(order) {
  const reportsApi = window.RootStockReports

  if (!reportsApi || typeof reportsApi.exportCustomReport !== "function") {
    return {
      historySaved: false,
      message: "Report export tools are unavailable on this page."
    }
  }

  const rows = Array.isArray(order.items)
    ? order.items.map((item) => ({
      plantName: item.plantName || "",
      quantity: Number(item.quantity || 0),
      unitPrice: Number(item.unitPrice || 0),
      lineTotal: Number(item.lineTotal || 0)
    }))
    : []

  const config = {
    title: `Order ${formatOrderId(order.orderId)} Transaction Report`,
    historyType: "Order Detail Report",
    sheetName: "Order Detail",
    filePrefix: `Order${formatOrderId(order.orderId)}`,
    requiresDateRange: false,
    summaryNumFmt: "#,##0.00",
    columns: [
      { header: "Plant", key: "plantName", width: 34 },
      { header: "Quantity", key: "quantity", width: 14 },
      { header: "Unit Price", key: "unitPrice", width: 16, numFmt: "#,##0.00" },
      { header: "Line Total", key: "lineTotal", width: 16, numFmt: "#,##0.00" }
    ],
    summary: () => ({
      label: "Order Total",
      value: Number(order.amount || 0)
    })
  }

  const reportScope = [
    `Order ID: ${formatOrderId(order.orderId)}`,
    `Customer: ${order.customerName || "N/A"}`,
    `Contact No.: ${order.contactNumber || "N/A"}`,
    `Status: ${formatOrderStatusLabel(order.status)}`,
    `Date Ordered: ${formatOrderExportDate(order.dateOrdered)}`
  ].join(" | ")

  return reportsApi.exportCustomReport(config, rows, {
    reportScope
  }, {
    fileName: `Order${formatOrderId(order.orderId)}_${reportsApi.formatFileDate(new Date())}.xlsx`,
    includeAnalyticsSheet: false
  })
}

function renderOrdersLoadingState(tableBody) {
  if (!(tableBody instanceof HTMLElement)) {
    return
  }

  tableBody.innerHTML = '<tr><td colspan="8">Loading orders...</td></tr>'
}

function renderOrdersTable(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return
  }

  const filteredOrders = getFilteredOrders()

  if (ordersPageState.orders.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="8">No orders found.</td></tr>'
    return
  }

  if (filteredOrders.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="8">No orders match your search.</td></tr>'
    return
  }

  renderStatus(feedbackElement, "", "")
  tableBody.innerHTML = filteredOrders
    .map((order) => buildOrderRowMarkup(order))
    .join("")
}

function getFilteredOrders() {
  const normalizedQuery = ordersPageState.query.trim().toLowerCase()

  if (!normalizedQuery) {
    return ordersPageState.orders
  }

  return ordersPageState.orders.filter((order) => {
    const orderId = formatOrderId(order.orderId).toLowerCase()
    const status = formatOrderStatusLabel(order.status).toLowerCase()
    const amount = formatOrderCurrency(order.amount).toLowerCase()
    const orderedDate = formatOrderDate(order.dateOrdered).toLowerCase()
    const customerName = order.customerName.toLowerCase()

    return orderId.includes(normalizedQuery)
      || status.includes(normalizedQuery)
      || amount.includes(normalizedQuery)
      || orderedDate.includes(normalizedQuery)
      || customerName.includes(normalizedQuery)
      || order.contactNumber.toLowerCase().includes(normalizedQuery)
  })
}

function buildOrderRowMarkup(order) {
  const statusClass = order.status.replaceAll("_", "-")
  const orderId = escapeOrderHtml(formatOrderId(order.orderId))
  const customerName = escapeOrderHtml(order.customerName)
  const amount = escapeOrderHtml(formatOrderCurrency(order.amount))
  const contactNumber = escapeOrderHtml(order.contactNumber)
  const orderedDate = escapeOrderHtml(formatOrderDate(order.dateOrdered))
  const actionMarkup = `<button class="user-action-button" type="button" data-order-action="view" data-order-id="${order.orderId}">View</button>`

  const isPending = order.status === "pending" ? "selected" : ""
  const isToBeDelivered = order.status === "to_be_delivered" ? "selected" : ""
  const isDelivered = order.status === "delivered" ? "selected" : ""

  const statusDropdown = `
    <select class="order-status-badge is-${statusClass}" data-order-status-select="${order.orderId}" aria-label="Change status for order ${orderId}" style="border: none; outline: none; cursor: pointer; text-align: center; text-align-last: center; -webkit-appearance: none; -moz-appearance: none; appearance: none;">
      <option value="pending" ${isPending}>PENDING</option>
      <option value="to_be_delivered" ${isToBeDelivered}>TO BE DELIVERED</option>
      <option value="delivered" ${isDelivered}>DELIVERED</option>
    </select>
  `

  return `
    <tr>
      <td><input type="checkbox" aria-label="Select order ${orderId}"></td>
      <td>${orderId}</td>
      <td>${statusDropdown}</td>
      <td>${amount}</td>
      <td>${customerName}</td>
      <td>${contactNumber}</td>
      <td>${orderedDate}</td>
      <td>${actionMarkup}</td>
    </tr>
  `
}

function populateOrderCustomerOptions(customerSelect) {
  if (!(customerSelect instanceof HTMLSelectElement)) {
    return
  }

  customerSelect.innerHTML = [
    '<option value="">Select a customer</option>',
    ...ordersPageState.customers.map((customer) => {
      return `<option value="${customer.customerId}">${escapeOrderHtml(formatCustomerId(customer.customerId))} - ${escapeOrderHtml(customer.fullName)}</option>`
    })
  ].join("")
}

function renderOrderItems(container, items, readOnly) {
  if (!(container instanceof HTMLElement)) {
    return
  }

  const normalizedItems = Array.isArray(items) && items.length > 0
    ? items.map((item) => normalizeOrderLineItem(item))
    : [{ plantId: "", quantity: 1, plantName: "", unitPrice: 0, lineTotal: 0 }]

  container.innerHTML = normalizedItems
    .map((item, index) => buildOrderItemRowMarkup(item, index, readOnly))
    .join("")
}

function appendOrderItem(container) {
  if (!(container instanceof HTMLElement)) {
    return
  }

  const nextIndex = container.querySelectorAll("[data-order-item-row]").length
  container.insertAdjacentHTML("beforeend", buildOrderItemRowMarkup({
    plantId: "",
    quantity: 1,
    plantName: "",
    unitPrice: 0,
    lineTotal: 0
  }, nextIndex, false))
}

function buildOrderItemRowMarkup(item, index, readOnly) {
  const options = [
    '<option value="">Select a product</option>',
    ...ordersPageState.products.map((product) => {
      const isSelected = Number(product.plantId) === Number(item.plantId)
      const label = `${product.plantName} (${formatOrderCurrency(product.price)})`
      return `<option value="${product.plantId}"${isSelected ? " selected" : ""}>${escapeOrderHtml(label)}</option>`
    })
  ].join("")
  const lineTotal = getOrderLineTotal(item.plantId, item.quantity)

  return `
    <div class="order-item-row" data-order-item-row>
      <div class="field-group">
        <label for="order-item-plant-${index}">Product</label>
        <select id="order-item-plant-${index}" data-order-item-plant ${readOnly ? "disabled" : ""}>
          ${options}
        </select>
      </div>
      <div class="field-group">
        <label for="order-item-quantity-${index}">Quantity</label>
        <input id="order-item-quantity-${index}" data-order-item-quantity type="number" min="1" step="1" value="${escapeOrderHtml(String(item.quantity || 1))}" ${readOnly ? "disabled" : ""}>
      </div>
      <div class="order-item-line-total" data-order-item-line-total>${escapeOrderHtml(formatOrderCurrency(lineTotal))}</div>
      <button class="order-item-remove" type="button" data-remove-order-item ${readOnly ? "hidden disabled" : ""}>Remove</button>
    </div>
  `
}

function updateOrderTotals(container, totalElement) {
  if (!(container instanceof HTMLElement)) {
    return
  }

  let total = 0

  container.querySelectorAll("[data-order-item-row]").forEach((row) => {
    const plantSelect = row.querySelector("[data-order-item-plant]")
    const quantityInput = row.querySelector("[data-order-item-quantity]")
    const lineTotalElement = row.querySelector("[data-order-item-line-total]")
    const quantity = quantityInput instanceof HTMLInputElement ? Number(quantityInput.value) : 0
    const plantId = plantSelect instanceof HTMLSelectElement ? Number(plantSelect.value) : 0
    const lineTotal = getOrderLineTotal(plantId, quantity)

    total += lineTotal

    if (lineTotalElement instanceof HTMLElement) {
      lineTotalElement.textContent = formatOrderCurrency(lineTotal)
    }
  })

  if (totalElement instanceof HTMLElement) {
    totalElement.textContent = formatOrderCurrency(total)
  }
}

function setOrderFormReadOnly(form, readOnly) {
  const addItemButton = form.querySelector("[data-add-order-item]")
  const submitButton = form.querySelector("[data-order-submit-button]")

  form.querySelectorAll("input, select, button").forEach((control) => {
    if (!(control instanceof HTMLElement)) {
      return
    }

    if (control.matches("[data-close-order-modal]")) {
      control.removeAttribute("hidden")
      if ("disabled" in control) {
        control.disabled = false
      }
      return
    }

    if (control === submitButton) {
      control.hidden = readOnly

      if (control instanceof HTMLButtonElement) {
        control.disabled = readOnly
      }
      return
    }

    if (control === addItemButton) {
      control.hidden = readOnly

      if (control instanceof HTMLButtonElement) {
        control.disabled = readOnly
      }
      return
    }

    if ("disabled" in control) {
      control.disabled = readOnly
    }
  })
}

function getOrderPayload(form) {
  return {
    customerId: Number(form.elements.customerId.value),
    status: String(form.elements.status.value || "").trim(),
    dateOrdered: String(form.elements.dateOrdered.value || "").trim(),
    items: ordersPageState.posCart.map(item => ({
      plantId: item.plantId,
      quantity: item.quantity
    }))
  }
}

function validateOrderPayload(payload) {
  if (!Number.isInteger(payload.customerId) || payload.customerId <= 0) {
    return {
      fieldName: "customerId",
      message: "Select a customer."
    }
  }

  if (!["pending", "to_be_delivered", "delivered"].includes(payload.status)) {
    return {
      fieldName: "status",
      message: "Select a valid status."
    }
  }

  if (!payload.dateOrdered) {
    return {
      fieldName: "dateOrdered",
      message: "Choose a date ordered."
    }
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return {
      fieldName: "items",
      message: "Add at least one product to the order."
    }
  }

  const selectedPlantIds = new Set()

  for (let index = 0; index < payload.items.length; index += 1) {
    const item = payload.items[index]

    if (!Number.isInteger(item.plantId) || item.plantId <= 0) {
      return {
        fieldName: "items",
        message: "Select a product for each order line."
      }
    }

    if (selectedPlantIds.has(item.plantId)) {
      return {
        fieldName: "items",
        message: "Each product can only appear once per order."
      }
    }

    selectedPlantIds.add(item.plantId)

    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      return {
        fieldName: "items",
        message: "Enter a whole-number quantity for each order line."
      }
    }
  }

  return null
}

function focusOrderField(form, itemsContainer, validationError) {
  if (!validationError) {
    return
  }

  if (validationError.fieldName === "items" && typeof validationError.rowIndex === "number") {
    const rows = itemsContainer.querySelectorAll("[data-order-item-row]")
    const row = rows[validationError.rowIndex]

    if (!(row instanceof HTMLElement)) {
      return
    }

    if (validationError.itemField === "quantity") {
      row.querySelector("[data-order-item-quantity]")?.focus()
      return
    }

    row.querySelector("[data-order-item-plant]")?.focus()
    return
  }

  focusField(form, validationError.fieldName)
}

function normalizeOrder(order) {
  return {
    orderId: Number(order.orderId ?? order.OrderId ?? 0),
    status: String(order.status ?? order.Status ?? "pending").trim().toLowerCase(),
    amount: Number(order.amount ?? order.Amount ?? 0),
    customerId: Number(order.customerId ?? order.CustomerId ?? 0),
    customerName: String(order.customerName ?? order.CustomerName ?? "").trim(),
    contactNumber: String(order.contactNumber ?? order.ContactNumber ?? "").trim(),
    dateOrdered: new Date(order.dateOrdered ?? order.DateOrdered ?? new Date().toISOString()),
    items: []
  }
}

function normalizeOrderDetail(order) {
  const normalized = normalizeOrder(order)

  return {
    ...normalized,
    items: Array.isArray(order.items ?? order.Items)
      ? (order.items ?? order.Items).map((item) => normalizeOrderLineItem(item))
      : []
  }
}

function normalizeOrderLineItem(item) {
  return {
    plantId: Number(item.plantId ?? item.PlantId ?? 0),
    plantName: String(item.plantName ?? item.PlantName ?? "").trim(),
    unitPrice: Number(item.unitPrice ?? item.UnitPrice ?? 0),
    quantity: Number(item.quantity ?? item.Quantity ?? 0),
    lineTotal: Number(item.lineTotal ?? item.LineTotal ?? 0)
  }
}

function normalizeOrderCustomer(customer) {
  const firstName = String(customer.firstName ?? customer.FirstName ?? "").trim()
  const lastName = String(customer.lastName ?? customer.LastName ?? "").trim()

  return {
    customerId: Number(customer.customerId ?? customer.CustomerId ?? 0),
    fullName: String(customer.fullName ?? customer.FullName ?? `${firstName} ${lastName}`).trim(),
    contactNumber: String(customer.contactNumber ?? customer.ContactNumber ?? "").trim()
  }
}

function normalizeOrderProduct(product) {
  return {
    plantId: Number(product.plantId ?? product.PlantId ?? 0),
    plantName: String(product.plantName ?? product.PlantName ?? "").trim(),
    price: Number(product.price ?? product.Price ?? 0),
    stockQuantity: Number(product.stockQuantity ?? product.StockQuantity ?? 0)
  }
}

function formatOrderId(value) {
  const numericValue = Number(value)

  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return "1000"
  }

  return String(1000 + Math.trunc(numericValue))
}

function formatCustomerId(value) {
  const numericValue = Number(value)

  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return "0000"
  }

  return String(Math.trunc(numericValue)).padStart(4, "0")
}

function formatOrderStatusLabel(status) {
  switch (String(status || "").trim().toLowerCase()) {
    case "to_be_delivered":
      return "TO BE DELIVERED"
    case "delivered":
      return "DELIVERED"
    default:
      return "PENDING"
  }
}

function formatOrderCurrency(value) {
  const numericValue = Number(value)

  if (!Number.isFinite(numericValue)) {
    return "PHP 0.00"
  }

  return `PHP ${numericValue.toFixed(2)}`
}

function formatOrderDate(value) {
  const dateValue = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(dateValue.getTime())) {
    return "--/--/--"
  }

  const month = String(dateValue.getMonth() + 1).padStart(2, "0")
  const day = String(dateValue.getDate()).padStart(2, "0")
  const year = String(dateValue.getFullYear()).slice(-2)
  return `${month}/${day}/${year}`
}

function formatOrderExportDate(value) {
  const dateValue = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(dateValue.getTime())) {
    return ""
  }

  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric"
  }).format(dateValue)
}

function formatOrderInputDate(value) {
  const dateValue = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(dateValue.getTime())) {
    return getTodayDateValue()
  }

  const month = String(dateValue.getMonth() + 1).padStart(2, "0")
  const day = String(dateValue.getDate()).padStart(2, "0")
  return `${dateValue.getFullYear()}-${month}-${day}`
}

function getTodayDateValue() {
  const today = new Date()
  const month = String(today.getMonth() + 1).padStart(2, "0")
  const day = String(today.getDate()).padStart(2, "0")
  return `${today.getFullYear()}-${month}-${day}`
}

function getOrderLineTotal(plantId, quantity) {
  const product = ordersPageState.products.find((item) => item.plantId === Number(plantId))
  const normalizedQuantity = Number(quantity)

  if (!product || !Number.isFinite(normalizedQuantity) || normalizedQuantity <= 0) {
    return 0
  }

  return product.price * normalizedQuantity
}

function canManageOrders() {
  return true
}

function setOrderActionBusy(button, isBusy) {
  if (!(button instanceof HTMLButtonElement)) {
    return
  }

  button.disabled = isBusy
  button.textContent = isBusy ? "Exporting..." : "View"
}

function escapeOrderHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}
