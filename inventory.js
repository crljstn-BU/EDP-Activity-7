const inventoryPageState = {
  products: [],
  query: "",
  canManageInventory: false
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

  initializeAddProductModal(currentUser, tableBody, feedbackElement);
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
      form.elements.plantName.value = plant.plantName;
    }

    if (form.elements.classificationName instanceof HTMLInputElement) {
      form.elements.classificationName.value = plant.classificationName;
    }

    if (form.elements.price instanceof HTMLInputElement) {
      form.elements.price.value = Number(plant.price).toFixed(2);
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
    const validationError = validateInventoryProductPayload(payload);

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
      tableBody.innerHTML = '<tr><td colspan="6">Unable to load inventory.</td></tr>';
      return;
    }

    inventoryPageState.products = result.data.sort((a, b) => getInventoryPlantId(b) - getInventoryPlantId(a));
    renderStatus(feedbackElement, "", "");
    renderInventoryTable(tableBody, feedbackElement);
  } catch {
    renderStatus(
      feedbackElement,
      "Unable to reach the C# API. Start RootStock.Api and try again.",
      "is-error"
    );
    tableBody.innerHTML = '<tr><td colspan="6">Unable to reach the API.</td></tr>';
  }
}

function renderInventoryLoadingState(tableBody) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  tableBody.innerHTML = '<tr><td colspan="6">Loading inventory...</td></tr>';
}

function renderInventoryTable(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  const filteredProducts = getFilteredInventoryProducts();

  if (inventoryPageState.products.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="6">No products found.</td></tr>';
    return;
  }

  if (filteredProducts.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="6">No products match your search.</td></tr>';
    return;
  }

  renderStatus(feedbackElement, "", "");
  tableBody.innerHTML = filteredProducts
    .map((plant) => buildInventoryRowMarkup(plant))
    .join("");
}

function getFilteredInventoryProducts() {
  const normalizedQuery = inventoryPageState.query.trim().toLowerCase();

  if (!normalizedQuery) {
    return inventoryPageState.products;
  }

  return inventoryPageState.products.filter((plant) => {
    const name = typeof plant.plantName === "string" ? plant.plantName.toLowerCase() : "";
    const classification = typeof plant.classificationName === "string"
      ? plant.classificationName.toLowerCase()
      : "";
    const price = Number.isFinite(Number(plant.price)) ? String(plant.price) : "";
    const stockQuantity = Number.isFinite(Number(plant.stockQuantity)) ? String(plant.stockQuantity) : "";

    return name.includes(normalizedQuery)
      || classification.includes(normalizedQuery)
      || price.includes(normalizedQuery)
      || stockQuantity.includes(normalizedQuery);
  });
}

function buildInventoryRowMarkup(plant) {
  const normalizedPlant = normalizeInventoryProduct(plant);
  const plantName = escapeHtml(String(normalizedPlant.plantName || ""));
  const classificationName = escapeHtml(String(normalizedPlant.classificationName || ""));
  const price = formatInventoryPrice(normalizedPlant.price);
  const stockQuantity = escapeHtml(String(normalizedPlant.stockQuantity ?? ""));

  return `
    <tr>
      <td><input type="checkbox" aria-label="Select product ${plantName}"></td>
      <td style="font-weight: 700;">${plantName}</td>
      <td>${classificationName}</td>
      <td>${price}</td>
      <td>${stockQuantity}</td>
      <td><button class="user-action-button" type="button" data-inventory-action="edit" data-plant-id="${normalizedPlant.plantId}">Edit</button></td>
    </tr>
  `;
}

function getInventoryProductPayload(form) {
  return {
    plantName: form.elements.plantName.value.trim(),
    classificationName: form.elements.classificationName.value.trim(),
    price: Number(form.elements.price.value),
    stockQuantity: Number(form.elements.stockQuantity.value)
  };
}

function validateInventoryProductPayload(payload) {
  if (!payload.plantName) {
    return {
      fieldName: "plantName",
      message: "Enter a product name."
    };
  }

  if (payload.plantName.length > 45) {
    return {
      fieldName: "plantName",
      message: "Product name must be 45 characters or fewer."
    };
  }

  if (!payload.classificationName) {
    return {
      fieldName: "classificationName",
      message: "Enter a classification."
    };
  }

  if (payload.classificationName.length > 45) {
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

function replaceInventoryProduct(nextPlant) {
  const normalizedNextPlant = normalizeInventoryProduct(nextPlant);
  inventoryPageState.products = inventoryPageState.products.map((item) => {
    return getInventoryPlantId(item) === normalizedNextPlant.plantId ? normalizedNextPlant : item;
  });
}

function normalizeInventoryProduct(plant) {
  return {
    plantId: getInventoryPlantId(plant),
    plantName: String(plant.plantName ?? plant.PlantName ?? "").trim(),
    classificationName: String(plant.classificationName ?? plant.ClassificationName ?? "").trim(),
    price: Number(plant.price ?? plant.Price ?? 0),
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
