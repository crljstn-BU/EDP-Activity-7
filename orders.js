const ordersPageState = {
  orders: [],
  customers: [],
  products: [],
  query: "",
  canManageOrders: true,
  posCart: [],
  posSelectedItemId: null,
  posSearchQuery: "",
  sortRules: [],
  selectedOrderIds: new Set()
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

  const thead = document.querySelector(".orders-table thead")
  if (thead && window.RootStockTableSort) {
    window.RootStockTableSort.bindHeaderClicks(thead, ordersPageState.sortRules, () => {
      renderOrdersTable(tableBody, feedbackElement)
    })
  }

  await loadOrderSupportData(feedbackElement)
  initializeOrderChoiceModal()
  initializeOrderModal(currentUser, tableBody, feedbackElement)
  initializeListOrderModal(currentUser, tableBody, feedbackElement)
  initializeOrderBulkDelete(tableBody, feedbackElement)
  bindOrdersTableActions(tableBody, feedbackElement)
  await loadOrdersData(tableBody, feedbackElement)

  // Check URL parameters for create=true & customerId
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("create") === "true") {
    const customerId = urlParams.get("customerId");
    const form = document.querySelector("[data-order-form]");
    if (form && typeof form.openOrderCreateForCustomer === "function") {
      await form.openOrderCreateForCustomer(customerId);
      const noProdCheckbox = form.querySelector("[data-no-products-toggle]");
      if (noProdCheckbox) {
        noProdCheckbox.checked = true;
        noProdCheckbox.dispatchEvent(new Event("change"));
      }
      if (form.elements.status) {
        form.elements.status.value = "will_order";
      }
    }
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}

function getPlantPriceForTier(product, tier) {
  if (!product) return 0
  const retail = Number(product.price) || 0
  if (tier === 'pickup') {
    return product.pickupPrice !== undefined ? Number(product.pickupPrice) : Math.round(retail * 0.95)
  }
  if (tier === 'reseller') {
    return product.resellerPrice !== undefined ? Number(product.resellerPrice) : Math.round(retail * 0.85)
  }
  return retail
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
  
  // Customer search: text input + hidden id field (replaces the old <select>)
  const customerSearchInput = form?.querySelector("[data-customer-search-input]")
  const customerIdHidden = form?.querySelector("[data-customer-id-hidden]")
  // Keep a compat alias so existing code that reads form.elements.customerId still works via hidden input
  const customerSelect = customerIdHidden
  const statusInput = form?.elements.status
  const dateInput = form?.elements.dateOrdered
  const dateNaToggle = form?.querySelector("[data-order-date-na]")
  const searchInput = document.querySelector("[data-pos-search]")
  const noProductsToggle = form?.querySelector("[data-no-products-toggle]")
  const priceTypeSelect = form?.elements.priceType || form?.querySelector("[data-order-price-type]")
  const discountInput = form?.querySelector("[data-order-discount-input]") || form?.elements.orderDiscount
  
  const productGrid = document.querySelector("[data-pos-products]")
  const cartList = document.querySelector("[data-order-items]")
  const totalElement = document.querySelector("[data-order-total]")
  
  const qtyMinus = document.querySelector("[data-pos-qty-minus]")
  const qtyPlus = document.querySelector("[data-pos-qty-plus]")
  const qtyInput = document.querySelector("[data-pos-qty-input]")
  const priceInput = document.querySelector("[data-pos-price-input]")
  const costInput = document.querySelector("[data-pos-cost-input]")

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
    const tier = priceTypeSelect?.value || 'retail'
    const filtered = ordersPageState.products.filter(p => 
      p.plantName.toLowerCase().includes(query)
    )
    
    productGrid.innerHTML = filtered.map(p => {
      const isDimmed = modalState.mode === 'view' || ordersPageState.noChosenProductYet
      const isZeroStock = Number(p.stockQuantity) <= 0
      const currentPrice = getPlantPriceForTier(p, tier)
      return `
        <div class="pos-product-card" data-plant-id="${p.plantId}" ${isDimmed ? 'style="opacity: 0.55; ' + (modalState.mode === 'view' ? 'pointer-events: none;' : '') + '"' : ''}>
          <h4>${escapeOrderHtml(p.plantName)}</h4>
          <div class="price">${formatOrderCurrency(currentPrice)}</div>
          ${isZeroStock ? '<div style="font-size: 11px; color: #b45309; font-weight: 800; margin-top: 4px;">0 in stock (external nursery)</div>' : ''}
        </div>
      `
    }).join("")
  }

  const renderPosCart = () => {
    if (!cartList) return

    if (ordersPageState.noChosenProductYet) {
      cartList.innerHTML = `
        <div class="pos-cart-empty-notice" style="padding: 28px 16px; text-align: center; color: #5f370e; background: #fffdf5; border: 1.5px dashed #d97706; border-radius: 8px; margin: 12px 0;">
          <div style="font-weight: 800; font-size: 15px; margin-bottom: 6px; color: #b45309;">✦ No products chosen yet</div>
          <div style="font-size: 13px; color: #6b7280; line-height: 1.4;">Customer has not chosen products yet.<br>This order will be added with default status <strong>WILL ORDER</strong> (PHP 0.00).</div>
        </div>
      `
      if (totalElement) {
        totalElement.textContent = formatOrderCurrency(0)
      }
      if (qtyInput) {
        qtyInput.value = 1
        qtyInput.disabled = true
      }
      if (qtyMinus) qtyMinus.disabled = true
      if (qtyPlus) qtyPlus.disabled = true
      if (priceInput) {
        priceInput.value = 0
        priceInput.disabled = true
      }
      if (costInput) {
        costInput.value = 0
        costInput.disabled = true
      }
      return
    }

    cartList.innerHTML = ordersPageState.posCart.map((item, index) => {
      const isSelected = item.plantId === ordersPageState.posSelectedItemId
      const priceBadge = item.priceWasUpdated && !item.customPriceEdited
        ? '<span class="pos-price-badge" title="Plant price was updated to latest catalog price">UPDATED</span>'
        : ''
      return `
        <div class="pos-cart-item ${isSelected ? 'is-selected' : ''}" data-cart-index="${index}" data-plant-id="${item.plantId}">
          <span class="pos-cart-item-name">${escapeOrderHtml(item.plantName)}${priceBadge}</span>
          <span>${item.quantity}</span>
          <span>${formatOrderCurrency(item.price)}</span>
          <span>${formatOrderCurrency(item.price * item.quantity)}</span>
        </div>
      `
    }).join("")

    // Update grand total with discount applied
    const subtotal = ordersPageState.posCart.reduce((sum, item) => sum + (item.price * item.quantity), 0)
    const discountVal = discountInput ? Math.max(0, parseFloat(discountInput.value) || 0) : 0
    const grandTotal = Math.max(0, subtotal - discountVal)
    if (totalElement) {
      totalElement.textContent = formatOrderCurrency(grandTotal)
    }

    // Update quantity and price controls
    const selectedItem = ordersPageState.posCart.find(i => i.plantId === ordersPageState.posSelectedItemId)
    if (qtyInput) {
      qtyInput.value = selectedItem ? selectedItem.quantity : 1
      qtyInput.disabled = !selectedItem || modalState.mode === 'view'
    }
    if (qtyMinus) qtyMinus.disabled = !selectedItem || modalState.mode === 'view'
    if (qtyPlus) qtyPlus.disabled = !selectedItem || modalState.mode === 'view'

    if (priceInput) {
      priceInput.value = selectedItem ? selectedItem.price : 0
      priceInput.disabled = !selectedItem || modalState.mode === 'view'
    }

    if (costInput) {
      costInput.value = selectedItem ? (selectedItem.costPrice !== null && selectedItem.costPrice !== undefined ? selectedItem.costPrice : 0) : 0
      costInput.disabled = !selectedItem || modalState.mode === 'view'
    }
  }

  const selectCartItem = (plantId) => {
    // The quantity controls operate on a single "active" cart item at a time.
    ordersPageState.posSelectedItemId = plantId
    renderPosCart()
  }

  // Bind Price Type & Discount changes
  if (priceTypeSelect && priceTypeSelect.dataset.bound !== "true") {
    priceTypeSelect.dataset.bound = "true"
    priceTypeSelect.addEventListener("change", () => {
      if (modalState.mode === 'view') return
      const tier = priceTypeSelect.value || 'retail'
      ordersPageState.posCart.forEach(item => {
        const prod = ordersPageState.products.find(p => p.plantId === item.plantId)
        if (prod) {
          item.price = getPlantPriceForTier(prod, tier)
        }
      })
      renderPosProducts()
      renderPosCart()
    })
  }

  if (discountInput && discountInput.dataset.bound !== "true") {
    discountInput.dataset.bound = "true"
    discountInput.addEventListener("input", () => {
      if (modalState.mode === 'view') return
      renderPosCart()
    })
  }

  // Bind customer search text input -> update hidden id field
  if (customerSearchInput instanceof HTMLInputElement && customerSearchInput.dataset.bound !== "true") {
    customerSearchInput.dataset.bound = "true"
    customerSearchInput.addEventListener("input", () => {
      const datalist = form.querySelector("#order-customer-list")
      if (!datalist) return
      const query = customerSearchInput.value
      // Find the datalist option whose value exactly matches what was typed (browser selection)
      const matchedOption = Array.from(datalist.options).find(opt => opt.value === query)
      if (matchedOption) {
        if (customerSelect instanceof HTMLInputElement) {
          customerSelect.value = matchedOption.dataset.customerId || ""
        }
      } else {
        // Text doesn't match any option — clear the hidden id so validation fires
        if (customerSelect instanceof HTMLInputElement) {
          customerSelect.value = ""
        }
      }
    })
    // Also handle the 'change' event (fires when datalist item is picked)
    customerSearchInput.addEventListener("change", () => {
      const datalist = form.querySelector("#order-customer-list")
      if (!datalist) return
      const query = customerSearchInput.value
      const matchedOption = Array.from(datalist.options).find(opt => opt.value === query)
      if (matchedOption) {
        if (customerSelect instanceof HTMLInputElement) {
          customerSelect.value = matchedOption.dataset.customerId || ""
        }
      } else {
        if (customerSelect instanceof HTMLInputElement) {
          customerSelect.value = ""
        }
      }
    })
  }

  // Bind No Products Toggle
  if (noProductsToggle instanceof HTMLInputElement && noProductsToggle.dataset.bound !== "true") {
    noProductsToggle.dataset.bound = "true"
    noProductsToggle.addEventListener("change", () => {
      ordersPageState.noChosenProductYet = Boolean(noProductsToggle.checked)
      renderStatus(statusElement, "", "")
      if (ordersPageState.noChosenProductYet) {
        if (statusInput) {
          statusInput.value = "will_order"
        }
        ordersPageState.posSelectedItemId = null
      }
      renderPosProducts()
      renderPosCart()
    })
  }

  // Bind Date N/A Toggle
  if (dateNaToggle instanceof HTMLInputElement && dateNaToggle.dataset.bound !== "true") {
    dateNaToggle.dataset.bound = "true"
    dateNaToggle.addEventListener("change", () => {
      if (modalState.mode === "view") return
      if (dateNaToggle.checked) {
        if (dateInput instanceof HTMLInputElement) {
          dateInput.value = ""
          dateInput.disabled = true
        }
      } else {
        if (dateInput instanceof HTMLInputElement) {
          dateInput.disabled = false
          dateInput.value = getTodayDateValue()
        }
      }
    })
  }

  if (dateInput instanceof HTMLInputElement && dateInput.dataset.bound !== "true") {
    dateInput.dataset.bound = "true"
    dateInput.addEventListener("input", () => {
      if (dateNaToggle instanceof HTMLInputElement && dateInput.value) {
        dateNaToggle.checked = false
      }
    })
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

      if (noProductsToggle && noProductsToggle.checked) {
        noProductsToggle.checked = false
        ordersPageState.noChosenProductYet = false
      }

      const tier = priceTypeSelect?.value || 'retail'
      const tierPrice = getPlantPriceForTier(product, tier)
      const existingItem = ordersPageState.posCart.find(i => i.plantId === plantId)
      if (existingItem) {
        existingItem.quantity += 1
      } else {
        // Snapshot the product details into the cart so later UI updates do not depend on re-querying the catalog.
        ordersPageState.posCart.push({
          plantId: product.plantId,
          plantName: product.plantName,
          price: tierPrice,
          costPrice: (product.costPrice !== 'N/A' && product.costPrice !== undefined) ? Number(product.costPrice) : null,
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

  if (priceInput && priceInput.dataset.bound !== "true") {
    priceInput.dataset.bound = "true"
    priceInput.addEventListener("input", () => {
      if (modalState.mode === 'view') return
      const selectedId = ordersPageState.posSelectedItemId
      if (!selectedId) return
      
      let newPrice = parseFloat(priceInput.value)
      if (isNaN(newPrice) || newPrice < 0) newPrice = 0
      
      const item = ordersPageState.posCart.find(i => i.plantId === selectedId)
      if (item) {
        item.price = newPrice
        item.customPriceEdited = true
        renderStatus(statusElement, "", "")
        renderPosCart()
      }
    })
  }

  if (costInput && costInput.dataset.bound !== "true") {
    costInput.dataset.bound = "true"
    costInput.addEventListener("input", () => {
      if (modalState.mode === 'view') return
      const selectedId = ordersPageState.posSelectedItemId
      if (!selectedId) return

      const rawVal = costInput.value.trim()
      let newCost = rawVal === "" ? null : parseFloat(rawVal)
      if (newCost !== null && (isNaN(newCost) || newCost < 0)) newCost = 0

      const item = ordersPageState.posCart.find(i => i.plantId === selectedId)
      if (item) {
        item.costPrice = newCost
        item.customCostEdited = true
      }
    })
  }

  const configureCreateMode = () => {
    modalState.mode = "create"
    modalState.orderId = null
    ordersPageState.orderModalMode = "create"
    ordersPageState.orderModalId = null
    form.dataset.mode = "create"
    form.dataset.orderId = ""
    delete form.dataset.deliveredConfirmed
    delete form.dataset.nurseryConfirmed
    form.reset()
    // Reset the POS state so each new order starts with a clean cart and search context.
    ordersPageState.posCart = []
    ordersPageState.posSelectedItemId = null
    ordersPageState.posSearchQuery = ""
    ordersPageState.noChosenProductYet = false
    if (searchInput) searchInput.value = ""
    if (noProductsToggle instanceof HTMLInputElement) {
      noProductsToggle.checked = false
      noProductsToggle.disabled = false
    }
    
    if (priceTypeSelect instanceof HTMLSelectElement) {
      priceTypeSelect.value = "retail"
    }
    if (discountInput instanceof HTMLInputElement) {
      discountInput.value = "0"
    }

    populateOrderCustomerOptions(customerSelect)
    renderStatus(statusElement, "", "")
    // Clear the customer search text input for create mode
    if (customerSearchInput instanceof HTMLInputElement) customerSearchInput.value = ""
    if (customerSelect instanceof HTMLInputElement) customerSelect.value = ""

    form.dataset.isDelivered = "false"
    if (statusInput instanceof HTMLSelectElement) {
      statusInput.value = "will_order"
      statusInput.disabled = false
      statusInput.removeAttribute("title")
    }

    if (dateNaToggle instanceof HTMLInputElement) {
      dateNaToggle.checked = false
      dateNaToggle.disabled = false
    }

    if (dateInput instanceof HTMLInputElement) {
      dateInput.disabled = false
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
    ordersPageState.orderModalMode = "edit"
    ordersPageState.orderModalId = order.orderId
    form.dataset.mode = "edit"
    form.dataset.orderId = String(order.orderId)
    delete form.dataset.deliveredConfirmed
    delete form.dataset.nurseryConfirmed
    form.reset()
    ordersPageState.posSearchQuery = ""
    if (searchInput) searchInput.value = ""
    
    const hasItems = Array.isArray(order.items) && order.items.length > 0
    ordersPageState.noChosenProductYet = !hasItems
    if (noProductsToggle instanceof HTMLInputElement) {
      noProductsToggle.checked = !hasItems
      noProductsToggle.disabled = false
    }

    if (priceTypeSelect instanceof HTMLSelectElement) {
      priceTypeSelect.value = order.priceType || "retail"
    }
    if (discountInput instanceof HTMLInputElement) {
      discountInput.value = (order.discount !== undefined && order.discount !== null) ? String(order.discount) : "0"
    }

    populateOrderCustomerOptions(customerSelect)
    renderStatus(statusElement, "", "")

    // Set the hidden customerId and the visible search text to the customer on this order
    if (customerSelect instanceof HTMLInputElement) {
      customerSelect.value = String(order.customerId)
    }
    const orderCustomer = ordersPageState.customers.find(c => c.customerId === order.customerId)
    if (customerSearchInput instanceof HTMLInputElement) {
      customerSearchInput.value = orderCustomer
        ? `${formatCustomerId(orderCustomer.customerId)} - ${orderCustomer.fullName}`
        : ""
    }

    if (statusInput instanceof HTMLInputElement || statusInput instanceof HTMLSelectElement) {
      const rawStatus = order.status === "no_reply" || order.status === "pending" ? "will_order" : order.status
      statusInput.value = rawStatus || "will_order"
    }

    const isDateNa = !order.dateOrdered || order.dateOrdered === "N/A"
    if (dateNaToggle instanceof HTMLInputElement) {
      dateNaToggle.checked = isDateNa
      dateNaToggle.disabled = false
    }

    if (dateInput instanceof HTMLInputElement) {
      dateInput.disabled = isDateNa
      dateInput.value = isDateNa ? "" : formatOrderInputDate(order.dateOrdered)
    }

    const isDelivered = (order.status || "").toLowerCase() === "delivered"
    form.dataset.isDelivered = isDelivered ? "true" : "false"

    // Load cart: for undelivered orders, use the updated price of plants if they were changed
    const tier = order.priceType || "retail"
    let updatedPricesCount = 0

    ordersPageState.posCart = (order.items || []).map(i => {
      const prod = ordersPageState.products.find(p => p.plantId === i.plantId)
      const recordedPrice = Number(i.unitPrice) || 0
      let price = recordedPrice
      let costPrice = (i.costPrice !== undefined && i.costPrice !== null && i.costPrice !== 'N/A') ? Number(i.costPrice) : null
      let priceWasUpdated = false

      if (prod) {
        if (!isDelivered) {
          const latestPlantPrice = getPlantPriceForTier(prod, tier)
          if (latestPlantPrice !== recordedPrice) {
            price = latestPlantPrice
            priceWasUpdated = true
            updatedPricesCount++
          }
        }
        if (costPrice === null && prod.costPrice !== undefined && prod.costPrice !== null && prod.costPrice !== 'N/A') {
          costPrice = Number(prod.costPrice)
        }
      }

      return {
        plantId: i.plantId,
        plantName: prod ? prod.plantName : i.plantName,
        price,
        costPrice,
        quantity: i.quantity,
        priceWasUpdated
      }
    })
    ordersPageState.posSelectedItemId = ordersPageState.posCart.length > 0 ? ordersPageState.posCart[0].plantId : null

    if (updatedPricesCount > 0) {
      renderStatus(
        statusElement,
        `${updatedPricesCount} plant price(s) were refreshed to latest catalog rates. Order price is editable.`,
        "is-success"
      )
    }

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = `Edit Order #${formatOrderId(order.orderId)}`
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Save Changes"
    }

    setOrderFormReadOnly(form, false)
    if (isDelivered && statusInput) {
      statusInput.disabled = true
      statusInput.title = "Delivered orders cannot have their status changed"
    } else if (statusInput) {
      statusInput.disabled = false
      statusInput.removeAttribute("title")
    }
    renderPosProducts()
    renderPosCart()
  }

  const configureViewMode = (order) => {
    modalState.mode = "view"
    modalState.orderId = order.orderId
    ordersPageState.orderModalMode = "view"
    ordersPageState.orderModalId = order.orderId
    form.dataset.mode = "view"
    form.dataset.orderId = String(order.orderId)
    delete form.dataset.deliveredConfirmed
    delete form.dataset.nurseryConfirmed
    form.reset()
    ordersPageState.posSearchQuery = ""
    if (searchInput) searchInput.value = ""
    
    const hasItems = Array.isArray(order.items) && order.items.length > 0
    ordersPageState.noChosenProductYet = !hasItems
    if (noProductsToggle instanceof HTMLInputElement) {
      noProductsToggle.checked = !hasItems
      noProductsToggle.disabled = true
    }

    if (priceTypeSelect instanceof HTMLSelectElement) {
      priceTypeSelect.value = order.priceType || "retail"
    }
    if (discountInput instanceof HTMLInputElement) {
      discountInput.value = (order.discount !== undefined && order.discount !== null) ? String(order.discount) : "0"
    }

    populateOrderCustomerOptions(customerSelect)
    renderStatus(statusElement, "", "")

    // Set the hidden customerId and the visible search text
    if (customerSelect instanceof HTMLInputElement) {
      customerSelect.value = String(order.customerId)
    }
    const viewCustomer = ordersPageState.customers.find(c => c.customerId === order.customerId)
    if (customerSearchInput instanceof HTMLInputElement) {
      customerSearchInput.value = viewCustomer
        ? `${formatCustomerId(viewCustomer.customerId)} - ${viewCustomer.fullName}`
        : ""
    }

    if (statusInput instanceof HTMLInputElement || statusInput instanceof HTMLSelectElement) {
      const rawStatus = order.status === "no_reply" || order.status === "pending" ? "will_order" : order.status
      statusInput.value = rawStatus || "will_order"
    }

    const isDateNa = !order.dateOrdered || order.dateOrdered === "N/A"
    if (dateNaToggle instanceof HTMLInputElement) {
      dateNaToggle.checked = isDateNa
      dateNaToggle.disabled = true
    }

    if (dateInput instanceof HTMLInputElement) {
      dateInput.disabled = true
      dateInput.value = isDateNa ? "" : formatOrderInputDate(order.dateOrdered)
    }

    // Load cart
    ordersPageState.posCart = (order.items || []).map(i => ({
      plantId: i.plantId,
      plantName: i.plantName,
      price: i.unitPrice,
      costPrice: i.costPrice !== undefined ? i.costPrice : null,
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

  form.openOrderCreateForCustomer = (customerId) => {
    if (ordersPageState.customers.length === 0 || ordersPageState.products.length === 0) {
      renderStatus(pageStatusElement, "Add at least one customer and one product before creating orders.", "is-error")
      return
    }
    configureCreateMode()
    if (customerId) {
      if (customerSelect instanceof HTMLInputElement) {
        customerSelect.value = String(customerId)
      }
      const cust = ordersPageState.customers.find(c => c.customerId === Number(customerId))
      if (customerSearchInput instanceof HTMLInputElement && cust) {
        customerSearchInput.value = `${formatCustomerId(cust.customerId)} - ${cust.fullName}`
      }
    }
    openModal()
  }
  ordersPageState.openOrderCreateForCustomer = form.openOrderCreateForCustomer

  form.openOrderEditModal = async (order) => {
    if (!order) return
    await loadOrderSupportData(feedbackElement)
    configureEditMode(order)
    openModal()
  }
  ordersPageState.openOrderEditModal = form.openOrderEditModal

  if (openButton instanceof HTMLButtonElement && openButton.dataset.bound !== "true") {
    openButton.dataset.bound = "true"
    openButton.addEventListener("click", () => {
      if (ordersPageState.customers.length === 0 || ordersPageState.products.length === 0) {
        renderStatus(pageStatusElement, "Add at least one customer and one product before creating orders.", "is-error")
        return
      }

      openOrderChoiceModal({
        onChooseStandard: () => {
          configureCreateMode()
          openModal()
        },
        onChooseList: () => {
          if (typeof ordersPageState.openListOrderModal === "function") {
            ordersPageState.openListOrderModal()
          }
        }
      })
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

  // Prevent Enter key from accidentally submitting the form — only the Add Order button should confirm
  if (form.dataset.enterKeyBound !== "true") {
    form.dataset.enterKeyBound = "true"
    form.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const tag = (e.target instanceof HTMLElement ? e.target.tagName : "").toLowerCase()
        // Allow Enter in textareas; block everywhere else
        if (tag !== "textarea") {
          e.preventDefault()
        }
      }
    })
  }

  if (form.dataset.submitBound === "true") {
    return
  }

  form.dataset.submitBound = "true"
  form.addEventListener("submit", async (event) => {
    event.preventDefault()

    const mode = form.dataset.mode || ordersPageState.orderModalMode || modalState.mode || "create"
    if (mode === "view") {
      return
    }

    renderStatus(statusElement, "", "")

    const payload = getOrderPayload(form)
    const validationError = validateOrderPayload(payload)

    if (validationError) {
      renderStatus(statusElement, validationError.message, "is-error")
      if (validationError.fieldName === 'customerId') customerSearchInput?.focus()
      if (validationError.fieldName === 'dateOrdered') dateInput?.focus()
      return
    }

    if (form.dataset.isDelivered === "true") {
      payload.status = "delivered"
    }

    // Confirmation before setting status to delivered to avoid error
    if (payload.status === "delivered" && form.dataset.isDelivered !== "true" && !form.dataset.deliveredConfirmed) {
      const deliveredModal = document.querySelector("[data-delivered-confirm-modal]")
      const msgEl = deliveredModal?.querySelector("[data-delivered-confirm-message]")
      const cancelBtn = deliveredModal?.querySelector("[data-delivered-confirm-cancel]")
      const proceedBtn = deliveredModal?.querySelector("[data-delivered-confirm-proceed]")

      if (deliveredModal) {
        if (msgEl) {
          msgEl.innerHTML = `Are you sure you want to mark this order as <strong>DELIVERED</strong>?<br><br><strong style="color: #b45309;">⚠️ Note:</strong> Once marked as delivered, its status cannot be changed.`
        }
        deliveredModal.removeAttribute("hidden")

        proceedBtn.onclick = () => {
          deliveredModal.setAttribute("hidden", "")
          form.dataset.deliveredConfirmed = "true"
          form.requestSubmit()
        }

        cancelBtn.onclick = () => {
          deliveredModal.setAttribute("hidden", "")
          delete form.dataset.deliveredConfirmed
        }

        deliveredModal.onclick = (e) => {
          if (e.target === deliveredModal) {
            deliveredModal.setAttribute("hidden", "")
            delete form.dataset.deliveredConfirmed
          }
        }

        return
      }
    }

    delete form.dataset.deliveredConfirmed

    // Check if any items have 0 stock and need nursery confirmation
    const zeroStockItems = []
    if (!payload.noChosenProduct && Array.isArray(payload.items)) {
      for (const item of payload.items) {
        const prod = ordersPageState.products.find(p => p.plantId === item.plantId)
        if (prod && Number(prod.stockQuantity) <= 0) {
          zeroStockItems.push({
            plantId: prod.plantId,
            plantName: prod.plantName,
            quantity: item.quantity
          })
        }
      }
    }

    if (zeroStockItems.length > 0 && !form.dataset.nurseryConfirmed) {
      const nurseryModal = document.querySelector("[data-nursery-confirm-modal]")
      const zeroList = document.querySelector("[data-nursery-zero-stock-list]")
      const proceedBtn = document.querySelector("[data-nursery-confirm-proceed]")
      const cancelBtn = document.querySelector("[data-nursery-confirm-cancel]")

      if (nurseryModal && zeroList) {
        zeroList.innerHTML = zeroStockItems.map(i => `
          <li><strong>${escapeOrderHtml(i.plantName)}</strong> (Qty: ${i.quantity})</li>
        `).join("")

        nurseryModal.removeAttribute("hidden")

        proceedBtn.onclick = () => {
          nurseryModal.setAttribute("hidden", "")
          form.dataset.nurseryConfirmed = "true"
          form.requestSubmit()
        }

        cancelBtn.onclick = () => {
          nurseryModal.setAttribute("hidden", "")
          delete form.dataset.nurseryConfirmed
        }

        return
      }
    }

    delete form.dataset.nurseryConfirmed

    const targetOrderId = Number(form.dataset.orderId || ordersPageState.orderModalId || modalState.orderId || 0)
    const isEdit = (mode === "edit") && targetOrderId > 0

    const originalButtonLabel = submitLabel instanceof HTMLElement ? submitLabel.textContent : ""

    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = true
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = isEdit ? "Saving..." : "Adding..."
    }

    try {
      const endpoint = isEdit
        ? `${ROOTSTOCK_API_BASE}/api/orders/${targetOrderId}`
        : `${ROOTSTOCK_API_BASE}/api/orders`
      const method = isEdit ? "PUT" : "POST"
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
          result.message || `Unable to ${isEdit ? "update" : "create"} order.`,
          "is-error"
        )
        return
      }

      if (!isEdit && payload.customerId) {
        try {
          await fetch(`${ROOTSTOCK_API_BASE}/api/customers/${payload.customerId}/lead-status`, {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ leadStatus: "converted" })
          })
        } catch {}
      }

      await loadOrdersData(tableBody, feedbackElement)
      renderStatus(
        statusElement,
        result.message || (isEdit ? "Order updated successfully." : "Order created successfully."),
        "is-success"
      )

      window.setTimeout(closeModal, 500)
    } catch {
      renderStatus(
        statusElement,
        `An unexpected error occurred while trying to ${isEdit ? "update" : "create"} the order.`,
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

  form.openOrderViewModal = (order) => {
    configureViewMode(order)
    openModal()
  }

  form.openOrderCreateForCustomer = (customerId) => {
    configureCreateMode()
    if (customerId) {
      if (customerSelect instanceof HTMLInputElement) {
        customerSelect.value = String(customerId)
      }
      const cust = ordersPageState.customers.find(c => c.customerId === Number(customerId))
      if (customerSearchInput instanceof HTMLInputElement && cust) {
        customerSearchInput.value = `${formatCustomerId(cust.customerId)} - ${cust.fullName}`
      }
    }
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

      const localOrder = ordersPageState.orders.find(o => o.orderId === orderId)
      if (localOrder && (localOrder.status || "").toLowerCase() === "delivered") {
        statusSelect.value = "delivered"
        statusSelect.disabled = true
        renderStatus(feedbackElement, "Delivered orders cannot have their status changed.", "is-error")
        return
      }

      const prevStatus = statusSelect.dataset.previousStatus || (localOrder ? localOrder.status : "will_order")
      statusSelect.dataset.previousStatus = newStatus

      // If changed to waiting_delivery: open confirmation modal and then order creation modal
      if (newStatus === "waiting_delivery") {
        const waitingModal = document.querySelector("[data-waiting-delivery-modal]")
        const msgEl = waitingModal?.querySelector("[data-waiting-delivery-message]")
        const cancelBtn = waitingModal?.querySelector("[data-waiting-delivery-cancel]")
        const proceedBtn = waitingModal?.querySelector("[data-waiting-delivery-proceed]")

        if (waitingModal) {
          if (msgEl) {
            msgEl.innerHTML = `Changing order <strong>#${orderId}</strong> (${escapeOrderHtml(localOrder?.customerName || "Customer")}) status to <strong>WAITING FOR DELIVERY</strong> will update the status and open this order in the order editor.`
          }
          waitingModal.removeAttribute("hidden")

          const revert = () => {
            statusSelect.value = prevStatus
            statusSelect.className = `order-status-badge is-${prevStatus.replaceAll("_", "-")}`
            statusSelect.dataset.previousStatus = prevStatus
            waitingModal.setAttribute("hidden", "")
          }

          if (cancelBtn) cancelBtn.onclick = revert
          waitingModal.onclick = (e) => {
            if (e.target === waitingModal) revert()
          }

          if (proceedBtn) {
            proceedBtn.onclick = async () => {
              waitingModal.setAttribute("hidden", "")
              await applyWaitingDeliveryStatus(orderId, localOrder, statusSelect, feedbackElement)
            }
          }
          return
        }
      }

      // If changed to delivered: open confirmation modal to avoid error
      if (newStatus === "delivered") {
        const deliveredModal = document.querySelector("[data-delivered-confirm-modal]")
        const msgEl = deliveredModal?.querySelector("[data-delivered-confirm-message]")
        const cancelBtn = deliveredModal?.querySelector("[data-delivered-confirm-cancel]")
        const proceedBtn = deliveredModal?.querySelector("[data-delivered-confirm-proceed]")
        const profitEl = deliveredModal?.querySelector("[data-single-delivery-profit]")
        const commEl = deliveredModal?.querySelector("[data-single-delivery-commission]")
        const personnelSelect = deliveredModal?.querySelector("[data-single-order-personnel]")

        if (deliveredModal) {
          if (msgEl) {
            msgEl.innerHTML = `Are you sure you want to mark order <strong>#${formatOrderId(orderId)}</strong> (${escapeOrderHtml(localOrder?.customerName || "Customer")}) as <strong>DELIVERED</strong>?<br><br><strong style="color: #b45309;">⚠️ Note:</strong> Once marked as delivered, its status cannot be changed.`
          }

          const orderProfit = localOrder ? Number(localOrder.totalProfit !== undefined ? localOrder.totalProfit : (localOrder.profit || 0)) : 0
          const orderCommission = Math.max(0, Math.round(orderProfit * 0.10 * 100) / 100)
          if (profitEl) profitEl.textContent = formatOrderCurrency(orderProfit)
          if (commEl) commEl.textContent = formatOrderCurrency(orderCommission)

          // Load active personnel
          void (async () => {
            const list = await loadActivePersonnel()
            populatePersonnelSelect(personnelSelect, list, localOrder?.personnelId)
          })()

          deliveredModal.removeAttribute("hidden")

          const revert = () => {
            statusSelect.value = prevStatus
            statusSelect.className = `order-status-badge is-${prevStatus.replaceAll("_", "-")}`
            statusSelect.dataset.previousStatus = prevStatus
            deliveredModal.setAttribute("hidden", "")
          }

          if (cancelBtn) cancelBtn.onclick = revert
          deliveredModal.onclick = (e) => {
            if (e.target === deliveredModal) revert()
          }

          if (proceedBtn) {
            proceedBtn.onclick = async () => {
              const chosenPersonnelId = Number(personnelSelect?.value) || null
              deliveredModal.setAttribute("hidden", "")
              await performOrderStatusUpdate(orderId, newStatus, prevStatus, localOrder, statusSelect, feedbackElement, chosenPersonnelId)
            }
          }
          return
        }
      }

      await performOrderStatusUpdate(orderId, newStatus, prevStatus, localOrder, statusSelect, feedbackElement)

      async function performOrderStatusUpdate(orderId, newStatus, prevStatus, localOrder, statusSelect, feedbackElement, chosenPersonnelId = null) {
        statusSelect.disabled = true

        try {
          const reqBody = { status: newStatus }
          if (chosenPersonnelId) reqBody.personnelId = chosenPersonnelId

          let response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}/status`, {
            method: "PUT",
            credentials: "include",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify(reqBody)
          })

          if (!response.ok) {
            response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}`, {
              method: "PUT",
              credentials: "include",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify(reqBody)
            })
          }

          if (!response.ok) {
            renderStatus(feedbackElement, "Failed to update order status.", "is-error")
            if (localOrder) {
              statusSelect.value = localOrder.status
            }
            return
          }

          statusSelect.className = `order-status-badge is-${newStatus.replaceAll("_", "-")}`
          
          if (localOrder) {
            localOrder.status = newStatus
            if (chosenPersonnelId) {
              localOrder.personnelId = chosenPersonnelId
            }
          }

          if (newStatus === "delivered") {
            statusSelect.disabled = true
            statusSelect.title = "Delivered orders cannot have their status changed"
            statusSelect.style.cursor = "not-allowed"
            statusSelect.style.opacity = "0.85"
          }

          renderStatus(feedbackElement, `Order ${formatOrderId(orderId)} status updated to ${formatOrderStatusLabel(newStatus)}.`, "is-success")
          window.setTimeout(() => {
            if (feedbackElement && feedbackElement.textContent.includes(`Order ${formatOrderId(orderId)}`)) {
              renderStatus(feedbackElement, "", "")
            }
          }, 3000)

        } catch {
          renderStatus(feedbackElement, "Unable to update status right now.", "is-error")
          if (localOrder) {
            statusSelect.value = localOrder.status
          }
        } finally {
          if (!localOrder || (localOrder.status || "").toLowerCase() !== "delivered") {
            statusSelect.disabled = false
          }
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

      try {
        const orderDetail = await loadOrderDetail(orderId)

        if (!orderDetail) {
          renderStatus(feedbackElement, "Unable to load that order.", "is-error")
          return
        }

        openInvoiceChoiceModal(orderDetail)
      } catch {
        renderStatus(feedbackElement, "Unable to open invoice right now.", "is-error")
      } finally {
        setOrderActionBusy(actionButton, false)
      }
    }

    if (action === "edit") {
      const orderId = Number(actionButton.dataset.orderId || 0)

      if (!Number.isInteger(orderId) || orderId <= 0) {
        renderStatus(feedbackElement, "Unable to load that order.", "is-error")
        return
      }

      setOrderActionBusy(actionButton, true, "Loading...")

      try {
        const orderDetail = await loadOrderDetail(orderId)

        if (!orderDetail) {
          renderStatus(feedbackElement, "Unable to load that order for editing.", "is-error")
          return
        }

        const form = document.querySelector("[data-order-form]")
        if (form && typeof form.openOrderEditModal === "function") {
          form.openOrderEditModal(orderDetail)
        }
      } catch {
        renderStatus(feedbackElement, "Unable to open order editor right now.", "is-error")
      } finally {
        setOrderActionBusy(actionButton, false)
      }
    }

    if (action === "export") {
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

    // Modal is already initialized during page bootstrap. Profile refresh updates user chrome and permissions.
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
    // Place recent plants at the top to make them visible
    ordersPageState.products.sort((a, b) => (b.plantId || 0) - (a.plantId || 0))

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
      tableBody.innerHTML = '<tr><td colspan="10">Unable to load orders.</td></tr>'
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
    tableBody.innerHTML = '<tr><td colspan="10">Unable to reach the API.</td></tr>'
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

  tableBody.innerHTML = '<tr><td colspan="10">Loading orders...</td></tr>'
}

function renderOrdersTable(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return
  }

  if (window.RootStockTableSort) {
    window.RootStockTableSort.updateHeaderUI(".orders-table thead", ordersPageState.sortRules)
  }

  const filteredOrders = getFilteredOrders()

  if (ordersPageState.orders.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="10">No orders found.</td></tr>'
    return
  }

  if (filteredOrders.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="10">No orders match your search.</td></tr>'
    return
  }

  renderStatus(feedbackElement, "", "")
  tableBody.innerHTML = filteredOrders
    .map((order) => buildOrderRowMarkup(order))
    .join("")

  ordersPageState.updateBulkBar?.()
}

function getFilteredOrders() {
  const normalizedQuery = ordersPageState.query.trim().toLowerCase()

  let list = ordersPageState.orders
  if (normalizedQuery) {
    list = list.filter((order) => {
      const orderId = formatOrderId(order.orderId).toLowerCase()
      const rawId = String(order.orderId ?? "").toLowerCase()
      const hashId = `#${orderId}`
      const status = formatOrderStatusLabel(order.status).toLowerCase()
      const amount = formatOrderCurrency(order.amount).toLowerCase()
      const profitVal = order.profit !== undefined ? order.profit : (order.totalProfit || 0)
      const profitStr = formatOrderCurrency(profitVal).toLowerCase()
      const orderedDate = formatOrderDate(order.dateOrdered).toLowerCase()
      const customerName = order.customerName.toLowerCase()
      const address = (order.address || "").toLowerCase()

      return orderId.includes(normalizedQuery)
        || rawId.includes(normalizedQuery)
        || hashId.includes(normalizedQuery)
        || status.includes(normalizedQuery)
        || amount.includes(normalizedQuery)
        || profitStr.includes(normalizedQuery)
        || orderedDate.includes(normalizedQuery)
        || customerName.includes(normalizedQuery)
        || address.includes(normalizedQuery)
        || order.contactNumber.toLowerCase().includes(normalizedQuery)
    })
  }

  if (window.RootStockTableSort && ordersPageState.sortRules.length > 0) {
    const extractors = {
      orderId: (o) => Number(o.orderId) || 0,
      status: (o) => formatOrderStatusLabel(o.status),
      amount: (o) => Number(o.amount) || 0,
      profit: (o) => Number(o.profit !== undefined ? o.profit : (o.totalProfit || 0)),
      customerName: (o) => o.customerName || "",
      address: (o) => o.address || "",
      contactNumber: (o) => o.contactNumber || "",
      dateOrdered: (o) => o.dateOrdered || ""
    }
    return window.RootStockTableSort.sortList(list, ordersPageState.sortRules, extractors)
  }

  return list
}

function buildOrderRowMarkup(order) {
  let normStatus = (order.status === "pending" || order.status === "no_reply" ? "will_order" : (order.status === "to_be_delivered" ? "waiting_delivery" : order.status || "will_order")).toLowerCase()
  if (normStatus === "no_reply") normStatus = "will_order"
  const statusClass = normStatus.replaceAll("_", "-")
  const orderId = escapeOrderHtml(formatOrderId(order.orderId))
  const customerName = escapeOrderHtml(order.customerName)
  const address = escapeOrderHtml(order.address || "N/A")
  const amount = escapeOrderHtml(formatOrderCurrency(order.amount))
  const profitVal = order.profit !== undefined ? order.profit : (order.totalProfit || 0)
  const profit = escapeOrderHtml(formatOrderCurrency(profitVal))
  const contactNumber = escapeOrderHtml(order.contactNumber)
  const orderedDate = escapeOrderHtml(formatOrderDate(order.dateOrdered))
  const isChecked = ordersPageState.selectedOrderIds.has(order.orderId) ? "checked" : ""
  const isWillOrder = normStatus === "will_order" ? "selected" : ""
  const isForMeetup = normStatus === "for_meetup" ? "selected" : ""
  const isWillPickup = normStatus === "will_pickup" ? "selected" : ""
  const isWaitingDelivery = normStatus === "waiting_delivery" ? "selected" : ""
  const isDelivered = normStatus === "delivered"

  const actionMarkup = `
    <div style="display: inline-flex; gap: 8px; align-items: center;">
      <button class="user-action-button" type="button" data-order-action="view" data-order-id="${order.orderId}">View</button>
      <button class="user-action-button is-edit" type="button" data-order-action="edit" data-order-id="${order.orderId}">Edit</button>
      <button class="user-action-button is-export" type="button" data-order-action="export" data-order-id="${order.orderId}">Export</button>
    </div>
  `

  const selectDisabled = isDelivered ? ' disabled aria-disabled="true" title="Delivered orders cannot have their status changed"' : ''
  const selectCursor = isDelivered ? 'cursor: not-allowed; opacity: 0.85;' : 'cursor: pointer;'

  const statusDropdown = `
    <select class="order-status-badge is-${statusClass}" data-order-status-select="${order.orderId}" ${selectDisabled} aria-label="Change status for order ${orderId}" style="border: none; outline: none; ${selectCursor} text-align: center; text-align-last: center; -webkit-appearance: none; -moz-appearance: none; appearance: none;">
      <option value="will_order" ${isWillOrder}>WILL ORDER</option>
      <option value="for_meetup" ${isForMeetup}>FOR MEETUP</option>
      <option value="will_pickup" ${isWillPickup}>WILL PICKUP</option>
      <option value="waiting_delivery" ${isWaitingDelivery}>WAITING FOR DELIVERY</option>
      <option value="delivered" ${isDelivered ? "selected" : ""}>DELIVERED</option>
    </select>
  `

  const isSoon = isOrderDateSoon(order)
  const dateClass = isSoon ? ' class="order-date-soon"' : ''
  const dateStyle = isSoon ? ' style="color: #ea580c; font-weight: 800;"' : ''

  return `
    <tr>
      <td><input type="checkbox" data-order-select="${order.orderId}" ${isChecked} aria-label="Select order ${orderId}"></td>
      <td style="font-weight: 700; color: #1e5631;">#${orderId}</td>
      <td>${statusDropdown}</td>
      <td>${amount}</td>
      <td class="order-profit-cell" style="font-weight: 700; color: #15803d;">${profit}</td>
      <td>${customerName}</td>
      <td>${address}</td>
      <td>${contactNumber}</td>
      <td${dateClass}${dateStyle}>${orderedDate}</td>
      <td>${actionMarkup}</td>
    </tr>
  `
}

function isOrderDateSoon(order) {
  if (!order) return false
  const rawStatus = (order.status || "").toLowerCase().replace(/[-\s]/g, "_")
  const eligibleStatuses = ["will_order", "for_meetup", "will_pickup", "pending", "no_reply"]
  if (!eligibleStatuses.includes(rawStatus)) {
    return false
  }

  const rawDate = order.dateOrdered
  if (!rawDate) return false
  const target = rawDate instanceof Date ? rawDate : new Date(rawDate)
  if (isNaN(target.getTime())) return false

  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const orderDay = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()

  const oneDayMs = 24 * 60 * 60 * 1000
  const diffDays = Math.round((orderDay - today) / oneDayMs)

  // Within 7 days before the date (from today up to 7 days in the future: 0 <= diffDays <= 7)
  return diffDays >= 0 && diffDays <= 7
}

async function applyWaitingDeliveryStatus(orderId, localOrder, statusSelect, feedbackElement) {
  statusSelect.disabled = true
  try {
    let response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}/status`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "waiting_delivery" })
    })

    if (!response.ok) {
      response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "waiting_delivery" })
      })
    }

    if (!response.ok) {
      renderStatus(feedbackElement, "Failed to update order status.", "is-error")
      if (localOrder) statusSelect.value = localOrder.status
      return
    }

    statusSelect.value = "waiting_delivery"
    statusSelect.className = "order-status-badge is-waiting-delivery"
    statusSelect.dataset.previousStatus = "waiting_delivery"
    if (localOrder) localOrder.status = "waiting_delivery"
    const orderInState = ordersPageState.orders.find(o => o.orderId === orderId)
    if (orderInState) orderInState.status = "waiting_delivery"

    renderStatus(feedbackElement, `Order ${formatOrderId(orderId)} status updated to WAITING FOR DELIVERY.`, "is-success")

    // Open the Order Modal in EDIT MODE for this SAME order instance (keeps the same instance, no duplicate)
    let orderToEdit = await loadOrderDetail(orderId)
    if (!orderToEdit) {
      orderToEdit = localOrder || { orderId, status: "waiting_delivery" }
    }
    orderToEdit.status = "waiting_delivery"

    const form = document.querySelector("[data-order-form]")
    if (form && typeof form.openOrderEditModal === "function") {
      form.openOrderEditModal(orderToEdit)
      if (form.elements.status) {
        form.elements.status.value = "waiting_delivery"
      }
    }
  } catch (err) {
    renderStatus(feedbackElement, "Unable to update status right now.", "is-error")
    if (localOrder) statusSelect.value = localOrder.status
  } finally {
    statusSelect.disabled = false
  }
}

function openInvoiceChoiceModal(order) {
  const choiceModal = document.querySelector("[data-invoice-choice-modal]")
  if (!choiceModal) {
    openInvoiceModal(order)
    return
  }

  const subtitleEl = choiceModal.querySelector("[data-invoice-choice-subtitle]")
  if (subtitleEl) {
    subtitleEl.textContent = `Order #${order.orderId} — ${order.customerName || "Customer"}`
  }

  const closeBtns = choiceModal.querySelectorAll("[data-close-invoice-choice]")
  const customerCard = choiceModal.querySelector('[data-choose-invoice-type="customer"]')
  const adminCard = choiceModal.querySelector('[data-choose-invoice-type="admin"]')

  const closeChoice = () => {
    choiceModal.setAttribute("hidden", "")
  }

  closeBtns.forEach(b => {
    b.onclick = closeChoice
  })

  choiceModal.onclick = (e) => {
    if (e.target === choiceModal) closeChoice()
  }

  if (customerCard) {
    customerCard.onclick = () => {
      closeChoice()
      openInvoiceModal(order)
    }
  }

  if (adminCard) {
    adminCard.onclick = () => {
      closeChoice()
      openAdminInvoiceModal(order)
    }
  }

  choiceModal.removeAttribute("hidden")
}

function openAdminInvoiceModal(order) {
  const modal = document.querySelector("[data-admin-invoice-modal]")
  if (!modal) return

  const custNameEl = modal.querySelector("[data-admin-invoice-customer-name]")
  const custAddrEl = modal.querySelector("[data-admin-invoice-customer-address]")
  const custPhoneEl = modal.querySelector("[data-admin-invoice-customer-phone]")
  const invNumEl = modal.querySelector("[data-admin-invoice-number]")
  const invDateEl = modal.querySelector("[data-admin-invoice-date]")
  const invStatusEl = modal.querySelector("[data-admin-invoice-status]")
  const tbodyEl = modal.querySelector("[data-admin-invoice-items-body]")
  const totalRevEl = modal.querySelector("[data-admin-invoice-total-revenue]")
  const totalCostEl = modal.querySelector("[data-admin-invoice-total-cost]")
  const totalProfitEl = modal.querySelector("[data-admin-invoice-total-profit]")
  const closeBtns = modal.querySelectorAll("[data-close-admin-invoice]")

  if (custNameEl) custNameEl.textContent = order.customerName || "Valued Customer"
  if (custAddrEl) custAddrEl.textContent = order.address || "N/A"
  if (custPhoneEl) custPhoneEl.textContent = order.contactNumber || "N/A"
  if (invNumEl) invNumEl.textContent = String(order.orderId)
  // Date shown on admin invoice = date the invoice is exported (today), not the order date
  if (invDateEl) invDateEl.textContent = formatInvoiceDate(new Date())
  if (invStatusEl) invStatusEl.textContent = formatOrderStatusLabel(order.status)

  if (tbodyEl) {
    if (!Array.isArray(order.items) || order.items.length === 0) {
      tbodyEl.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #6b7280; padding: 24px;">No products in this order (Inquiry / Future Order)</td></tr>`
    } else {
      tbodyEl.innerHTML = order.items.map(item => {
        const costStr = item.formattedCostPrice || (item.costPrice !== null && item.costPrice !== undefined ? formatOrderCurrency(item.costPrice) : "N/A")
        const profitStr = item.formattedLineProfit || (item.lineProfit !== null && item.lineProfit !== undefined ? formatOrderCurrency(item.lineProfit) : "N/A")
        const isProfitPositive = item.lineProfit !== null && item.lineProfit > 0

        return `
          <tr>
            <td style="font-weight: 700; color: #1e293b;">${escapeOrderHtml(item.plantName)}</td>
            <td>${item.quantity}</td>
            <td style="color: #64748b;">${costStr}</td>
            <td style="font-weight: 600;">${formatOrderCurrency(item.unitPrice)}</td>
            <td style="font-weight: 700;">${formatOrderCurrency(item.lineTotal)}</td>
            <td style="font-weight: 800; ${isProfitPositive ? 'color: #15803d;' : ''}">${profitStr}</td>
          </tr>
        `
      }).join("")
    }
  }

  const rev = Number(order.amount ?? order.totalAmount ?? 0)
  const cost = Number(order.totalCost ?? 0)
  const profit = Number(order.totalProfit ?? (rev - cost))

  let activeAdminInvoiceOrder = null
  let activeCustomerInvoiceOrder = null

  if (totalRevEl) totalRevEl.textContent = formatOrderCurrency(rev)
  if (totalCostEl) totalCostEl.textContent = formatOrderCurrency(cost)
  if (totalProfitEl) totalProfitEl.textContent = formatOrderCurrency(profit)

  const personnelBox = modal.querySelector("[data-admin-invoice-personnel-box]")
  const personnelVal = modal.querySelector("[data-admin-invoice-personnel]")
  const commBox = modal.querySelector("[data-admin-invoice-commission-box]")
  const commVal = modal.querySelector("[data-admin-invoice-commission]")

  if (order.personnelName) {
    if (personnelBox) personnelBox.removeAttribute("hidden")
    if (personnelVal) personnelVal.textContent = order.personnelName
    if (commBox) commBox.removeAttribute("hidden")
    if (commVal) commVal.textContent = formatOrderCurrency(Number(order.commissionAmount || 0))
  } else {
    if (personnelBox) personnelBox.setAttribute("hidden", "")
    if (commBox) commBox.setAttribute("hidden", "")
  }

  activeAdminInvoiceOrder = order

  const adminExportBtn = modal.querySelector('[data-export-invoice-png="admin"]')
  if (adminExportBtn && adminExportBtn.dataset.bound !== "true") {
    adminExportBtn.dataset.bound = "true"
    adminExportBtn.addEventListener("click", () => {
      const card = modal.querySelector(".admin-invoice-modal-card")
      if (card && activeAdminInvoiceOrder) {
        const fileName = buildInvoicePngFilename(activeAdminInvoiceOrder, "admin")
        exportInvoiceCardAsPng(card, fileName, adminExportBtn)
      }
    })
  }

  const closeModal = () => {
    modal.setAttribute("hidden", "")
  }

  closeBtns.forEach(btn => {
    btn.onclick = closeModal
  })

  modal.onclick = (e) => {
    if (e.target === modal) closeModal()
  }

  modal.removeAttribute("hidden")
}

function openInvoiceModal(order) {
  const modal = document.querySelector("[data-invoice-modal]")
  if (!modal) return

  const custNameEl = modal.querySelector("[data-invoice-customer-name]")
  const custAddrEl = modal.querySelector("[data-invoice-customer-address]")
  const custPhoneEl = modal.querySelector("[data-invoice-customer-phone]")
  const invNumEl = modal.querySelector("[data-invoice-number]")
  const invDateEl = modal.querySelector("[data-invoice-date]")
  const tbodyEl = modal.querySelector("[data-invoice-items-body]")
  const totalEl = modal.querySelector("[data-invoice-total-amount]")
  const closeBtn = modal.querySelector("[data-close-invoice]")

  if (custNameEl) custNameEl.textContent = order.customerName || "Valued Customer"
  if (custAddrEl) custAddrEl.textContent = order.address || "N/A"
  if (custPhoneEl) custPhoneEl.textContent = order.contactNumber || "N/A"
  if (invNumEl) invNumEl.textContent = String(order.orderId)
  // Date shown on customer invoice = date the invoice is exported (today), not the order date
  if (invDateEl) invDateEl.textContent = formatInvoiceDate(new Date())

  if (tbodyEl) {
    if (!Array.isArray(order.items) || order.items.length === 0) {
      tbodyEl.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #6b7280; padding: 24px;">No products chosen yet (Inquiry / Future Order)</td></tr>`
    } else {
      tbodyEl.innerHTML = order.items.map(item => `
        <tr>
          <td style="font-weight: 600; color: #1e293b;">${escapeOrderHtml(item.plantName)}</td>
          <td>${item.quantity}</td>
          <td>${formatOrderCurrency(item.unitPrice)}</td>
          <td style="font-weight: 700;">${formatOrderCurrency(item.lineTotal)}</td>
        </tr>
      `).join("")
    }
  }

  if (totalEl) {
    totalEl.textContent = formatOrderCurrency(order.amount || 0)
  }

  activeCustomerInvoiceOrder = order

  const custExportBtn = modal.querySelector('[data-export-invoice-png="customer"]')
  if (custExportBtn && custExportBtn.dataset.bound !== "true") {
    custExportBtn.dataset.bound = "true"
    custExportBtn.addEventListener("click", () => {
      const card = modal.querySelector(".invoice-modal-card")
      if (card && activeCustomerInvoiceOrder) {
        const fileName = buildInvoicePngFilename(activeCustomerInvoiceOrder, "customer")
        exportInvoiceCardAsPng(card, fileName, custExportBtn)
      }
    })
  }

  modal.removeAttribute("hidden")

  const closeCorner = modal.querySelector(".modal-close-corner-btn")
  if (closeCorner) {
    closeCorner.onclick = () => modal.setAttribute("hidden", "")
  }

  modal.onclick = (e) => {
    if (e.target === modal) modal.setAttribute("hidden", "")
  }
}

function getProvinceFromOrder(order) {
  let addr = String(order?.address || "").trim()
  if (!addr || addr.toLowerCase() === "n/a") {
    const cust = ordersPageState.customers?.find(c => c.customerId === order?.customerId)
    if (cust && cust.address && cust.address.toLowerCase() !== "n/a") {
      addr = cust.address.trim()
    }
  }
  return extractProvinceFromAddress(addr)
}

function extractProvinceFromAddress(address) {
  if (!address || address.trim().toLowerCase() === "n/a") {
    return "Camarines Sur"
  }

  const raw = address.trim()
  const lower = raw.toLowerCase()

  if (lower.includes("camarines sur") || lower.includes("cam sur") || lower.includes("cam. sur") || lower.includes("naga")) {
    return "Camarines Sur"
  }
  if (lower.includes("camarines norte") || lower.includes("cam norte") || lower.includes("daet")) {
    return "Camarines Norte"
  }
  if (lower.includes("albay") || lower.includes("legazpi") || lower.includes("guinobatan") || lower.includes("bacacay") || lower.includes("libon") || lower.includes("tabaco") || lower.includes("daraga")) {
    return "Albay"
  }
  if (lower.includes("sorsogon") || lower.includes("bulan") || lower.includes("gubat") || lower.includes("barcelona") || lower.includes("casiguran") || lower.includes("irosin")) {
    return "Sorsogon"
  }
  if (lower.includes("masbate") || lower.includes("cataingan")) {
    return "Masbate"
  }
  if (lower.includes("catanduanes") || lower.includes("virac")) {
    return "Catanduanes"
  }

  const otherProvinces = [
    "Metro Manila", "Manila", "Quezon City", "Batangas", "Cavite", "Laguna", "Rizal", 
    "Quezon", "Bulacan", "Pampanga", "Pangasinan", "Tarlac", "Nueva Ecija", "Bataan", 
    "Zambales", "Cebu", "Iloilo", "Bohol", "Davao", "Leyte", "Samar"
  ]
  for (const prov of otherProvinces) {
    if (lower.includes(prov.toLowerCase())) {
      return prov
    }
  }

  const cleanAddr = raw.replace(/\(.*?\)/g, "").trim()
  const parts = cleanAddr.split(",").map(p => p.trim()).filter(Boolean)
  if (parts.length >= 2) {
    return parts[parts.length - 1]
  }

  return parts[0] || "Camarines Sur"
}

function buildInvoicePngFilename(order, invoiceType) {
  const province = getProvinceFromOrder(order).replace(/[\/\\:*?"<>|]/g, "").trim()
  const custName = (order?.customerName || "Customer").replace(/[\/\\:*?"<>|]/g, "").trim()
  const typeStr = invoiceType === "admin" ? "AdminInvoice" : "CustomerInvoice"
  return `${province}-${typeStr}-${custName}.png`
}

async function exportInvoiceCardAsPng(cardElement, fileName, buttonElement) {
  if (!cardElement) return
  if (typeof html2canvas !== "function") {
    alert("html2canvas library is loading or not available.")
    return
  }

  const originalBtnText = buttonElement ? buttonElement.innerHTML : ""
  if (buttonElement) {
    buttonElement.disabled = true
    buttonElement.textContent = "Exporting..."
  }

  // Folio / Long Bond Paper standard dimensions: 8.5" x 13"
  // At standard 96 DPI: 816px width x 1248px height
  const FOLIO_WIDTH = 816
  const FOLIO_HEIGHT = 1248
  const PAGE_PADDING_TOP = 40
  const PAGE_PADDING_BOTTOM = 32
  const PAGE_PADDING_X = 44
  const FOOTER_HEIGHT = 32
  const MAX_CONTENT_HEIGHT = FOLIO_HEIGHT - PAGE_PADDING_TOP - PAGE_PADDING_BOTTOM - FOOTER_HEIGHT // ~1144px

  // Clone card to render complete invoice without scroll or viewport clipping
  const clone = cardElement.cloneNode(true)

  // Remove buttons and close icons in the clone
  const toRemove = clone.querySelectorAll("[data-html2canvas-ignore='true'], .modal-close-corner-btn, .invoice-footer-bar, .invoice-export-png-btn")
  toRemove.forEach(el => el.remove())

  // Create staging container off-screen to measure elements accurately
  const staging = document.createElement("div")
  staging.style.position = "fixed"
  staging.style.left = "-99999px"
  staging.style.top = "0"
  staging.style.width = `${FOLIO_WIDTH}px`
  staging.style.zIndex = "-9999"
  staging.style.background = "#ffffff"
  document.body.appendChild(staging)

  // Measure initial clone scrollHeight as required for full unclipped export
  staging.appendChild(clone)
  const fullScrollHeight = clone.scrollHeight
  staging.removeChild(clone)

  try {
    const isAdmin = cardElement.classList.contains("admin-invoice-modal-card") || !!cardElement.querySelector(".admin-invoice-table")
    const cardClass = isAdmin ? "admin-invoice-modal-card" : "invoice-modal-card"

    // Extract meta info for continuation headers if multi-page
    let customerName = "Valued Customer"
    let invoiceNumber = ""
    let invoiceDate = ""

    if (isAdmin) {
      customerName = cardElement.querySelector("[data-admin-invoice-customer-name]")?.textContent?.trim() || "Valued Customer"
      invoiceNumber = cardElement.querySelector("[data-admin-invoice-number]")?.textContent?.trim() || ""
      invoiceDate = cardElement.querySelector("[data-admin-invoice-date]")?.textContent?.trim() || ""
    } else {
      customerName = cardElement.querySelector("[data-invoice-customer-name]")?.textContent?.trim() || "Valued Customer"
      invoiceNumber = cardElement.querySelector("[data-invoice-number]")?.textContent?.trim() || ""
      invoiceDate = cardElement.querySelector("[data-invoice-date]")?.textContent?.trim() || ""
    }

    const topBar = clone.querySelector(".invoice-top-bar")
    const metaGrid = clone.querySelector(".invoice-meta-grid")
    const tableEl = clone.querySelector(isAdmin ? ".admin-invoice-table" : ".invoice-table")
    const theadEl = tableEl ? tableEl.querySelector("thead") : null
    const tbodyEl = tableEl ? tableEl.querySelector("tbody") : null
    const rowElements = tbodyEl ? Array.from(tbodyEl.querySelectorAll("tr")) : []
    const summarySection = clone.querySelector(isAdmin ? ".admin-profit-summary-box" : ".invoice-total-section")
    const bottomRule = clone.querySelector(".invoice-bottom-rule")

    const pages = []

    function createPageElement() {
      const page = document.createElement("div")
      page.className = `${cardClass} folio-export-page`
      page.style.position = "relative"
      page.style.width = `${FOLIO_WIDTH}px`
      page.style.minWidth = `${FOLIO_WIDTH}px`
      page.style.maxWidth = `${FOLIO_WIDTH}px`
      page.style.height = `${FOLIO_HEIGHT}px`
      page.style.minHeight = `${FOLIO_HEIGHT}px`
      page.style.maxHeight = `${FOLIO_HEIGHT}px`
      page.style.boxSizing = "border-box"
      page.style.padding = `${PAGE_PADDING_TOP}px ${PAGE_PADDING_X}px ${PAGE_PADDING_BOTTOM}px ${PAGE_PADDING_X}px`
      page.style.background = "#ffffff"
      page.style.color = "#1e293b"
      page.style.fontFamily = "Arial, Helvetica, sans-serif"
      page.style.display = "flex"
      page.style.flexDirection = "column"
      page.style.justifyContent = "space-between"
      page.style.overflow = "hidden"
      page.style.borderRadius = "0"
      page.style.boxShadow = "none"

      const contentWrapper = document.createElement("div")
      contentWrapper.className = "folio-page-content"
      contentWrapper.style.display = "flex"
      contentWrapper.style.flexDirection = "column"
      contentWrapper.style.width = "100%"
      contentWrapper.style.flex = "1"
      contentWrapper.style.minHeight = "0"
      contentWrapper.style.boxSizing = "border-box"

      const footer = document.createElement("div")
      footer.className = "folio-export-footer"
      footer.style.display = "flex"
      footer.style.justifyContent = "space-between"
      footer.style.alignItems = "center"
      footer.style.width = "100%"
      footer.style.height = `${FOOTER_HEIGHT - 8}px`
      footer.style.marginTop = "8px"
      footer.style.paddingTop = "6px"
      footer.style.borderTop = "1px solid #e2e8f0"
      footer.style.fontSize = "11px"
      footer.style.color = "#94a3b8"
      footer.style.fontWeight = "600"
      footer.style.boxSizing = "border-box"

      const footerLeft = document.createElement("span")
      footerLeft.textContent = "RootStock System • Leni's Nursery"
      const footerRight = document.createElement("span")
      footerRight.setAttribute("data-folio-page-indicator", "true")

      footer.appendChild(footerLeft)
      footer.appendChild(footerRight)

      page.appendChild(contentWrapper)
      page.appendChild(footer)

      staging.appendChild(page)

      return {
        pageElement: page,
        contentWrapper,
        footerRight,
        currentTable: null,
        currentTbody: null
      }
    }

    function createContinuationHeader(pageNum) {
      const headerBox = document.createElement("div")
      headerBox.className = "folio-continuation-header"
      headerBox.style.marginBottom = "14px"

      const topBarClone = document.createElement("div")
      topBarClone.className = "invoice-top-bar"
      topBarClone.style.marginBottom = "12px"
      topBarClone.style.paddingRight = "0"

      const rule = document.createElement("div")
      rule.className = "invoice-top-rule"
      topBarClone.appendChild(rule)

      const titleWrap = document.createElement("div")
      titleWrap.style.textAlign = "right"

      if (isAdmin) {
        const badge = document.createElement("div")
        badge.className = "admin-badge"
        badge.style.marginBottom = "4px"
        badge.textContent = "Admin Audit View"
        titleWrap.appendChild(badge)
      }

      const title = document.createElement("h2")
      title.className = "invoice-title"
      title.style.fontSize = "20px"
      title.innerHTML = `${isAdmin ? "ADMIN INVOICE" : "INVOICE"} <span style="font-size: 13px; font-weight: 700; color: #64748b;">(Page ${pageNum})</span>`
      titleWrap.appendChild(title)
      topBarClone.appendChild(titleWrap)
      headerBox.appendChild(topBarClone)

      const compactMeta = document.createElement("div")
      compactMeta.className = "folio-export-header-compact"
      compactMeta.style.display = "flex"
      compactMeta.style.justifyContent = "space-between"
      compactMeta.style.alignItems = "center"
      compactMeta.style.fontSize = "12.5px"
      compactMeta.style.color = "#475569"
      compactMeta.style.paddingBottom = "10px"
      compactMeta.style.borderBottom = "1px solid #e2e8f0"

      const metaLeft = document.createElement("span")
      metaLeft.innerHTML = `<strong>${isAdmin ? "CUSTOMER" : "ISSUED TO"}:</strong> ${customerName}`
      const metaRight = document.createElement("span")
      metaRight.innerHTML = `<strong>${isAdmin ? "ORDER NO" : "INVOICE NO"}:</strong> ${invoiceNumber} &nbsp;&bull;&nbsp; <strong>DATE:</strong> ${invoiceDate}`

      compactMeta.appendChild(metaLeft)
      compactMeta.appendChild(metaRight)
      headerBox.appendChild(compactMeta)

      return headerBox
    }

    function initTableOnPage(pageObj) {
      const newTable = document.createElement("table")
      newTable.className = tableEl ? tableEl.className : (isAdmin ? "admin-invoice-table" : "invoice-table")
      newTable.style.width = "100%"
      newTable.style.margin = "12px 0 16px 0"
      if (theadEl) {
        newTable.appendChild(theadEl.cloneNode(true))
      }
      const newTbody = document.createElement("tbody")
      newTable.appendChild(newTbody)
      pageObj.contentWrapper.appendChild(newTable)
      pageObj.currentTable = newTable
      pageObj.currentTbody = newTbody
      return newTable
    }

    // --- Start Building Page 1 ---
    let currentPageObj = createPageElement()
    pages.push(currentPageObj)

    if (topBar) {
      const topBarClone = topBar.cloneNode(true)
      topBarClone.style.paddingRight = "0"
      currentPageObj.contentWrapper.appendChild(topBarClone)
    }
    if (metaGrid) {
      currentPageObj.contentWrapper.appendChild(metaGrid.cloneNode(true))
    }

    initTableOnPage(currentPageObj)

    const rowsToProcess = rowElements.length > 0 ? rowElements : (tbodyEl ? Array.from(tbodyEl.children) : [])

    for (let i = 0; i < rowsToProcess.length; i++) {
      const row = rowsToProcess[i]
      const rowClone = row.cloneNode(true)

      currentPageObj.currentTbody.appendChild(rowClone)

      // If adding this row exceeds available height, paginate to next page
      if (currentPageObj.contentWrapper.scrollHeight > MAX_CONTENT_HEIGHT && currentPageObj.currentTbody.children.length > 1) {
        currentPageObj.currentTbody.removeChild(rowClone)

        currentPageObj = createPageElement()
        pages.push(currentPageObj)

        currentPageObj.contentWrapper.appendChild(createContinuationHeader(pages.length))
        initTableOnPage(currentPageObj)

        currentPageObj.currentTbody.appendChild(rowClone)
      }
    }

    // Append summary section and bottom rule
    if (summarySection || bottomRule) {
      const summaryWrapper = document.createElement("div")
      summaryWrapper.className = "folio-summary-wrapper"
      if (summarySection) summaryWrapper.appendChild(summarySection.cloneNode(true))
      if (bottomRule) summaryWrapper.appendChild(bottomRule.cloneNode(true))

      currentPageObj.contentWrapper.appendChild(summaryWrapper)

      // If summary causes overflow, move it to next page
      if (currentPageObj.contentWrapper.scrollHeight > MAX_CONTENT_HEIGHT) {
        currentPageObj.contentWrapper.removeChild(summaryWrapper)

        const prevPageObj = currentPageObj
        currentPageObj = createPageElement()
        pages.push(currentPageObj)

        currentPageObj.contentWrapper.appendChild(createContinuationHeader(pages.length))

        // Carry over last row if previous page had more than 1 row to prevent orphaned summary
        if (prevPageObj.currentTbody && prevPageObj.currentTbody.children.length > 1) {
          const lastRow = prevPageObj.currentTbody.lastElementChild
          if (lastRow) {
            prevPageObj.currentTbody.removeChild(lastRow)
            initTableOnPage(currentPageObj)
            currentPageObj.currentTbody.appendChild(lastRow)
          }
        }

        currentPageObj.contentWrapper.appendChild(summaryWrapper)
      }
    }

    // Set page indicator numbers across all pages
    const totalPages = pages.length
    pages.forEach((p, idx) => {
      p.footerRight.textContent = `Page ${idx + 1} of ${totalPages}`
    })

    // Ensure all internal containers in pages allow full rendering
    staging.querySelectorAll("*").forEach(el => {
      if (el instanceof HTMLElement) {
        el.style.maxHeight = "none"
        el.style.overflow = "visible"
      }
    })

    await new Promise(resolve => requestAnimationFrame(resolve))
    await new Promise(resolve => setTimeout(resolve, 60))

    const cleanBaseName = fileName.replace(/\.png$/i, "")

    for (let i = 0; i < pages.length; i++) {
      if (buttonElement && pages.length > 1) {
        buttonElement.textContent = `Exporting page ${i + 1}/${pages.length}...`
      }

      const canvas = await html2canvas(pages[i].pageElement, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: "#ffffff",
        width: FOLIO_WIDTH,
        height: FOLIO_HEIGHT,
        windowWidth: FOLIO_WIDTH,
        windowHeight: FOLIO_HEIGHT,
        scrollX: 0,
        scrollY: 0
      })

      const dataUrl = canvas.toDataURL("image/png")
      const link = document.createElement("a")
      const suffix = pages.length > 1 ? `_Page_${i + 1}` : ""
      link.download = `${cleanBaseName}${suffix}.png`
      link.href = dataUrl
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      if (pages.length > 1 && i < pages.length - 1) {
        await new Promise(r => setTimeout(r, 350))
      }
    }
  } catch (err) {
    console.error("Failed to export invoice PNG:", err)
    alert("Failed to export invoice image.")
  } finally {
    if (staging.parentNode) {
      staging.parentNode.removeChild(staging)
    }
    if (buttonElement) {
      buttonElement.disabled = false
      buttonElement.innerHTML = originalBtnText
    }
  }
}

async function loadActivePersonnel() {
  try {
    const res = await fetch(`${ROOTSTOCK_API_BASE}/api/personnel`, {
      credentials: "include"
    });
    if (!res.ok) return [];
    const json = await res.json();
    if (json.success && Array.isArray(json.data)) {
      return json.data.filter(p => (p.status || "").toLowerCase() === "active");
    }
  } catch {}
  return [];
}

function populatePersonnelSelect(selectElement, personnelList, selectedId = null) {
  if (!selectElement) return;
  selectElement.innerHTML = `<option value="">-- Select Personnel --</option>`;
  personnelList.forEach(p => {
    const opt = document.createElement("option");
    opt.value = String(p.personnelId);
    opt.textContent = `${p.fullName} (${p.contactNo || "No Contact"})`;
    if (selectedId && Number(selectedId) === Number(p.personnelId)) {
      opt.selected = true;
    }
    selectElement.appendChild(opt);
  });
}

function formatInvoiceDate(value) {
  if (!value || value === "N/A") return "N/A"
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return "N/A"
  const day = String(d.getDate()).padStart(2, "0")
  const month = String(d.getMonth() + 1).padStart(2, "0")
  const year = String(d.getFullYear()).slice(-2)
  return `${day} / ${month} / ${year}`
}

function initializeOrderBulkDelete(tableBody, feedbackElement) {
  const bulkBar = document.querySelector("[data-orders-bulk-bar]")
  const countSpan = document.querySelector("[data-orders-bulk-count]")
  const deleteBtn = document.querySelector("[data-orders-bulk-delete]") || bulkBar
  const deliverBatchBtn = document.querySelector("[data-orders-deliver-batch]")
  const clearBtn = document.querySelector("[data-orders-bulk-clear]")
  const masterCheck = document.querySelector("[data-select-all-orders]")
  const confirmModal = document.querySelector("[data-order-delete-confirm-modal]")
  const confirmMsg = document.querySelector("[data-order-delete-confirm-message]")
  const confirmProceedBtn = document.querySelector("[data-order-delete-confirm-proceed]")
  const confirmCancelBtn = document.querySelector("[data-order-delete-confirm-cancel]")

  // Batch Deliver Modal Elements
  const batchModal = document.querySelector("[data-batch-deliver-modal]")
  const batchCountEl = document.querySelector("[data-batch-orders-count]")
  const batchProfitEl = document.querySelector("[data-batch-total-profit]")
  const batchCommissionEl = document.querySelector("[data-batch-total-commission]")
  const batchListEl = document.querySelector("[data-batch-orders-list]")
  const batchPersonnelSelect = document.querySelector("[data-batch-personnel-select]")
  const batchCancelBtn = document.querySelector("[data-batch-deliver-cancel]")
  const batchProceedBtn = document.querySelector("[data-batch-deliver-proceed]")

  let lastCheckedCheckbox = null

  const updateBulkBar = () => {
    const count = ordersPageState.selectedOrderIds.size
    if (countSpan) countSpan.textContent = `${count} order${count === 1 ? "" : "s"} selected`
    if (bulkBar) {
      if (count > 0) {
        bulkBar.removeAttribute("hidden")
        bulkBar.classList.add("is-visible")
      } else {
        bulkBar.setAttribute("hidden", "")
        bulkBar.classList.remove("is-visible")
      }
    }
    // Deliver in Batch: visible when multiple orders are selected (count >= 2)
    if (deliverBatchBtn) {
      if (count >= 2) {
        deliverBatchBtn.removeAttribute("hidden")
        deliverBatchBtn.classList.add("is-visible")
      } else {
        deliverBatchBtn.setAttribute("hidden", "")
        deliverBatchBtn.classList.remove("is-visible")
      }
    }
    if (masterCheck instanceof HTMLInputElement) {
      const visible = getFilteredOrders()
      const allSelected = visible.length > 0 && visible.every(o => ordersPageState.selectedOrderIds.has(o.orderId))
      masterCheck.checked = allSelected
    }
  }

  ordersPageState.updateBulkBar = updateBulkBar;

  // Handle row click & Shift-click multi-selection
  tableBody.addEventListener("click", (e) => {
    const row = e.target.closest("tr")
    if (!row) return

    // Ignore clicks on buttons, selects, or links
    if (e.target.closest("button, select, a")) return

    const clickedCheckbox = e.target.closest("[data-order-select]")
    const checkbox = clickedCheckbox || row.querySelector("[data-order-select]")
    if (!(checkbox instanceof HTMLInputElement)) return

    // If clicked row (and not directly on the checkbox), toggle checkbox
    if (!clickedCheckbox) {
      checkbox.checked = !checkbox.checked
    }

    const allCheckboxes = Array.from(tableBody.querySelectorAll("[data-order-select]"))
    const targetState = checkbox.checked

    if (e.shiftKey && lastCheckedCheckbox && lastCheckedCheckbox !== checkbox && allCheckboxes.includes(lastCheckedCheckbox)) {
      const startIndex = allCheckboxes.indexOf(lastCheckedCheckbox)
      const endIndex = allCheckboxes.indexOf(checkbox)
      const [lower, upper] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex]

      for (let i = lower; i <= upper; i++) {
        const box = allCheckboxes[i]
        box.checked = targetState
        const id = Number(box.dataset.orderSelect)
        if (id) {
          if (targetState) {
            ordersPageState.selectedOrderIds.add(id)
          } else {
            ordersPageState.selectedOrderIds.delete(id)
          }
        }
      }
    } else {
      const id = Number(checkbox.dataset.orderSelect)
      if (id) {
        if (targetState) {
          ordersPageState.selectedOrderIds.add(id)
        } else {
          ordersPageState.selectedOrderIds.delete(id)
        }
      }
    }

    lastCheckedCheckbox = checkbox
    updateBulkBar()
  })

  if (masterCheck instanceof HTMLInputElement && masterCheck.dataset.bound !== "true") {
    masterCheck.dataset.bound = "true"
    masterCheck.addEventListener("change", () => {
      const visible = getFilteredOrders()
      if (masterCheck.checked) {
        visible.forEach(o => ordersPageState.selectedOrderIds.add(o.orderId))
      } else {
        visible.forEach(o => ordersPageState.selectedOrderIds.delete(o.orderId))
      }
      renderOrdersTable(tableBody, feedbackElement)
      updateBulkBar()
    })
  }

  if (clearBtn && clearBtn.dataset.bound !== "true") {
    clearBtn.dataset.bound = "true"
    clearBtn.addEventListener("click", () => {
      ordersPageState.selectedOrderIds.clear()
      renderOrdersTable(tableBody, feedbackElement)
      updateBulkBar()
    })
  }

  // Batch Deliver Click Handler
  if (deliverBatchBtn && deliverBatchBtn.dataset.bound !== "true") {
    deliverBatchBtn.dataset.bound = "true"
    deliverBatchBtn.addEventListener("click", async () => {
      const selectedIds = Array.from(ordersPageState.selectedOrderIds)
      if (selectedIds.length === 0) return

      const selectedOrders = ordersPageState.orders.filter(o => ordersPageState.selectedOrderIds.has(o.orderId))
      const totalProfit = selectedOrders.reduce((sum, o) => {
        const p = o.totalProfit !== undefined ? Number(o.totalProfit) : (Number(o.profit) || 0)
        return sum + p
      }, 0)
      const commission = Math.max(0, Math.round(totalProfit * 0.10 * 100) / 100)

      if (batchCountEl) batchCountEl.textContent = String(selectedOrders.length)
      if (batchProfitEl) batchProfitEl.textContent = formatOrderCurrency(totalProfit)
      if (batchCommissionEl) batchCommissionEl.textContent = formatOrderCurrency(commission)

      if (batchListEl) {
        let tableHtml = `<table>
          <thead>
            <tr>
              <th>ORDER #</th>
              <th>CUSTOMER</th>
              <th>AMOUNT</th>
              <th>PROFIT</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>`
        selectedOrders.forEach(o => {
          const ordProfit = o.totalProfit !== undefined ? Number(o.totalProfit) : (Number(o.profit) || 0)
          const isDelivered = (o.status || "").toLowerCase() === "delivered"
          tableHtml += `<tr>
            <td style="font-weight: 700;">#${formatOrderId(o.orderId)}</td>
            <td>${escapeOrderHtml(o.customerName || "Customer")}</td>
            <td>${formatOrderCurrency(o.amount || o.totalAmount || 0)}</td>
            <td style="color: #15803d; font-weight: 700;">${formatOrderCurrency(ordProfit)}</td>
            <td><span class="order-status-badge is-${(o.status || "will_order").replaceAll("_", "-")}">${formatOrderStatusLabel(o.status || "will_order")}</span>${isDelivered ? ' <span style="color:#b45309;font-size:11px;">(delivered)</span>' : ''}</td>
          </tr>`
        })
        tableHtml += `</tbody></table>`
        batchListEl.innerHTML = tableHtml
      }

      // Load personnel
      const personnelList = await loadActivePersonnel()
      populatePersonnelSelect(batchPersonnelSelect, personnelList)

      if (batchModal) batchModal.removeAttribute("hidden")
    })
  }

  if (batchCancelBtn && batchCancelBtn.dataset.bound !== "true") {
    batchCancelBtn.dataset.bound = "true"
    batchCancelBtn.addEventListener("click", () => {
      if (batchModal) batchModal.setAttribute("hidden", "")
    })
  }

  if (batchModal && batchModal.dataset.backdropBound !== "true") {
    batchModal.dataset.backdropBound = "true"
    batchModal.addEventListener("click", (e) => {
      if (e.target === batchModal) batchModal.setAttribute("hidden", "")
    })
  }

  if (batchProceedBtn && batchProceedBtn.dataset.bound !== "true") {
    batchProceedBtn.dataset.bound = "true"
    batchProceedBtn.addEventListener("click", async () => {
      const selectedIds = Array.from(ordersPageState.selectedOrderIds)
      if (selectedIds.length === 0) return

      const personnelId = Number(batchPersonnelSelect?.value)
      if (!personnelId) {
        alert("Please choose a delivery personnel to deliver this batch.")
        return
      }

      if (batchModal) batchModal.setAttribute("hidden", "")
      renderStatus(feedbackElement, `Delivering ${selectedIds.length} orders in batch...`, "")

      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/batch-deliver`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderIds: selectedIds, personnelId })
        })
        const result = await response.json()
        if (response.ok && result.success) {
          ordersPageState.selectedOrderIds.clear()
          updateBulkBar()
          renderStatus(feedbackElement, result.message || "Orders successfully delivered in batch!", "is-success")
          await loadOrdersData(tableBody, feedbackElement)
        } else {
          renderStatus(feedbackElement, result.message || "Failed to deliver orders in batch.", "is-error")
        }
      } catch {
        renderStatus(feedbackElement, "Unable to reach server to batch deliver orders.", "is-error")
      }
    })
  }

  const handleBulkDelete = () => {
    const count = ordersPageState.selectedOrderIds.size
    if (count === 0) return
    if (confirmMsg) {
      confirmMsg.textContent = `Are you sure you want to delete the ${count} selected order(s)? This action cannot be undone.`
    }
    if (confirmModal) confirmModal.removeAttribute("hidden")
  }

  if (deleteBtn && deleteBtn.dataset.bound !== "true") {
    deleteBtn.dataset.bound = "true"
    deleteBtn.addEventListener("click", handleBulkDelete)
  }
  if (bulkBar && bulkBar !== deleteBtn && bulkBar.dataset.bound !== "true") {
    bulkBar.dataset.bound = "true"
    bulkBar.addEventListener("click", handleBulkDelete)
  }

  if (confirmCancelBtn && confirmCancelBtn.dataset.bound !== "true") {
    confirmCancelBtn.dataset.bound = "true"
    confirmCancelBtn.addEventListener("click", () => {
      if (confirmModal) confirmModal.setAttribute("hidden", "")
    })
  }

  if (confirmProceedBtn && confirmProceedBtn.dataset.bound !== "true") {
    confirmProceedBtn.dataset.bound = "true"
    confirmProceedBtn.addEventListener("click", async () => {
      if (confirmModal) confirmModal.setAttribute("hidden", "")
      const ids = Array.from(ordersPageState.selectedOrderIds)
      if (ids.length === 0) return

      renderStatus(feedbackElement, `Deleting ${ids.length} order(s)...`, "")
      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders`, {
          method: "DELETE",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids })
        })
        const result = await response.json()
        if (response.ok && result.success) {
          ordersPageState.selectedOrderIds.clear()
          updateBulkBar()
          renderStatus(feedbackElement, result.message || "Order(s) deleted successfully.", "is-success")
          await loadOrdersData(tableBody, feedbackElement)
        } else {
          renderStatus(feedbackElement, result.message || "Failed to delete orders.", "is-error")
        }
      } catch {
        renderStatus(feedbackElement, "Unable to reach server to delete orders.", "is-error")
      }
    })
  }
}

function populateOrderCustomerOptions(customerSelect) {
  // customerSelect is now the hidden <input data-customer-id-hidden>
  // We populate the sibling <datalist> for the search text input
  const form = document.querySelector("[data-order-form]")
  const datalist = form?.querySelector("#order-customer-list")
  const searchInput = form?.querySelector("[data-customer-search-input]")

  if (datalist) {
    datalist.innerHTML = ordersPageState.customers.map((customer) => {
      const label = `${escapeOrderHtml(formatCustomerId(customer.customerId))} - ${escapeOrderHtml(customer.fullName)}`
      return `<option value="${label}" data-customer-id="${customer.customerId}"></option>`
    }).join("")
  }

  // Reset the visible text input when re-populating (create mode)
  if (customerSelect instanceof HTMLInputElement) {
    if (!customerSelect.value) {
      if (searchInput instanceof HTMLInputElement) searchInput.value = ""
    }
  }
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
  const noProductToggle = form.querySelector("[data-no-products-toggle]");
  const noChosenProduct = Boolean(noProductToggle && noProductToggle.checked);
  const naDateToggle = form.querySelector("[data-order-date-na]");
  const isDateNa = Boolean(naDateToggle && naDateToggle.checked);
  const rawDate = String(form.elements.dateOrdered ? form.elements.dateOrdered.value : "").trim();
  const dateOrdered = (isDateNa || !rawDate || rawDate.toLowerCase() === "n/a") ? "N/A" : rawDate;
  const discountInput = form.querySelector("[data-order-discount-input]") || form.elements.orderDiscount;
  const priceTypeSelect = form.querySelector("[data-order-price-type]") || form.elements.priceType;
  const discount = Math.max(0, parseFloat(discountInput ? discountInput.value : 0) || 0);
  const priceType = String(priceTypeSelect ? priceTypeSelect.value : "retail").trim();

  return {
    customerId: Number(form.elements.customerId.value),
    status: String(form.elements.status.value || "will_order").trim(),
    dateOrdered,
    discount,
    priceType,
    noChosenProduct,
    items: noChosenProduct ? [] : ordersPageState.posCart.map(item => ({
      plantId: item.plantId,
      quantity: item.quantity,
      unitPrice: item.price,
      costPrice: item.costPrice !== undefined ? item.costPrice : null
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

  const allowedStatuses = ["will_order", "for_meetup", "will_pickup", "waiting_delivery", "delivered"];
  if (!allowedStatuses.includes(payload.status)) {
    return {
      fieldName: "status",
      message: "Select a valid status."
    }
  }

  if (!payload.noChosenProduct) {
    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      return {
        fieldName: "items",
        message: "Add at least one product to the order or check 'No chosen product yet'."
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
  let status = String(order.status ?? order.Status ?? "will_order").trim().toLowerCase()
  if (status === "no_reply" || status === "pending") {
    status = "will_order"
  } else if (status === "to_be_delivered") {
    status = "waiting_delivery"
  }

  const profit = Number(order.profit !== undefined ? order.profit : (order.totalProfit ?? 0))

  const rawDate = order.dateOrdered ?? order.DateOrdered
  let dateOrdered = "N/A"
  if (rawDate && rawDate !== "N/A") {
    const d = rawDate instanceof Date ? rawDate : new Date(rawDate)
    if (!Number.isNaN(d.getTime())) {
      dateOrdered = d
    }
  }

  return {
    orderId: Number(order.orderId ?? order.OrderId ?? 0),
    status,
    amount: Number(order.amount ?? order.Amount ?? 0),
    discount: Number(order.discount ?? order.order_discount ?? 0),
    priceType: String(order.priceType ?? order.price_type ?? "retail"),
    profit,
    totalProfit: Number(order.totalProfit !== undefined ? order.totalProfit : profit),
    customerId: Number(order.customerId ?? order.CustomerId ?? 0),
    customerName: String(order.customerName ?? order.CustomerName ?? "").trim() || "N/A",
    address: String(order.address ?? order.Address ?? "").trim() || "N/A",
    contactNumber: String(order.contactNumber ?? order.ContactNumber ?? "").trim() || "N/A",
    dateOrdered,
    items: []
  }
}

function normalizeOrderDetail(order) {
  const normalized = normalizeOrder(order)

  return {
    ...normalized,
    totalAmount: Number(order.totalAmount ?? order.amount ?? 0),
    totalCost: Number(order.totalCost ?? 0),
    totalProfit: Number(order.totalProfit ?? 0),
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
    costPrice: item.costPrice !== undefined ? item.costPrice : null,
    formattedCostPrice: item.formattedCostPrice || null,
    quantity: Number(item.quantity ?? item.Quantity ?? 0),
    lineTotal: Number(item.lineTotal ?? item.LineTotal ?? 0),
    unitProfit: item.unitProfit !== undefined ? item.unitProfit : null,
    lineProfit: item.lineProfit !== undefined ? item.lineProfit : null,
    formattedLineProfit: item.formattedLineProfit || null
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
    costPrice: product.costPrice !== undefined ? Number(product.costPrice) : null,
    pickupPrice: product.pickupPrice !== undefined ? Number(product.pickupPrice) : null,
    resellerPrice: product.resellerPrice !== undefined ? Number(product.resellerPrice) : null,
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
    case "will_order":
    case "no_reply":
    case "pending":
      return "WILL ORDER"
    case "for_meetup":
      return "FOR MEETUP"
    case "will_pickup":
      return "WILL PICKUP"
    case "waiting_delivery":
    case "to_be_delivered":
      return "WAITING FOR DELIVERY"
    case "delivered":
      return "DELIVERED"
    default:
      return String(status || "").replace(/_/g, " ").toUpperCase()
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
  if (!value || value === "N/A") {
    return "N/A"
  }
  const dateValue = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(dateValue.getTime())) {
    return "N/A"
  }

  const month = String(dateValue.getMonth() + 1).padStart(2, "0")
  const day = String(dateValue.getDate()).padStart(2, "0")
  const year = String(dateValue.getFullYear()).slice(-2)
  return `${month}/${day}/${year}`
}

function formatOrderExportDate(value) {
  if (!value || value === "N/A") {
    return "N/A"
  }
  const dateValue = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(dateValue.getTime())) {
    return "N/A"
  }

  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric"
  }).format(dateValue)
}

function formatOrderInputDate(value) {
  if (!value || value === "N/A") {
    return ""
  }
  const dateValue = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(dateValue.getTime())) {
    return ""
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

function setOrderActionBusy(button, isBusy, busyLabel = "Loading...") {
  if (!(button instanceof HTMLButtonElement)) {
    return
  }

  if (isBusy) {
    if (!button.dataset.originalLabel) {
      button.dataset.originalLabel = button.textContent.trim()
    }
    button.disabled = true
    button.textContent = busyLabel
  } else {
    button.disabled = false
    button.textContent = button.dataset.originalLabel || "View"
    delete button.dataset.originalLabel
  }
}

function escapeOrderHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

/* ==========================================================================
   Order Creation Choice & List-Based Order Modals
   ========================================================================== */

let orderChoiceCallbacks = {
  onChooseStandard: null,
  onChooseList: null
}

function openOrderChoiceModal(callbacks = {}) {
  const modal = document.querySelector("[data-order-choice-modal]")
  orderChoiceCallbacks = callbacks
  if (!modal) {
    if (typeof callbacks.onChooseStandard === "function") {
      callbacks.onChooseStandard()
    }
    return
  }
  modal.removeAttribute("hidden")
}

function closeOrderChoiceModal() {
  const modal = document.querySelector("[data-order-choice-modal]")
  if (modal) {
    modal.setAttribute("hidden", "")
  }
}

function initializeOrderChoiceModal() {
  const modal = document.querySelector("[data-order-choice-modal]")
  if (!modal || modal.dataset.bound === "true") return
  modal.dataset.bound = "true"

  const closeBtns = modal.querySelectorAll("[data-close-order-choice]")
  closeBtns.forEach((btn) => {
    btn.addEventListener("click", closeOrderChoiceModal)
  })

  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      closeOrderChoiceModal()
    }
  })

  const standardCard = modal.querySelector('[data-choose-order-type="standard"]')
  const listCard = modal.querySelector('[data-choose-order-type="list"]')

  if (standardCard) {
    const handleStandard = () => {
      closeOrderChoiceModal()
      if (typeof orderChoiceCallbacks.onChooseStandard === "function") {
        orderChoiceCallbacks.onChooseStandard()
      }
    }
    standardCard.addEventListener("click", handleStandard)
    standardCard.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        handleStandard()
      }
    })
  }

  if (listCard) {
    const handleList = () => {
      closeOrderChoiceModal()
      if (typeof orderChoiceCallbacks.onChooseList === "function") {
        orderChoiceCallbacks.onChooseList()
      }
    }
    listCard.addEventListener("click", handleList)
    listCard.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        handleList()
      }
    })
  }
}

function initializeListOrderModal(currentUser, tableBody, feedbackElement) {
  const modal = document.querySelector("[data-list-order-modal]")
  if (!modal || modal.dataset.bound === "true") return
  modal.dataset.bound = "true"

  const closeBtns = modal.querySelectorAll("[data-close-list-order-modal]")
  const customerInput = modal.querySelector("[data-list-customer-input]")
  const customerSuggestions = modal.querySelector("[data-list-customer-suggestions]")
  const customerStatusBadge = modal.querySelector("[data-list-customer-status-badge]")
  const itemsInput = modal.querySelector("[data-list-items-input]")
  const plantSuggestions = modal.querySelector("[data-list-plant-suggestions]")
  const tabHint = modal.querySelector("[data-list-tab-hint]")
  const tabHintPlant = modal.querySelector("[data-list-tab-hint-plant]")
  const validationBox = modal.querySelector("[data-list-validation-box]")
  const statusSelect = modal.querySelector("[data-list-order-status]")
  const tierSelect = modal.querySelector("[data-list-order-tier]")
  const dateInput = modal.querySelector("[data-list-order-date]")
  const dateNaCheckbox = modal.querySelector("[data-list-order-date-na]")
  const discountInput = modal.querySelector("[data-list-order-discount]")
  const previewTbody = modal.querySelector("[data-list-preview-tbody]")
  const itemsCounter = modal.querySelector("[data-list-items-counter]")
  const totalElement = modal.querySelector("[data-list-order-total]")
  const submitButton = modal.querySelector("[data-list-order-submit]")
  const submitLabel = modal.querySelector("[data-list-order-submit-label]")
  const feedbackStatus = modal.querySelector("[data-list-order-feedback]")

  let verifiedCustomer = null
  let currentParsedItems = []
  let activePlantSuggestions = []
  let activePlantSuggestionIndex = 0
  let activeCustomerSuggestions = []
  let activeCustomerSuggestionIndex = 0

  const openListModal = () => {
    resetModal()
    modal.removeAttribute("hidden")
    window.setTimeout(() => {
      customerInput?.focus()
    }, 60)
  }
  ordersPageState.openListOrderModal = openListModal

  const closeListModal = () => {
    modal.setAttribute("hidden", "")
    hideCustomerSuggestions()
    hidePlantSuggestions()
  }

  const resetModal = () => {
    verifiedCustomer = null
    currentParsedItems = []
    activePlantSuggestions = []
    activeCustomerSuggestions = []
    activePlantSuggestionIndex = 0
    activeCustomerSuggestionIndex = 0

    if (customerInput) customerInput.value = ""
    if (customerStatusBadge) {
      customerStatusBadge.className = "list-customer-status-badge"
      customerStatusBadge.textContent = "Type customer name first to verify registration."
    }
    if (itemsInput) itemsInput.value = ""
    if (statusSelect) statusSelect.value = "will_order"
    if (tierSelect) tierSelect.value = "retail"
    if (dateInput) {
      dateInput.value = getTodayDateValue()
      dateInput.disabled = false
    }
    if (dateNaCheckbox) dateNaCheckbox.checked = false
    if (discountInput) discountInput.value = "0"
    if (feedbackStatus) renderStatus(feedbackStatus, "", "")

    hideCustomerSuggestions()
    hidePlantSuggestions()
    hideTabHint()
    updateListOrderState()
  }

  closeBtns.forEach((btn) => {
    btn.onclick = closeListModal
  })

  modal.onclick = (e) => {
    if (e.target === modal) closeListModal()
  }

  // --- Customer Suggestions & Validation ---
  function renderCustomerSuggestions() {
    if (!customerSuggestions) return
    if (activeCustomerSuggestions.length === 0) {
      hideCustomerSuggestions()
      return
    }
    customerSuggestions.innerHTML = activeCustomerSuggestions.map((cust, idx) => `
      <div class="list-suggestion-item ${idx === activeCustomerSuggestionIndex ? "is-active" : ""}" data-customer-idx="${idx}">
        <span class="list-suggestion-item-main">${escapeOrderHtml(cust.fullName)}</span>
        <span class="list-suggestion-item-sub">
          <span>#${formatCustomerId(cust.customerId)}</span>
          ${cust.contactNumber ? `<span>• ${escapeOrderHtml(cust.contactNumber)}</span>` : ""}
        </span>
      </div>
    `).join("")

    customerSuggestions.removeAttribute("hidden")

    customerSuggestions.querySelectorAll(".list-suggestion-item").forEach((el) => {
      el.onmousedown = (e) => {
        e.preventDefault()
        const idx = Number(el.dataset.customerIdx)
        if (activeCustomerSuggestions[idx]) {
          selectCustomer(activeCustomerSuggestions[idx])
          itemsInput?.focus()
        }
      }
    })
  }

  function hideCustomerSuggestions() {
    if (customerSuggestions) {
      customerSuggestions.setAttribute("hidden", "")
      customerSuggestions.innerHTML = ""
    }
    activeCustomerSuggestions = []
    activeCustomerSuggestionIndex = 0
  }

  function selectCustomer(cust) {
    verifiedCustomer = cust
    if (customerInput) customerInput.value = cust.fullName
    if (customerStatusBadge) {
      customerStatusBadge.className = "list-customer-status-badge is-verified"
      customerStatusBadge.innerHTML = `✓ Verified: <strong>${escapeOrderHtml(cust.fullName)}</strong> (ID #${formatCustomerId(cust.customerId)})${cust.contactNumber ? ` • ${escapeOrderHtml(cust.contactNumber)}` : ""}`
    }
    hideCustomerSuggestions()
    updateListOrderState()
  }

  if (customerInput) {
    customerInput.addEventListener("input", () => {
      const query = customerInput.value.trim()
      if (!query) {
        verifiedCustomer = null
        hideCustomerSuggestions()
        if (customerStatusBadge) {
          customerStatusBadge.className = "list-customer-status-badge"
          customerStatusBadge.textContent = "Type customer name first to verify registration."
        }
        updateListOrderState()
        return
      }

      const qLower = query.toLowerCase()
      const matches = ordersPageState.customers.filter((c) =>
        c.fullName.toLowerCase().includes(qLower)
      )

      const exact = ordersPageState.customers.find((c) =>
        c.fullName.toLowerCase() === qLower
      )

      if (exact) {
        verifiedCustomer = exact
        if (customerStatusBadge) {
          customerStatusBadge.className = "list-customer-status-badge is-verified"
          customerStatusBadge.innerHTML = `✓ Verified: <strong>${escapeOrderHtml(exact.fullName)}</strong> (ID #${formatCustomerId(exact.customerId)})${exact.contactNumber ? ` • ${escapeOrderHtml(exact.contactNumber)}` : ""}`
        }
      } else {
        verifiedCustomer = null
        if (customerStatusBadge) {
          customerStatusBadge.className = "list-customer-status-badge is-error"
          customerStatusBadge.innerHTML = `❌ Customer <strong>"${escapeOrderHtml(query)}"</strong> does not exist in database. Register customer first.`
        }
      }

      if (matches.length > 0 && (!exact || matches.length > 1)) {
        activeCustomerSuggestions = matches.slice(0, 6)
        activeCustomerSuggestionIndex = 0
        renderCustomerSuggestions()
      } else {
        hideCustomerSuggestions()
      }

      updateListOrderState()
    })

    customerInput.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        if (activeCustomerSuggestions.length > 0) {
          e.preventDefault()
          selectCustomer(activeCustomerSuggestions[activeCustomerSuggestionIndex] || activeCustomerSuggestions[0])
          itemsInput?.focus()
          return
        }
      }

      if (e.key === "ArrowDown" && activeCustomerSuggestions.length > 0) {
        e.preventDefault()
        activeCustomerSuggestionIndex = (activeCustomerSuggestionIndex + 1) % activeCustomerSuggestions.length
        renderCustomerSuggestions()
        return
      }

      if (e.key === "ArrowUp" && activeCustomerSuggestions.length > 0) {
        e.preventDefault()
        activeCustomerSuggestionIndex = (activeCustomerSuggestionIndex - 1 + activeCustomerSuggestions.length) % activeCustomerSuggestions.length
        renderCustomerSuggestions()
        return
      }

      if (e.key === "Enter") {
        if (activeCustomerSuggestions.length > 0) {
          e.preventDefault()
          selectCustomer(activeCustomerSuggestions[activeCustomerSuggestionIndex] || activeCustomerSuggestions[0])
          itemsInput?.focus()
          return
        }
      }

      if (e.key === "Escape") {
        hideCustomerSuggestions()
        return
      }
    })
  }

  // --- Plant Suggestions & Format Autocomplete ---
  function renderPlantSuggestions() {
    if (!plantSuggestions) return
    if (activePlantSuggestions.length === 0) {
      hidePlantSuggestions()
      return
    }

    const tier = tierSelect?.value || "retail"
    plantSuggestions.innerHTML = activePlantSuggestions.map((plant, idx) => {
      const price = getPlantPriceForTier(plant, tier)
      const isOut = Number(plant.stockQuantity) <= 0
      return `
        <div class="list-suggestion-item ${idx === activePlantSuggestionIndex ? "is-active" : ""}" data-plant-idx="${idx}">
          <span class="list-suggestion-item-main">${escapeOrderHtml(plant.plantName)}</span>
          <span class="list-suggestion-item-sub">
            <span style="font-weight: 700; color: #075b3e;">PHP ${price.toFixed(2)}</span>
            <span style="${isOut ? "color: #ef4444; font-weight:700;" : "color: #15803d;"}">
              ${isOut ? "Out of stock" : `${plant.stockQuantity} in stock`}
            </span>
            <span class="list-tab-hint-key" style="margin-left: 4px;">Tab</span>
          </span>
        </div>
      `
    }).join("")

    plantSuggestions.removeAttribute("hidden")

    plantSuggestions.querySelectorAll(".list-suggestion-item").forEach((el) => {
      el.onmousedown = (e) => {
        e.preventDefault()
        const idx = Number(el.dataset.plantIdx)
        if (activePlantSuggestions[idx]) {
          applyPlantSuggestion(activePlantSuggestions[idx])
          itemsInput?.focus()
        }
      }
    })
  }

  function hidePlantSuggestions() {
    if (plantSuggestions) {
      plantSuggestions.setAttribute("hidden", "")
      plantSuggestions.innerHTML = ""
    }
    activePlantSuggestions = []
    activePlantSuggestionIndex = 0
  }

  function showTabHint(plantName) {
    if (!tabHint || !tabHintPlant) return
    tabHintPlant.textContent = plantName
    tabHint.removeAttribute("hidden")
  }

  function hideTabHint() {
    if (!tabHint) return
    tabHint.setAttribute("hidden", "")
  }

  function detectPlantTyping() {
    if (!itemsInput) return
    const cursorPos = itemsInput.selectionStart
    const textBefore = itemsInput.value.slice(0, cursorPos)
    const linesBefore = textBefore.split("\n")
    const currentLine = linesBefore[linesBefore.length - 1]

    if (!currentLine.includes("-")) {
      const query = currentLine.trim().toLowerCase()
      if (query.length > 0) {
        const matches = ordersPageState.products.filter((p) =>
          p.plantName.toLowerCase().includes(query)
        )
        matches.sort((a, b) => {
          const aStart = a.plantName.toLowerCase().startsWith(query)
          const bStart = b.plantName.toLowerCase().startsWith(query)
          if (aStart && !bStart) return -1
          if (!aStart && bStart) return 1
          return a.plantName.localeCompare(b.plantName)
        })

        if (matches.length > 0) {
          activePlantSuggestions = matches.slice(0, 6)
          activePlantSuggestionIndex = 0
          renderPlantSuggestions()
          showTabHint(activePlantSuggestions[0].plantName)
          return
        }
      }
    }

    hidePlantSuggestions()
    hideTabHint()
  }

  function applyPlantSuggestion(plant) {
    if (!itemsInput) return
    const text = itemsInput.value
    const cursorPos = itemsInput.selectionStart
    const lineStart = text.lastIndexOf("\n", cursorPos - 1) + 1
    const lineEnd = text.indexOf("\n", cursorPos)
    const fullLine = lineEnd === -1 ? text.slice(lineStart) : text.slice(lineStart, lineEnd)

    let newLine
    let newCursorPos

    if (fullLine.includes("-")) {
      const dashIdx = fullLine.indexOf("-")
      const rest = fullLine.slice(dashIdx)
      newLine = plant.plantName + " " + rest.trimStart()
      newCursorPos = lineStart + newLine.length
    } else {
      newLine = plant.plantName + " - "
      newCursorPos = lineStart + newLine.length
    }

    const before = text.slice(0, lineStart)
    const after = lineEnd === -1 ? "" : text.slice(lineEnd)
    itemsInput.value = before + newLine + after
    itemsInput.selectionStart = itemsInput.selectionEnd = newCursorPos

    hidePlantSuggestions()
    hideTabHint()
    updateListOrderState()
  }

  if (itemsInput) {
    itemsInput.addEventListener("input", () => {
      detectPlantTyping()
      updateListOrderState()
    })

    itemsInput.addEventListener("click", () => {
      detectPlantTyping()
    })

    itemsInput.addEventListener("keyup", (e) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
        detectPlantTyping()
      }
    })

    itemsInput.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        if (activePlantSuggestions.length > 0) {
          e.preventDefault()
          applyPlantSuggestion(activePlantSuggestions[activePlantSuggestionIndex] || activePlantSuggestions[0])
          return
        }
      }

      if (e.key === "ArrowDown" && activePlantSuggestions.length > 0) {
        e.preventDefault()
        activePlantSuggestionIndex = (activePlantSuggestionIndex + 1) % activePlantSuggestions.length
        renderPlantSuggestions()
        showTabHint(activePlantSuggestions[activePlantSuggestionIndex].plantName)
        return
      }

      if (e.key === "ArrowUp" && activePlantSuggestions.length > 0) {
        e.preventDefault()
        activePlantSuggestionIndex = (activePlantSuggestionIndex - 1 + activePlantSuggestions.length) % activePlantSuggestions.length
        renderPlantSuggestions()
        showTabHint(activePlantSuggestions[activePlantSuggestionIndex].plantName)
        return
      }

      if (e.key === "Escape") {
        hidePlantSuggestions()
        hideTabHint()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        if (submitButton && !submitButton.disabled) {
          e.preventDefault()
          submitButton.click()
        }
      }
    })
  }

  function updateListOrderState() {
    if (!itemsInput) return
    const rawText = itemsInput.value
    const lines = rawText.split("\n")

    const errors = []
    const parsedItems = []

    // If first line might be a customer identifier pasted in
    if (lines.length > 0 && lines[0].trim() && !lines[0].includes("-")) {
      const firstLineText = lines[0].trim()
      const cleaned = firstLineText.replace(/^customer\s*:\s*/i, "").trim()
      const foundCust = ordersPageState.customers.find((c) => c.fullName.toLowerCase() === cleaned.toLowerCase())
      if (foundCust && (!verifiedCustomer || customerInput.value.trim().toLowerCase() !== foundCust.fullName.toLowerCase())) {
        selectCustomer(foundCust)
      }
    }

    lines.forEach((rawLine, index) => {
      const lineNum = index + 1
      const trimmed = rawLine.trim()
      if (!trimmed) return

      // If first line matched customer, skip parsing as item
      if (index === 0 && !trimmed.includes("-")) {
        const cleaned = trimmed.replace(/^customer\s*:\s*/i, "").trim()
        const foundCust = ordersPageState.customers.find((c) => c.fullName.toLowerCase() === cleaned.toLowerCase())
        if (foundCust) return
      }

      if (!trimmed.includes("-")) {
        errors.push({
          lineNum,
          message: `Line ${lineNum}: Format must be "plant_name - quantity". Missing '-' separator.`
        })
        return
      }

      const dashIdx = trimmed.indexOf("-")
      const plantNameStr = trimmed.slice(0, dashIdx).trim()
      const qtyStr = trimmed.slice(dashIdx + 1).trim()

      if (!plantNameStr) {
        errors.push({
          lineNum,
          message: `Line ${lineNum}: Missing plant name before '-'.`
        })
        return
      }

      const matchedProduct = ordersPageState.products.find((p) =>
        p.plantName.toLowerCase() === plantNameStr.toLowerCase()
      )

      if (!matchedProduct) {
        errors.push({
          lineNum,
          message: `Line ${lineNum}: Plant "${plantNameStr}" does not exist in the database.`
        })
        return
      }

      if (!qtyStr) {
        errors.push({
          lineNum,
          message: `Line ${lineNum}: Missing quantity for "${matchedProduct.plantName}". Format: plant_name - quantity`
        })
        return
      }

      const qty = parseInt(qtyStr, 10)
      if (isNaN(qty) || qty <= 0 || !/^\d+$/.test(qtyStr)) {
        errors.push({
          lineNum,
          message: `Line ${lineNum}: Quantity for "${matchedProduct.plantName}" must be a whole number greater than 0.`
        })
        return
      }

      parsedItems.push({
        product: matchedProduct,
        quantity: qty,
        lineNum
      })
    })

    // Aggregate items by plantId
    const aggregatedMap = new Map()
    parsedItems.forEach((item) => {
      const pid = item.product.plantId
      if (aggregatedMap.has(pid)) {
        aggregatedMap.get(pid).quantity += item.quantity
      } else {
        aggregatedMap.set(pid, { ...item })
      }
    })
    const aggregatedItems = Array.from(aggregatedMap.values())
    currentParsedItems = aggregatedItems

    // Render validation box
    if (validationBox) {
      if (errors.length > 0) {
        validationBox.removeAttribute("hidden")
        validationBox.innerHTML = errors.map((err) => `
          <div>⚠️ ${escapeOrderHtml(err.message)}</div>
        `).join("")
      } else {
        validationBox.setAttribute("hidden", "")
        validationBox.innerHTML = ""
      }
    }

    // Render preview table
    const selectedTier = tierSelect?.value || "retail"
    let subtotal = 0

    if (previewTbody) {
      if (aggregatedItems.length === 0) {
        previewTbody.innerHTML = `
          <tr>
            <td colspan="4" class="list-table-empty">No items entered yet. Type items on the left to see live preview.</td>
          </tr>
        `
        if (itemsCounter) itemsCounter.textContent = "0 items"
      } else {
        if (itemsCounter) {
          itemsCounter.textContent = `${aggregatedItems.reduce((acc, i) => acc + i.quantity, 0)} items (${aggregatedItems.length} plants)`
        }
        previewTbody.innerHTML = aggregatedItems.map((item) => {
          const unitPrice = getPlantPriceForTier(item.product, selectedTier)
          const lineTotal = unitPrice * item.quantity
          subtotal += lineTotal
          const isZeroStock = Number(item.product.stockQuantity) <= 0
          const stockBadge = isZeroStock
            ? `<span style="color:#ef4444; font-size:11px; font-weight:700;">(Out of stock)</span>`
            : `<span style="color:#15803d; font-size:11px;">(${item.product.stockQuantity} in stock)</span>`

          return `
            <tr>
              <td>
                <strong>${escapeOrderHtml(item.product.plantName)}</strong><br>
                ${stockBadge}
              </td>
              <td style="text-align: center; font-weight: 700;">${item.quantity}</td>
              <td style="text-align: right;">PHP ${unitPrice.toFixed(2)}</td>
              <td style="text-align: right; font-weight: 700;">PHP ${lineTotal.toFixed(2)}</td>
            </tr>
          `
        }).join("")
      }
    }

    // Compute total
    const discountVal = Math.max(0, parseFloat(discountInput?.value) || 0)
    const total = Math.max(0, subtotal - discountVal)
    if (totalElement) {
      totalElement.textContent = `PHP ${total.toFixed(2)}`
    }

    // Enable/disable submit button
    const canSubmit = (
      verifiedCustomer !== null &&
      errors.length === 0 &&
      aggregatedItems.length > 0 &&
      ordersPageState.canManageOrders
    )

    if (submitButton) {
      submitButton.disabled = !canSubmit
      if (!verifiedCustomer) {
        submitButton.title = "Please enter an existing customer first."
      } else if (errors.length > 0) {
        submitButton.title = "Please correct all formatting and non-existing plant errors."
      } else if (aggregatedItems.length === 0) {
        submitButton.title = "Please enter at least one plant item."
      } else {
        submitButton.removeAttribute("title")
      }
    }
  }

  // Tier, discount, date listeners
  if (tierSelect) {
    tierSelect.addEventListener("change", () => {
      detectPlantTyping()
      updateListOrderState()
    })
  }

  if (discountInput) {
    discountInput.addEventListener("input", updateListOrderState)
  }

  if (dateNaCheckbox) {
    dateNaCheckbox.addEventListener("change", () => {
      if (dateInput) {
        dateInput.disabled = dateNaCheckbox.checked
      }
    })
  }

  // Click outside to dismiss menus
  document.addEventListener("click", (e) => {
    if (!modal || modal.hasAttribute("hidden")) return
    if (!customerInput?.contains(e.target) && !customerSuggestions?.contains(e.target)) {
      hideCustomerSuggestions()
    }
    if (!itemsInput?.contains(e.target) && !plantSuggestions?.contains(e.target)) {
      hidePlantSuggestions()
      hideTabHint()
    }
  })

  // Global Escape key handling
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (plantSuggestions && !plantSuggestions.hasAttribute("hidden")) {
        hidePlantSuggestions()
        hideTabHint()
        return
      }
      if (customerSuggestions && !customerSuggestions.hasAttribute("hidden")) {
        hideCustomerSuggestions()
        return
      }
      if (modal && !modal.hasAttribute("hidden")) {
        closeListModal()
        return
      }
    }
  })

  // Submit list order
  if (submitButton) {
    submitButton.addEventListener("click", async () => {
      if (submitButton.disabled || !verifiedCustomer || currentParsedItems.length === 0) return

      const selectedTier = tierSelect?.value || "retail"
      const isDateNa = Boolean(dateNaCheckbox && dateNaCheckbox.checked)
      const rawDate = dateInput?.value || ""
      const dateOrdered = (isDateNa || !rawDate) ? "N/A" : rawDate
      const discount = Math.max(0, parseFloat(discountInput?.value) || 0)
      const status = statusSelect?.value || "will_order"

      // Check 0-stock plants for nursery confirmation
      const zeroStockItems = currentParsedItems.filter((item) => Number(item.product.stockQuantity) <= 0)
      if (zeroStockItems.length > 0 && !modal.dataset.nurseryConfirmed) {
        const nurseryModal = document.querySelector("[data-nursery-confirm-modal]")
        const zeroList = document.querySelector("[data-nursery-zero-stock-list]")
        const proceedBtn = document.querySelector("[data-nursery-confirm-proceed]")
        const cancelBtn = document.querySelector("[data-nursery-confirm-cancel]")

        if (nurseryModal && zeroList && proceedBtn && cancelBtn) {
          zeroList.innerHTML = zeroStockItems.map((i) => `
            <li><strong>${escapeOrderHtml(i.product.plantName)}</strong> (Qty: ${i.quantity})</li>
          `).join("")
          nurseryModal.removeAttribute("hidden")

          proceedBtn.onclick = () => {
            nurseryModal.setAttribute("hidden", "")
            modal.dataset.nurseryConfirmed = "true"
            submitButton.click()
          }

          cancelBtn.onclick = () => {
            nurseryModal.setAttribute("hidden", "")
            delete modal.dataset.nurseryConfirmed
          }
          return
        }
      }

      delete modal.dataset.nurseryConfirmed

      const payload = {
        customerId: verifiedCustomer.customerId,
        status,
        dateOrdered,
        discount,
        priceType: selectedTier,
        noChosenProduct: false,
        items: currentParsedItems.map((item) => ({
          plantId: item.product.plantId,
          quantity: item.quantity,
          unitPrice: getPlantPriceForTier(item.product, selectedTier),
          costPrice: item.product.costPrice !== undefined ? item.product.costPrice : null
        }))
      }

      submitButton.disabled = true
      if (submitLabel) submitLabel.textContent = "Creating..."
      renderStatus(feedbackStatus, "", "")

      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders`, {
          method: "POST",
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
            feedbackStatus,
            result.message || "Unable to create order.",
            "is-error"
          )
          return
        }

        if (payload.customerId) {
          try {
            await fetch(`${ROOTSTOCK_API_BASE}/api/customers/${payload.customerId}/lead-status`, {
              method: "PUT",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ leadStatus: "converted" })
            })
          } catch {}
        }

        await loadOrdersData(tableBody, feedbackElement)
        renderStatus(
          feedbackStatus,
          result.message || "Order created successfully.",
          "is-success"
        )

        if (feedbackElement) {
          renderStatus(
            feedbackElement,
            result.message || "Order created successfully from list.",
            "is-success"
          )
        }

        window.setTimeout(() => {
          closeListModal()
        }, 500)
      } catch {
        renderStatus(
          feedbackStatus,
          "An unexpected error occurred while trying to create the order.",
          "is-error"
        )
      } finally {
        submitButton.disabled = false
        if (submitLabel) submitLabel.textContent = "Create Order"
      }
    })
  }
}

