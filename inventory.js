const inventoryPageState = {
  products: [],
  query: "",
  canManageInventory: false,
  sortRules: [],
  selectedPlantIds: new Set()
};

document.addEventListener("DOMContentLoaded", () => {
  const currentUser = typeof getStoredUser === "function" ? getStoredUser() : null;
  inventoryPageState.canManageInventory = canManageInventoryRecords(currentUser);
  initializeInventoryPage(currentUser);
  void refreshInventoryPageUser(currentUser);
});

async function initializeInventoryPage(currentUser) {
  const tableBody = document.querySelector("[data-inventory-table-body]");
  const feedbackElement = document.querySelector("[data-inventory-feedback]");
  const searchInput = document.querySelector("[data-inventory-search]");

  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  inventoryPageState.products = [];
  inventoryPageState.query = searchInput instanceof HTMLInputElement ? searchInput.value.trim() : "";

  if (searchInput instanceof HTMLInputElement && searchInput.dataset.bound !== "true") {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", () => {
      // Filter locally so the table responds instantly without another API round-trip.
      inventoryPageState.query = searchInput.value.trim();
      renderInventoryTable(tableBody, feedbackElement);
    });
  }

  const thead = document.querySelector(".users-table thead");
  if (thead && window.RootStockTableSort) {
    window.RootStockTableSort.bindHeaderClicks(thead, inventoryPageState.sortRules, () => {
      renderInventoryTable(tableBody, feedbackElement);
    });
  }

  initializeAddProductModal(currentUser, tableBody, feedbackElement);
  initializeInventoryBulkDelete(tableBody, feedbackElement);
  bindInventoryTableActions(tableBody, feedbackElement);
  await loadInventoryData(tableBody, feedbackElement);
}

function initializeAddProductModal(currentUser, tableBody, feedbackElement) {
  const modal = document.querySelector("[data-add-product-modal]");
  const form = document.querySelector("[data-add-product-form]");
  const openButton = document.querySelector("[data-open-add-product]");
  const closeButtons = document.querySelectorAll("[data-close-add-product]");
  const statusElement = document.getElementById("add-product-status");
  const pageStatusElement = document.querySelector("[data-inventory-feedback]");
  const submitButton = form?.querySelector('button[type="submit"]');
  const submitLabel = form?.querySelector("[data-add-product-submit-label]");
  const titleElement = document.querySelector("[data-product-modal-title]");
  const modalState = {
    mode: "create",
    plantId: null
  };

  inventoryPageState.canManageInventory = canManageInventoryRecords(currentUser);
  modal?.setAttribute("hidden", "");

  if (!(form instanceof HTMLFormElement)) {
    return;
  }

  const trackedInputs = Array.from(form.querySelectorAll("input[name]"));
  if (form.dataset.statusInputsBound !== "true") {
    form.dataset.statusInputsBound = "true";
    trackedInputs.forEach((input) => {
      input.addEventListener("input", () => {
        // Clear stale validation feedback as soon as the user starts correcting the form.
        renderStatus(statusElement, "", "");
      });
    });
  }

  const configureCreateMode = () => {
    modalState.mode = "create";
    modalState.plantId = null;
    form.reset();
    renderStatus(statusElement, "", "");

    if (form.elements.costPrice instanceof HTMLInputElement) {
      form.elements.costPrice.value = "";
    }

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Add Product";
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Create Product";
    }
  };

  const configureEditMode = (plant) => {
    modalState.mode = "edit";
    modalState.plantId = plant.plantId;
    form.reset();
    renderStatus(statusElement, "", "");

    if (form.elements.plantName instanceof HTMLInputElement) {
      form.elements.plantName.value = plant.plantName !== 'N/A' ? plant.plantName : '';
    }

    if (form.elements.classificationName instanceof HTMLInputElement) {
      form.elements.classificationName.value = plant.classificationName !== 'N/A' ? plant.classificationName : '';
    }

    if (form.elements.price instanceof HTMLInputElement) {
      form.elements.price.value = Number(plant.price).toFixed(2);
    }

    if (form.elements.costPrice instanceof HTMLInputElement) {
      form.elements.costPrice.value = (plant.costPrice !== 'N/A' && plant.costPrice !== null && plant.costPrice !== undefined) ? Number(plant.costPrice).toFixed(2) : "";
    }

    if (form.elements.stockQuantity instanceof HTMLInputElement) {
      form.elements.stockQuantity.value = String(plant.stockQuantity);
    }

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Edit Product";
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Save Changes";
    }
  };

  const openModal = () => {
    renderStatus(pageStatusElement, "", "");
    modal?.removeAttribute("hidden");
    document.body.classList.add("modal-open");
    form.elements.plantName?.focus();
  };

  const closeModal = () => {
    configureCreateMode();
    modal?.setAttribute("hidden", "");
    document.body.classList.remove("modal-open");
  };

  configureCreateMode();

  if (openButton instanceof HTMLButtonElement && openButton.dataset.bound !== "true") {
    openButton.dataset.bound = "true";
    openButton.addEventListener("click", () => {
      configureCreateMode();
      openModal();
    });
  }

  closeButtons.forEach((button) => {
    if (button instanceof HTMLButtonElement && button.dataset.bound !== "true") {
      button.dataset.bound = "true";
      button.addEventListener("click", closeModal);
    }
  });

  if (modal instanceof HTMLElement && modal.dataset.bound !== "true") {
    modal.dataset.bound = "true";
    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        closeModal();
      }
    });
  }

  if (document.body.dataset.inventoryModalEscapeBound !== "true") {
    document.body.dataset.inventoryModalEscapeBound = "true";
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && modal && !modal.hasAttribute("hidden")) {
        closeModal();
      }
    });
  }

  if (form.dataset.submitBound === "true") {
    return;
  }

  form.dataset.submitBound = "true";
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    renderStatus(statusElement, "", "");

    const payload = getInventoryProductPayload(form);
    const validationError = validateInventoryProductPayload(payload, modalState.mode === "edit" ? modalState.plantId : null);

    if (validationError) {
      focusField(form, validationError.fieldName);
      renderStatus(statusElement, validationError.message, "is-error");
      return;
    }

    const originalButtonLabel = submitLabel instanceof HTMLElement ? submitLabel.textContent : "";

    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = true;
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = modalState.mode === "edit" ? "Saving..." : "Creating...";
    }

    try {
      const endpoint = modalState.mode === "edit"
        ? `${ROOTSTOCK_API_BASE}/api/inventory/${modalState.plantId}`
        : `${ROOTSTOCK_API_BASE}/api/inventory`;
      const method = modalState.mode === "edit" ? "PUT" : "POST";
      const response = await fetch(endpoint, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const result = typeof readJsonResponse === "function"
        ? await readJsonResponse(response, "The server returned an unreadable response.")
        : await response.json();

      if (response.status === 401) {
        handleSignedOutState();
        return;
      }

      if (!response.ok) {
        if (response.status === 403) {
          renderStatus(
            pageStatusElement,
            result.message || `You do not have permission to ${modalState.mode === "edit" ? "edit" : "add"} products.`,
            "is-error"
          );
        }

        renderStatus(
          statusElement,
          result.message || `Unable to ${modalState.mode === "edit" ? "update" : "add"} product.`,
          "is-error"
        );
        return;
      }

      if (result?.data) {
        if (modalState.mode === "edit") {
          replaceInventoryProduct(result.data);
        } else {
          // Prepend new products so the freshly created record is visible immediately.
          inventoryPageState.products = [result.data, ...inventoryPageState.products];
        }
      }

      renderInventoryTable(tableBody, feedbackElement);
      renderStatus(
        statusElement,
        result.message || (modalState.mode === "edit" ? "Product updated successfully." : "Product added successfully."),
        "is-success"
      );

      window.setTimeout(() => {
        closeModal();
      }, 500);
    } catch {
      renderStatus(
        statusElement,
        "Unable to reach the C# API. Start RootStock.Api and try again.",
        "is-error"
      );
    } finally {
      if (submitButton instanceof HTMLButtonElement) {
        submitButton.disabled = false;
      }

      if (submitLabel instanceof HTMLElement) {
        submitLabel.textContent = originalButtonLabel || "Create Product";
      }
    }
  });

  form.openInventoryEditModal = (plant) => {
    if (!inventoryPageState.canManageInventory) {
      return;
    }

    configureEditMode(plant);
    openModal();
  };
}

function bindInventoryTableActions(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement) || tableBody.dataset.boundInventoryActions === "true") {
    return;
  }

  tableBody.dataset.boundInventoryActions = "true";
  tableBody.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const actionButton = event.target.closest("[data-inventory-action]");

    if (!(actionButton instanceof HTMLButtonElement)) {
      return;
    }

    if (actionButton.dataset.inventoryAction !== "edit") {
      return;
    }

    if (!inventoryPageState.canManageInventory) {
      renderStatus(feedbackElement, "You do not have permission to edit products.", "is-error");
      return;
    }

    const plantId = Number(actionButton.dataset.plantId || 0);
    const plant = inventoryPageState.products.find((item) => getInventoryPlantId(item) === plantId);
    const form = document.querySelector("[data-add-product-form]");

    if (!plant || !(form instanceof HTMLFormElement) || typeof form.openInventoryEditModal !== "function") {
      return;
    }

    renderStatus(feedbackElement, "", "");
    // Normalize before editing so table data and modal data follow the same shape.
    form.openInventoryEditModal(normalizeInventoryProduct(plant));
  });
}

async function refreshInventoryPageUser(storedUser) {
  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/profile/me`, {
      method: "GET",
      credentials: "include"
    });

    const result = typeof readJsonResponse === "function"
      ? await readJsonResponse(response, "Unable to load your profile.")
      : await response.json();

    if (response.status === 401) {
      handleSignedOutState();
      return;
    }

    if (!response.ok || !result?.data) {
      return;
    }

    const currentUser = typeof mergeUserData === "function"
      ? mergeUserData(storedUser, result.data)
      : { ...(storedUser || {}), ...result.data };

    inventoryPageState.canManageInventory = canManageInventoryRecords(currentUser);

    if (typeof applyRoleVisibility === "function") {
      applyRoleVisibility(currentUser);
    }

    if (typeof applyHomeLink === "function") {
      applyHomeLink(currentUser);
    }

    if (typeof populateUserChrome === "function") {
      populateUserChrome(currentUser);
    }

    const tableBody = document.querySelector("[data-inventory-table-body]");
    const feedbackElement = document.querySelector("[data-inventory-feedback]");
    initializeAddProductModal(currentUser, tableBody, feedbackElement);
  } catch {
    // Keep the page usable with locally stored auth state when profile refresh is unavailable.
  }
}

async function loadInventoryData(tableBody, feedbackElement) {
  renderInventoryLoadingState(tableBody);

  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/inventory`, {
      method: "GET",
      credentials: "include"
    });

    const result = typeof readJsonResponse === "function"
      ? await readJsonResponse(response, "Unable to load inventory.")
      : await response.json();

    if (response.status === 401) {
      handleSignedOutState();
      return;
    }

    if (!response.ok || !Array.isArray(result.data)) {
      renderStatus(
        feedbackElement,
        result.message || "Failed to load inventory.",
        "is-error"
      );
      tableBody.innerHTML = '<tr><td colspan="8">Unable to load inventory.</td></tr>';
      return;
    }

    inventoryPageState.products = result.data.map((plant, index) => {
      const p = normalizeInventoryProduct(plant);
      const catIdx = index + 1;
      return {
        ...p,
        catalogIndex: catIdx,
        catalogNumber: `#${String(catIdx).padStart(3, "0")}`
      };
    });
    renderStatus(feedbackElement, "", "");
    renderInventoryTable(tableBody, feedbackElement);
  } catch {
    renderStatus(
      feedbackElement,
      "Unable to reach the C# API. Start RootStock.Api and try again.",
      "is-error"
    );
    tableBody.innerHTML = '<tr><td colspan="8">Unable to reach the API.</td></tr>';
  }
}

function renderInventoryLoadingState(tableBody) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  tableBody.innerHTML = '<tr><td colspan="8">Loading inventory...</td></tr>';
}

function renderInventoryTable(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  if (window.RootStockTableSort) {
    window.RootStockTableSort.updateHeaderUI(".users-table thead", inventoryPageState.sortRules);
  }

  const countBadge = document.querySelector("[data-inventory-count]");
  const totalListed = inventoryPageState.products.length;

  const filteredProducts = getFilteredInventoryProducts();

  if (countBadge instanceof HTMLElement) {
    if (filteredProducts.length === totalListed) {
      countBadge.textContent = `${totalListed} Listed Plant${totalListed === 1 ? '' : 's'}`;
    } else {
      countBadge.textContent = `${filteredProducts.length} of ${totalListed} Plants`;
    }
  }

  if (inventoryPageState.products.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="8">No products found.</td></tr>';
    return;
  }

  if (filteredProducts.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="8">No products match your search.</td></tr>';
    return;
  }

  renderStatus(feedbackElement, "", "");
  tableBody.innerHTML = filteredProducts
    .map((plant, index) => buildInventoryRowMarkup(plant, index))
    .join("");

  inventoryPageState.updateBulkBar?.();
}

function getFilteredInventoryProducts() {
  const normalizedQuery = inventoryPageState.query.trim().toLowerCase();

  let list = inventoryPageState.products;
  if (normalizedQuery) {
    list = list.filter((plant) => {
      const name = typeof plant.plantName === "string" ? plant.plantName.toLowerCase() : "";
      const classification = typeof plant.classificationName === "string"
        ? plant.classificationName.toLowerCase()
        : "";
      const price = Number.isFinite(Number(plant.price)) ? String(plant.price) : "";
      const costPrice = plant.costPrice !== "N/A" ? String(plant.costPrice) : "n/a";
      const stockQuantity = Number.isFinite(Number(plant.stockQuantity)) ? String(plant.stockQuantity) : "";
      const catalogNum = String(plant.catalogNumber || "").toLowerCase();

      return name.includes(normalizedQuery)
        || classification.includes(normalizedQuery)
        || price.includes(normalizedQuery)
        || costPrice.includes(normalizedQuery)
        || stockQuantity.includes(normalizedQuery)
        || catalogNum.includes(normalizedQuery);
    });
  }

  if (window.RootStockTableSort && inventoryPageState.sortRules.length > 0) {
    const extractors = {
      catalogNumber: (p) => p.catalogIndex || p.plantId,
      plantName: (p) => p.plantName || "",
      classificationName: (p) => p.classificationName || "",
      price: (p) => Number(p.price) || 0,
      costPrice: (p) => (typeof p.costPrice === "number" ? p.costPrice : -1),
      stockQuantity: (p) => Number(p.stockQuantity) || 0
    };
    return window.RootStockTableSort.sortList(list, inventoryPageState.sortRules, extractors);
  }

  return list;
}

function buildInventoryRowMarkup(plant, index) {
  const normalizedPlant = normalizeInventoryProduct(plant);
  const plantName = escapeHtml(String(normalizedPlant.plantName || "N/A"));
  const classificationName = escapeHtml(String(normalizedPlant.classificationName || "N/A"));
  const price = formatInventoryPrice(normalizedPlant.price);
  const costPrice = formatInventoryCostPrice(normalizedPlant.costPrice);
  const stockQuantity = escapeHtml(String(normalizedPlant.stockQuantity ?? "0"));
  const productNum = plant.catalogNumber || `#${String(index + 1).padStart(3, "0")}`;
  const isChecked = inventoryPageState.selectedPlantIds.has(normalizedPlant.plantId) ? "checked" : "";

  return `
    <tr>
      <td><input type="checkbox" aria-label="Select product ${plantName}" data-inventory-select="${normalizedPlant.plantId}" ${isChecked}></td>
      <td style="font-weight: 700; color: #1e5631; font-family: monospace; font-size: 0.95rem;">${productNum}</td>
      <td style="font-weight: 700;">${plantName}</td>
      <td>${classificationName}</td>
      <td>${price}</td>
      <td>${costPrice}</td>
      <td>${stockQuantity}</td>
      <td><button class="user-action-button" type="button" data-inventory-action="edit" data-plant-id="${normalizedPlant.plantId}">Edit</button></td>
    </tr>
  `;
}

function getInventoryProductPayload(form) {
  const rawCost = form.elements.costPrice ? form.elements.costPrice.value.trim() : "";
  const costPrice = (rawCost !== "" && !isNaN(Number(rawCost))) ? Number(rawCost) : "N/A";
  const rawPrice = form.elements.price ? form.elements.price.value.trim() : "";
  const rawStock = form.elements.stockQuantity ? form.elements.stockQuantity.value.trim() : "";

  return {
    plantName: (form.elements.plantName.value || "").trim() || "N/A",
    classificationName: (form.elements.classificationName ? form.elements.classificationName.value.trim() : "") || "N/A",
    price: (rawPrice !== "" && !isNaN(Number(rawPrice))) ? Number(rawPrice) : 0,
    costPrice,
    stockQuantity: (rawStock !== "" && !isNaN(Number(rawStock))) ? Number(rawStock) : 0
  };
}

function validateInventoryProductPayload(payload, currentPlantId = null) {
  if (!payload.plantName || payload.plantName === "N/A") {
    return {
      fieldName: "plantName",
      message: "Enter a product name."
    };
  }

  const trimmedName = (payload.plantName || "").trim().toLowerCase();
  if (trimmedName && trimmedName !== "n/a") {
    const isDuplicate = inventoryPageState.products.some((p) => {
      if (currentPlantId && p.plantId === currentPlantId) return false;
      return (p.plantName || "").trim().toLowerCase() === trimmedName;
    });
    if (isDuplicate) {
      return {
        fieldName: "plantName",
        message: `A product named "${payload.plantName}" already exists.`
      };
    }
  }

  if (payload.plantName.length > 45) {
    return {
      fieldName: "plantName",
      message: "Product name must be 45 characters or fewer."
    };
  }

  if (payload.classificationName && payload.classificationName.length > 45) {
    return {
      fieldName: "classificationName",
      message: "Classification must be 45 characters or fewer."
    };
  }

  if (!Number.isFinite(payload.price) || payload.price < 0) {
    return {
      fieldName: "price",
      message: "Enter a valid price that is 0 or greater."
    };
  }

  if (payload.costPrice !== "N/A" && (!Number.isFinite(payload.costPrice) || payload.costPrice < 0)) {
    return {
      fieldName: "costPrice",
      message: "Cost price must be 0 or greater, or left blank for N/A."
    };
  }

  if (!Number.isInteger(payload.stockQuantity) || payload.stockQuantity < 0) {
    return {
      fieldName: "stockQuantity",
      message: "Enter a whole number for available quantity."
    };
  }

  return null;
}

function formatInventoryPrice(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return "PHP 0";
  }

  const hasDecimal = Math.abs(numericValue % 1) > Number.EPSILON;
  return `PHP ${numericValue.toFixed(hasDecimal ? 2 : 0)}`;
}

function formatInventoryCostPrice(value) {
  if (value === "N/A" || value === null || value === undefined || value === "") {
    return "N/A";
  }
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return "N/A";
  }
  const hasDecimal = Math.abs(numericValue % 1) > Number.EPSILON;
  return `PHP ${numericValue.toFixed(hasDecimal ? 2 : 0)}`;
}

function replaceInventoryProduct(nextPlant) {
  const normalizedNextPlant = normalizeInventoryProduct(nextPlant);
  inventoryPageState.products = inventoryPageState.products.map((item) => {
    return getInventoryPlantId(item) === normalizedNextPlant.plantId ? normalizedNextPlant : item;
  });
}

function normalizeInventoryProduct(plant) {
  let cost = plant.costPrice ?? plant.CostPrice ?? plant.plant_CostPrice;
  if (cost !== null && cost !== undefined && cost !== "" && cost !== "N/A" && !isNaN(Number(cost))) {
    cost = Number(cost);
  } else {
    cost = "N/A";
  }

  return {
    plantId: getInventoryPlantId(plant),
    plantName: String(plant.plantName ?? plant.PlantName ?? "N/A").trim() || "N/A",
    classificationName: String(plant.classificationName ?? plant.ClassificationName ?? "N/A").trim() || "N/A",
    price: Number(plant.price ?? plant.Price ?? 0),
    costPrice: cost,
    stockQuantity: Number(plant.stockQuantity ?? plant.StockQuantity ?? 0)
  };
}

function getInventoryPlantId(plant) {
  return Number(plant.plantId ?? plant.PlantId ?? 0);
}

function canManageInventoryRecords(currentUser) {
  return true;
}

function escapeHtml(unsafe) {
  if (typeof unsafe !== "string") {
    return unsafe;
  }

  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function initializeInventoryBulkDelete(tableBody, feedbackElement) {
  const bulkBar = document.querySelector("[data-inventory-bulk-bar]");
  const countSpan = document.querySelector("[data-inventory-bulk-count]");
  const deleteBtn = document.querySelector("[data-inventory-bulk-delete]") || bulkBar;
  const clearBtn = document.querySelector("[data-inventory-bulk-clear]");
  const masterCheck = document.querySelector("[data-select-all-inventory]");
  const confirmModal = document.querySelector("[data-inventory-delete-confirm-modal]");
  const confirmMsg = document.querySelector("[data-inventory-delete-confirm-message]");
  const confirmProceedBtn = document.querySelector("[data-inventory-delete-confirm-proceed]");
  const confirmCancelBtn = document.querySelector("[data-inventory-delete-confirm-cancel]");

  const updateBulkBar = () => {
    const count = inventoryPageState.selectedPlantIds.size;
    if (countSpan) countSpan.textContent = `${count} product${count === 1 ? "" : "s"} selected`;
    if (bulkBar) {
      if (count > 0) {
        bulkBar.removeAttribute("hidden");
        bulkBar.classList.add("is-visible");
      } else {
        bulkBar.setAttribute("hidden", "");
        bulkBar.classList.remove("is-visible");
      }
    }
    if (masterCheck instanceof HTMLInputElement) {
      const visible = getFilteredInventoryProducts();
      const allSelected = visible.length > 0 && visible.every(p => inventoryPageState.selectedPlantIds.has(p.plantId));
      masterCheck.checked = allSelected;
    }
  };

  inventoryPageState.updateBulkBar = updateBulkBar;

  let lastCheckedCheckbox = null;

  // Allow clicking row or checkbox with Shift key support for range selection
  tableBody.addEventListener("click", (e) => {
    const row = e.target.closest("tr");
    if (!row) return;

    // Ignore clicks on buttons, selects, or links
    if (e.target.closest("button, select, a")) return;

    const clickedCheckbox = e.target.closest("[data-inventory-select]");
    const checkbox = clickedCheckbox || row.querySelector("[data-inventory-select]");
    if (!(checkbox instanceof HTMLInputElement)) return;

    // If clicked row (and not directly on the checkbox), toggle checkbox
    if (!clickedCheckbox) {
      checkbox.checked = !checkbox.checked;
    }

    const allCheckboxes = Array.from(tableBody.querySelectorAll("[data-inventory-select]"));
    const targetState = checkbox.checked;

    if (e.shiftKey && lastCheckedCheckbox && lastCheckedCheckbox !== checkbox && allCheckboxes.includes(lastCheckedCheckbox)) {
      const startIndex = allCheckboxes.indexOf(lastCheckedCheckbox);
      const endIndex = allCheckboxes.indexOf(checkbox);
      const [lower, upper] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];

      for (let i = lower; i <= upper; i++) {
        const box = allCheckboxes[i];
        box.checked = targetState;
        const id = Number(box.dataset.inventorySelect);
        if (id) {
          if (targetState) {
            inventoryPageState.selectedPlantIds.add(id);
          } else {
            inventoryPageState.selectedPlantIds.delete(id);
          }
        }
      }
    } else {
      const id = Number(checkbox.dataset.inventorySelect);
      if (id) {
        if (targetState) {
          inventoryPageState.selectedPlantIds.add(id);
        } else {
          inventoryPageState.selectedPlantIds.delete(id);
        }
      }
    }

    lastCheckedCheckbox = checkbox;
    updateBulkBar();
  });

  if (masterCheck instanceof HTMLInputElement && masterCheck.dataset.bound !== "true") {
    masterCheck.dataset.bound = "true";
    masterCheck.addEventListener("change", () => {
      const visible = getFilteredInventoryProducts();
      if (masterCheck.checked) {
        visible.forEach(p => inventoryPageState.selectedPlantIds.add(p.plantId));
      } else {
        visible.forEach(p => inventoryPageState.selectedPlantIds.delete(p.plantId));
      }
      renderInventoryTable(tableBody, feedbackElement);
      updateBulkBar();
    });
  }

  if (clearBtn && clearBtn.dataset.bound !== "true") {
    clearBtn.dataset.bound = "true";
    clearBtn.addEventListener("click", () => {
      inventoryPageState.selectedPlantIds.clear();
      renderInventoryTable(tableBody, feedbackElement);
      updateBulkBar();
    });
  }

  const handleBulkDelete = () => {
    const count = inventoryPageState.selectedPlantIds.size;
    if (count === 0) return;
    if (confirmMsg) {
      confirmMsg.textContent = `Are you sure you want to delete the ${count} selected product(s)? Any order references will also be removed. This action cannot be undone.`;
    }
    if (confirmModal) confirmModal.removeAttribute("hidden");
  };

  if (deleteBtn && deleteBtn.dataset.bound !== "true") {
    deleteBtn.dataset.bound = "true";
    deleteBtn.addEventListener("click", handleBulkDelete);
  }
  if (bulkBar && bulkBar !== deleteBtn && bulkBar.dataset.bound !== "true") {
    bulkBar.dataset.bound = "true";
    bulkBar.addEventListener("click", handleBulkDelete);
  }

  if (confirmCancelBtn && confirmCancelBtn.dataset.bound !== "true") {
    confirmCancelBtn.dataset.bound = "true";
    confirmCancelBtn.addEventListener("click", () => {
      if (confirmModal) confirmModal.setAttribute("hidden", "");
    });
  }

  if (confirmProceedBtn && confirmProceedBtn.dataset.bound !== "true") {
    confirmProceedBtn.dataset.bound = "true";
    confirmProceedBtn.addEventListener("click", async () => {
      const idsToDelete = Array.from(inventoryPageState.selectedPlantIds);
      if (idsToDelete.length === 0) {
        if (confirmModal) confirmModal.setAttribute("hidden", "");
        return;
      }

      confirmProceedBtn.disabled = true;
      confirmProceedBtn.textContent = "Deleting...";

      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/inventory`, {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            ...(typeof getAuthHeaders === "function" ? getAuthHeaders() : {})
          },
          body: JSON.stringify({ ids: idsToDelete })
        });

        const result = typeof readJsonResponse === "function"
          ? await readJsonResponse(response, "Unable to delete products.")
          : await response.json();

        if (response.status === 401) {
          handleSignedOutState();
          return;
        }

        if (!response.ok) {
          renderStatus(feedbackElement, result.message || "Failed to delete products.", "is-error");
        } else {
          inventoryPageState.products = inventoryPageState.products.filter(p => !inventoryPageState.selectedPlantIds.has(p.plantId));
          // Recalculate catalog numbers
          inventoryPageState.products.forEach((p, idx) => {
            const catIdx = idx + 1;
            p.catalogIndex = catIdx;
            p.catalogNumber = `#${String(catIdx).padStart(3, "0")}`;
          });
          inventoryPageState.selectedPlantIds.clear();
          renderInventoryTable(tableBody, feedbackElement);
          updateBulkBar();
          renderStatus(feedbackElement, result.message || "Selected products deleted successfully.", "is-success");
        }
      } catch (err) {
        renderStatus(feedbackElement, "Error deleting products.", "is-error");
      } finally {
        confirmProceedBtn.disabled = false;
        confirmProceedBtn.textContent = "Delete";
        if (confirmModal) confirmModal.setAttribute("hidden", "");
      }
    });
  }
}

