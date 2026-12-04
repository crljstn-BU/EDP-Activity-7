const customersPageState = {
  customers: [],
  query: "",
  canManageCustomers: false,
  sortRules: [],
  selectedCustomerIds: new Set()
};

document.addEventListener("DOMContentLoaded", () => {
  const currentUser = typeof getStoredUser === "function" ? getStoredUser() : null;
  customersPageState.canManageCustomers = canManageCustomerRecords(currentUser);
  initializeCustomersPage(currentUser);
  void refreshCustomersPageUser(currentUser);
});

async function initializeCustomersPage(currentUser) {
  const tableBody = document.querySelector("[data-customers-table-body]");
  const feedbackElement = document.querySelector("[data-customers-feedback]");
  const searchInput = document.querySelector("[data-customers-search]");

  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  customersPageState.customers = [];
  customersPageState.query = searchInput instanceof HTMLInputElement ? searchInput.value.trim() : "";

  if (searchInput instanceof HTMLInputElement && searchInput.dataset.bound !== "true") {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", () => {
      customersPageState.query = searchInput.value.trim();
      renderCustomersTable(tableBody, feedbackElement);
    });
  }

  const thead = document.querySelector(".customers-table thead");
  if (thead && window.RootStockTableSort) {
    window.RootStockTableSort.bindHeaderClicks(thead, customersPageState.sortRules, () => {
      renderCustomersTable(tableBody, feedbackElement);
    });
  }

  initializeConvertCustomerModal();
  initializeCustomerChoiceModal();
  initializeCustomerModal(currentUser, tableBody, feedbackElement);
  initializeBatchCustomerModal(currentUser, tableBody, feedbackElement);
  initializeCustomerBulkDelete(tableBody, feedbackElement);
  initializeCustomerPurchaseHistory();
  bindCustomerTableActions(tableBody, feedbackElement);
  await loadCustomersData(tableBody, feedbackElement);
}

function initializeCustomerBulkDelete(tableBody, feedbackElement) {
  const bulkBar = document.querySelector("[data-customers-bulk-bar]");
  const countSpan = document.querySelector("[data-customers-bulk-count]");
  const deleteBtn = document.querySelector("[data-customers-bulk-delete]") || bulkBar;
  const clearBtn = document.querySelector("[data-customers-bulk-clear]");
  const masterCheck = document.querySelector("[data-select-all-customers]");
  const confirmModal = document.querySelector("[data-delete-confirm-modal]");
  const confirmMsg = document.querySelector("[data-delete-confirm-message]");
  const confirmProceedBtn = document.querySelector("[data-delete-confirm-proceed]");
  const confirmCancelBtn = document.querySelector("[data-delete-confirm-cancel]");

  const updateBulkBar = () => {
    const count = customersPageState.selectedCustomerIds.size;
    if (countSpan) countSpan.textContent = `${count} customer${count === 1 ? "" : "s"} selected`;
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
      const visible = getFilteredCustomers();
      const allSelected = visible.length > 0 && visible.every(c => customersPageState.selectedCustomerIds.has(c.customerId));
      masterCheck.checked = allSelected;
    }
  };

  customersPageState.updateBulkBar = updateBulkBar;

  let lastCheckedCheckbox = null;

  // Allow clicking row or checkbox with Shift key support for range selection
  tableBody.addEventListener("click", (e) => {
    const row = e.target.closest("tr");
    if (!row) return;

    // Ignore clicks on buttons, selects, or links
    if (e.target.closest("button, select, a")) return;

    const clickedCheckbox = e.target.closest("[data-customer-select]");
    const checkbox = clickedCheckbox || row.querySelector("[data-customer-select]");
    if (!(checkbox instanceof HTMLInputElement)) return;

    // If clicked row (and not directly on the checkbox), toggle checkbox
    if (!clickedCheckbox) {
      checkbox.checked = !checkbox.checked;
    }

    const allCheckboxes = Array.from(tableBody.querySelectorAll("[data-customer-select]"));
    const targetState = checkbox.checked;

    if (e.shiftKey && lastCheckedCheckbox && lastCheckedCheckbox !== checkbox && allCheckboxes.includes(lastCheckedCheckbox)) {
      const startIndex = allCheckboxes.indexOf(lastCheckedCheckbox);
      const endIndex = allCheckboxes.indexOf(checkbox);
      const [lower, upper] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];

      for (let i = lower; i <= upper; i++) {
        const box = allCheckboxes[i];
        box.checked = targetState;
        const id = Number(box.dataset.customerSelect);
        if (id) {
          if (targetState) {
            customersPageState.selectedCustomerIds.add(id);
          } else {
            customersPageState.selectedCustomerIds.delete(id);
          }
        }
      }
    } else {
      const id = Number(checkbox.dataset.customerSelect);
      if (id) {
        if (targetState) {
          customersPageState.selectedCustomerIds.add(id);
        } else {
          customersPageState.selectedCustomerIds.delete(id);
        }
      }
    }

    lastCheckedCheckbox = checkbox;
    updateBulkBar();
  });

  // Master checkbox
  if (masterCheck instanceof HTMLInputElement && masterCheck.dataset.bound !== "true") {
    masterCheck.dataset.bound = "true";
    masterCheck.addEventListener("change", () => {
      const visible = getFilteredCustomers();
      if (masterCheck.checked) {
        visible.forEach(c => customersPageState.selectedCustomerIds.add(c.customerId));
      } else {
        visible.forEach(c => customersPageState.selectedCustomerIds.delete(c.customerId));
      }
      renderCustomersTable(tableBody, feedbackElement);
      updateBulkBar();
    });
  }

  // Clear selection
  if (clearBtn && clearBtn.dataset.bound !== "true") {
    clearBtn.dataset.bound = "true";
    clearBtn.addEventListener("click", () => {
      customersPageState.selectedCustomerIds.clear();
      renderCustomersTable(tableBody, feedbackElement);
      updateBulkBar();
    });
  }

  const handleBulkDelete = () => {
    const count = customersPageState.selectedCustomerIds.size;
    if (count === 0) return;
    if (confirmMsg) {
      confirmMsg.textContent = `Are you sure you want to delete the ${count} selected customer(s)? Any associated orders will also be deleted. This action cannot be undone.`;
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
      if (confirmModal) confirmModal.setAttribute("hidden", "");
      const ids = Array.from(customersPageState.selectedCustomerIds);
      if (ids.length === 0) return;

      renderStatus(feedbackElement, `Deleting ${ids.length} customer(s)...`, "");
      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/customers`, {
          method: "DELETE",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids })
        });
        const result = await response.json();
        if (response.ok && result.success) {
          customersPageState.selectedCustomerIds.clear();
          updateBulkBar();
          renderStatus(feedbackElement, result.message || "Customer(s) deleted successfully.", "is-success");
          await loadCustomersData(tableBody, feedbackElement);
        } else {
          renderStatus(feedbackElement, result.message || "Failed to delete customers.", "is-error");
        }
      } catch {
        renderStatus(feedbackElement, "Unable to reach server to delete customers.", "is-error");
      }
    });
  }
}

function initializeCustomerModal(currentUser, tableBody, feedbackElement) {
  const modal = document.querySelector("[data-add-customer-modal]");
  const form = document.querySelector("[data-add-customer-form]");
  const openButton = document.querySelector("[data-open-add-customer]");
  const closeButtons = document.querySelectorAll("[data-close-add-customer]");
  const statusElement = document.getElementById("add-customer-status");
  const pageStatusElement = document.querySelector("[data-customers-feedback]");
  const submitButton = form?.querySelector('button[type="submit"]');
  const submitLabel = form?.querySelector("[data-add-customer-submit-label]");
  const titleElement = document.querySelector("[data-customer-modal-title]");
  const modalState = {
    mode: "create",
    customerId: null
  };

  customersPageState.canManageCustomers = canManageCustomerRecords(currentUser);
  modal?.setAttribute("hidden", "");

  if (!(form instanceof HTMLFormElement)) {
    return;
  }

  const trackedInputs = Array.from(form.querySelectorAll("input[name]"));

  const checkSingleCustomerDuplicateRealtime = () => {
    const fInput = form.elements.firstName;
    const lInput = form.elements.lastName;
    const fVal = fInput instanceof HTMLInputElement ? fInput.value : "";
    const lVal = lInput instanceof HTMLInputElement ? lInput.value : "";
    const normFullName = getCustomerNormalizedFullName(fVal, lVal);

    if (normFullName) {
      const isDuplicate = customersPageState.customers.some((c) => {
        const cId = getCustomerId(c);
        if (modalState.mode === "edit" && cId === modalState.customerId) return false;
        const cNorm = getCustomerNormalizedFullName(c.firstName, c.lastName) || (c.fullName ? c.fullName.trim().toLowerCase().replace(/\s+/g, " ") : "");
        return cNorm === normFullName;
      });

      if (isDuplicate) {
        if (fInput instanceof HTMLInputElement) fInput.classList.add("is-duplicate-name");
        if (lInput instanceof HTMLInputElement) lInput.classList.add("is-duplicate-name");
        const displayName = `${fVal} ${lVal}`.trim();
        renderStatus(statusElement, `A customer named "${displayName}" already exists.`, "is-error");
        if (submitButton instanceof HTMLButtonElement) {
          submitButton.disabled = true;
        }
        return true;
      }
    }

    if (fInput instanceof HTMLInputElement) fInput.classList.remove("is-duplicate-name");
    if (lInput instanceof HTMLInputElement) lInput.classList.remove("is-duplicate-name");
    if (statusElement?.textContent?.includes("already exists")) {
      renderStatus(statusElement, "", "");
    }
    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = false;
    }
    return false;
  };

  if (form.dataset.statusInputsBound !== "true") {
    form.dataset.statusInputsBound = "true";
    trackedInputs.forEach((input) => {
      input.addEventListener("input", () => {
        // Remove old validation messages once the user changes any affected field.
        renderStatus(statusElement, "", "");
        checkSingleCustomerDuplicateRealtime();
      });
    });
  }

  const configureCreateMode = () => {
    modalState.mode = "create";
    modalState.customerId = null;
    form.reset();
    if (form.elements.firstName instanceof HTMLInputElement) form.elements.firstName.classList.remove("is-duplicate-name");
    if (form.elements.lastName instanceof HTMLInputElement) form.elements.lastName.classList.remove("is-duplicate-name");
    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = false;
    }
    if (form.elements.leadStatus instanceof HTMLSelectElement) {
      form.elements.leadStatus.value = "new";
    }
    renderStatus(statusElement, "", "");

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Add Customer";
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Create Customer";
    }
  };

  const configureEditMode = (customer) => {
    modalState.mode = "edit";
    modalState.customerId = customer.customerId;
    form.reset();
    renderStatus(statusElement, "", "");

    if (form.elements.firstName instanceof HTMLInputElement) {
      form.elements.firstName.value = customer.firstName;
    }

    if (form.elements.lastName instanceof HTMLInputElement) {
      form.elements.lastName.value = customer.lastName;
    }

    if (form.elements.contactNumber instanceof HTMLInputElement) {
      form.elements.contactNumber.value = customer.contactNumber;
    }

    if (form.elements.address instanceof HTMLInputElement) {
      form.elements.address.value = customer.address;
    }

    if (form.elements.leadStatus instanceof HTMLSelectElement) {
      form.elements.leadStatus.value = customer.leadStatus || "new";
    }

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Edit Customer";
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Save Changes";
    }
  };

  const openModal = () => {
    renderStatus(pageStatusElement, "", "");
    modal?.removeAttribute("hidden");
    document.body.classList.add("modal-open");
    form.elements.firstName?.focus();
  };

  const closeModal = () => {
    configureCreateMode();
    modal?.setAttribute("hidden", "");
    document.body.classList.remove("modal-open");
  };

  configureCreateMode();

  customersPageState.openSingleModal = () => {
    configureCreateMode();
    openModal();
  };

  if (openButton instanceof HTMLButtonElement && openButton.dataset.bound !== "true") {
    openButton.dataset.bound = "true";
    openButton.addEventListener("click", () => {
      openCustomerChoiceModal({
        onChooseSingle: () => {
          configureCreateMode();
          openModal();
        },
        onChooseBatch: () => {
          if (typeof customersPageState.openBatchModal === "function") {
            customersPageState.openBatchModal();
          }
        }
      });
    });
  }

  const directBatchBtn = document.querySelector("[data-open-batch-customer]");
  if (directBatchBtn instanceof HTMLButtonElement && directBatchBtn.dataset.bound !== "true") {
    directBatchBtn.dataset.bound = "true";
    directBatchBtn.addEventListener("click", () => {
      if (typeof customersPageState.openBatchModal === "function") {
        customersPageState.openBatchModal();
      }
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

  if (document.body.dataset.customersModalEscapeBound !== "true") {
    document.body.dataset.customersModalEscapeBound = "true";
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

    const payload = getCustomerPayload(form);
    const validationError = validateCustomerPayload(payload, modalState.mode === "edit" ? modalState.customerId : null);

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
        ? `${ROOTSTOCK_API_BASE}/api/customers/${modalState.customerId}`
        : `${ROOTSTOCK_API_BASE}/api/customers`;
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
            result.message || `You do not have permission to ${modalState.mode === "edit" ? "edit" : "add"} customers.`,
            "is-error"
          );
        }

        renderStatus(
          statusElement,
          result.message || `Unable to ${modalState.mode === "edit" ? "update" : "add"} customer.`,
          "is-error"
        );
        return;
      }

      if (result?.data) {
        if (modalState.mode === "edit") {
          replaceCustomer(result.data);
        } else {
          // Show the newest customer first instead of waiting for a full reload.
          customersPageState.customers = [result.data, ...customersPageState.customers];
        }
      }

      renderCustomersTable(tableBody, feedbackElement);
      renderStatus(
        statusElement,
        result.message || (modalState.mode === "edit" ? "Customer updated successfully." : "Customer added successfully."),
        "is-success"
      );

      window.setTimeout(closeModal, 500);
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
        submitLabel.textContent = originalButtonLabel || "Create Customer";
      }
    }
  });

  form.openCustomerEditModal = (customer) => {
    if (!customersPageState.canManageCustomers) {
      return;
    }

    configureEditMode(customer);
    openModal();
  };
}

function initializeConvertCustomerModal() {
  const modal = document.querySelector("[data-convert-customer-modal]");
  const messageEl = modal?.querySelector("[data-convert-modal-message]");
  const confirmBtn = modal?.querySelector("[data-confirm-convert]");
  const cancelBtn = modal?.querySelector("[data-cancel-convert]");

  let activeConversion = null;

  const closeModal = (revert = true) => {
    if (revert && activeConversion?.selectElement) {
      activeConversion.selectElement.value = activeConversion.previousStatus;
      activeConversion.selectElement.className = `customer-lead-select is-${activeConversion.previousStatus.replaceAll("_", "-")}`;
    }
    activeConversion = null;
    modal?.setAttribute("hidden", "");
    document.body.classList.remove("modal-open");
  };

  if (cancelBtn instanceof HTMLButtonElement && cancelBtn.dataset.bound !== "true") {
    cancelBtn.dataset.bound = "true";
    cancelBtn.addEventListener("click", () => closeModal(true));
  }

  if (modal instanceof HTMLElement && modal.dataset.bound !== "true") {
    modal.dataset.bound = "true";
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal(true);
    });
  }

  if (document.body.dataset.convertModalEscapeBound !== "true") {
    document.body.dataset.convertModalEscapeBound = "true";
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modal && !modal.hasAttribute("hidden")) {
        closeModal(true);
      }
    });
  }

  if (confirmBtn instanceof HTMLButtonElement && confirmBtn.dataset.bound !== "true") {
    confirmBtn.dataset.bound = "true";
    confirmBtn.addEventListener("click", async () => {
      if (!activeConversion) return;
      const { customerId, customerName, selectElement } = activeConversion;
      confirmBtn.disabled = true;
      const originalHtml = confirmBtn.innerHTML;
      confirmBtn.innerHTML = "<strong>Proceeding...</strong>";

      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/customers/${customerId}/lead-status`, {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leadStatus: "converted" })
        });

        if (!response.ok) {
          throw new Error("Failed to update customer lead status.");
        }

        const cust = customersPageState.customers.find((c) => getCustomerId(c) === customerId);
        if (cust) {
          cust.leadStatus = "converted";
        }
        selectElement.dataset.previousValue = "converted";
        selectElement.className = "customer-lead-select is-converted";

        closeModal(false);
        renderStatus(feedbackElement, "Customer lead status updated to CONVERTED.", "is-success");
      } catch (err) {
        alert("Unable to set status to Converted. Please try again.");
        closeModal(true);
      } finally {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = originalHtml;
      }
    });
  }

  window.openConvertCustomerModal = (customerId, customerName, selectElement, previousStatus) => {
    activeConversion = { customerId, customerName, selectElement, previousStatus };
    if (messageEl) {
      messageEl.innerHTML = `Set lead status of <strong>${escapeCustomerHtml(customerName)}</strong> to <strong>CONVERTED</strong>?`;
    }
    modal?.removeAttribute("hidden");
    document.body.classList.add("modal-open");
  };
}

async function updateCustomerLeadStatus(customerId, newStatus, selectElement, previousStatus, feedbackElement) {
  selectElement.disabled = true;
  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/customers/${customerId}/lead-status`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadStatus: newStatus })
    });

    if (!response.ok) {
      throw new Error("Failed to update lead status.");
    }

    const cust = customersPageState.customers.find((c) => getCustomerId(c) === customerId);
    if (cust) {
      cust.leadStatus = newStatus;
    }
    selectElement.dataset.previousValue = newStatus;
    selectElement.className = `customer-lead-select is-${newStatus.replaceAll("_", "-")}`;
    renderStatus(feedbackElement, `Customer lead status updated to ${formatLeadStatusLabel(newStatus)}.`, "is-success");
    setTimeout(() => {
      if (feedbackElement?.textContent?.includes("Customer lead status updated")) {
        renderStatus(feedbackElement, "", "");
      }
    }, 3000);
  } catch (err) {
    selectElement.value = previousStatus;
    selectElement.className = `customer-lead-select is-${previousStatus.replaceAll("_", "-")}`;
    renderStatus(feedbackElement, "Unable to update lead status.", "is-error");
  } finally {
    selectElement.disabled = false;
  }
}

function bindCustomerTableActions(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement) || tableBody.dataset.boundCustomerActions === "true") {
    return;
  }

  tableBody.dataset.boundCustomerActions = "true";

  tableBody.addEventListener("change", async (event) => {
    const select = event.target.closest("[data-customer-lead-select]");
    if (!(select instanceof HTMLSelectElement)) return;

    const customerId = Number(select.dataset.customerLeadSelect || 0);
    const prevStatus = select.dataset.previousValue || "new";
    const newStatus = select.value;

    if (!Number.isInteger(customerId) || customerId <= 0) return;
    if (newStatus === prevStatus) return;

    if (!customersPageState.canManageCustomers) {
      select.value = prevStatus;
      renderStatus(feedbackElement, "You do not have permission to edit customer lead status.", "is-error");
      return;
    }

    await updateCustomerLeadStatus(customerId, newStatus, select, prevStatus, feedbackElement);
  });

  tableBody.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const actionButton = event.target.closest("[data-customer-action]");

    if (!(actionButton instanceof HTMLButtonElement)) {
      return;
    }

    if (actionButton.dataset.customerAction === "view-history") {
      const customerId = Number(actionButton.dataset.customerId || 0);
      const customer = customersPageState.customers.find((item) => getCustomerId(item) === customerId);
      if (customer && typeof window.openCustomerHistoryModal === "function") {
        const norm = normalizeCustomer(customer);
        window.openCustomerHistoryModal(norm.customerId, norm.fullName);
      }
      return;
    }

    if (actionButton.dataset.customerAction !== "edit") {
      return;
    }

    if (!customersPageState.canManageCustomers) {
      renderStatus(feedbackElement, "You do not have permission to edit customers.", "is-error");
      return;
    }

    const customerId = Number(actionButton.dataset.customerId || 0);
    const customer = customersPageState.customers.find((item) => getCustomerId(item) === customerId);
    const form = document.querySelector("[data-add-customer-form]");

    if (!customer || !(form instanceof HTMLFormElement) || typeof form.openCustomerEditModal !== "function") {
      return;
    }

    renderStatus(feedbackElement, "", "");
    // Normalize table rows into the modal's expected payload shape before opening edit mode.
    form.openCustomerEditModal(normalizeCustomer(customer));
  });
}

async function refreshCustomersPageUser(storedUser) {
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

    customersPageState.canManageCustomers = canManageCustomerRecords(currentUser);

    if (typeof applyRoleVisibility === "function") {
      applyRoleVisibility(currentUser);
    }

    if (typeof applyHomeLink === "function") {
      applyHomeLink(currentUser);
    }

    if (typeof populateUserChrome === "function") {
      populateUserChrome(currentUser);
    }

    const tableBody = document.querySelector("[data-customers-table-body]");
    const feedbackElement = document.querySelector("[data-customers-feedback]");
    initializeCustomerModal(currentUser, tableBody, feedbackElement);
    renderCustomersTable(tableBody, feedbackElement);
  } catch {
    // Keep the page usable with local auth state if the profile refresh is unavailable.
  }
}

async function loadCustomersData(tableBody, feedbackElement) {
  renderCustomersLoadingState(tableBody);

  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/customers`, {
      method: "GET",
      credentials: "include"
    });

    const result = typeof readJsonResponse === "function"
      ? await readJsonResponse(response, "Unable to load customers.")
      : await response.json();

    if (response.status === 401) {
      handleSignedOutState();
      return;
    }

    if (!response.ok || !Array.isArray(result.data)) {
      renderStatus(
        feedbackElement,
        result.message || "Failed to load customers.",
        "is-error"
      );
      tableBody.innerHTML = '<tr><td colspan="8">Unable to load customers.</td></tr>';
      return;
    }

    customersPageState.customers = result.data;
    renderStatus(feedbackElement, "", "");
    renderCustomersTable(tableBody, feedbackElement);
  } catch {
    renderStatus(
      feedbackElement,
      "Unable to reach the C# API. Start RootStock.Api and try again.",
      "is-error"
    );
    tableBody.innerHTML = '<tr><td colspan="8">Unable to reach the API.</td></tr>';
  }
}

function renderCustomersLoadingState(tableBody) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  tableBody.innerHTML = '<tr><td colspan="8">Loading customers...</td></tr>';
}

function renderCustomersTable(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  if (window.RootStockTableSort) {
    window.RootStockTableSort.updateHeaderUI(".customers-table thead", customersPageState.sortRules);
  }

  const filteredCustomers = getFilteredCustomers();

  if (customersPageState.customers.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="8">No customers found.</td></tr>';
    return;
  }

  if (filteredCustomers.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="8">No customers match your search.</td></tr>';
    return;
  }

  renderStatus(feedbackElement, "", "");
  tableBody.innerHTML = filteredCustomers
    .map((customer) => buildCustomerRowMarkup(customer))
    .join("");

  const masterCheck = document.querySelector("[data-select-all-customers]");
  if (masterCheck instanceof HTMLInputElement) {
    const allSelected = filteredCustomers.length > 0 && filteredCustomers.every(c => customersPageState.selectedCustomerIds.has(c.customerId));
    masterCheck.checked = allSelected;
  }

  customersPageState.updateBulkBar?.();
}

function getFilteredCustomers() {
  const normalizedQuery = customersPageState.query.trim().toLowerCase();

  let list = customersPageState.customers;
  if (normalizedQuery) {
    list = list.filter((customer) => {
      const normalizedCustomer = normalizeCustomer(customer);

      return normalizedCustomer.formattedCustomerId.includes(normalizedQuery)
        || normalizedCustomer.fullName.toLowerCase().includes(normalizedQuery)
        || normalizedCustomer.contactNumber.toLowerCase().includes(normalizedQuery)
        || normalizedCustomer.address.toLowerCase().includes(normalizedQuery)
        || normalizedCustomer.leadStatus.toLowerCase().includes(normalizedQuery)
        || normalizedCustomer.dateAdded.toLowerCase().includes(normalizedQuery)
        || formatLeadStatusLabel(normalizedCustomer.leadStatus).toLowerCase().includes(normalizedQuery);
    });
  }

  if (window.RootStockTableSort && customersPageState.sortRules.length > 0) {
    const extractors = {
      customerId: (c) => Number(c.customerId) || 0,
      fullName: (c) => c.fullName || `${c.firstName || ''} ${c.lastName || ''}`.trim(),
      contactNumber: (c) => c.contactNumber || '',
      address: (c) => c.address || '',
      leadStatus: (c) => normalizeLeadStatus(c.leadStatus || c.customer_lead_status),
      dateAdded: (c) => c.createdAt || c.dateAdded || ''
    };
    return window.RootStockTableSort.sortList(list, customersPageState.sortRules, extractors);
  }

  return list;
}

function buildCustomerRowMarkup(customer) {
  const normalizedCustomer = normalizeCustomer(customer);
  const customerId = normalizedCustomer.customerId;
  const formattedId = escapeCustomerHtml(normalizedCustomer.formattedCustomerId);
  const fullName = escapeCustomerHtml(normalizedCustomer.fullName);
  const contactNumber = escapeCustomerHtml(normalizedCustomer.contactNumber);
  const address = escapeCustomerHtml(normalizedCustomer.address);
  const dateAdded = escapeCustomerHtml(normalizedCustomer.dateAdded);
  const leadStatus = normalizedCustomer.leadStatus;
  const leadClass = leadStatus.replaceAll("_", "-");
  const isChecked = customersPageState.selectedCustomerIds.has(customerId) ? "checked" : "";
  const actionMarkup = `
    <div style="display: inline-flex; gap: 10px; align-items: center;">
      <button class="user-action-button is-view" type="button" data-customer-action="view-history" data-customer-id="${normalizedCustomer.customerId}" style="color: #d97706; font-weight: 800;">View</button>
      ${customersPageState.canManageCustomers ? `<button class="user-action-button" type="button" data-customer-action="edit" data-customer-id="${normalizedCustomer.customerId}">Edit</button>` : ''}
    </div>
  `;

  const leadStatusSelect = `
    <select class="customer-lead-select is-${leadClass}" data-customer-lead-select="${normalizedCustomer.customerId}" data-previous-value="${leadStatus}" aria-label="Lead status for ${fullName}" ${customersPageState.canManageCustomers ? "" : "disabled"}>
      <option value="new" ${leadStatus === "new" ? "selected" : ""}>NEW</option>
      <option value="no_reply" ${leadStatus === "no_reply" ? "selected" : ""}>NO REPLY</option>
      <option value="converted" ${leadStatus === "converted" ? "selected" : ""}>CONVERTED</option>
    </select>
  `;

  return `
    <tr>
      <td><input type="checkbox" data-customer-select="${customerId}" ${isChecked} aria-label="Select customer ${fullName}"></td>
      <td style="font-weight: 700; color: #1e5631;">${formattedId}</td>
      <td style="font-weight: 700;">${fullName}</td>
      <td>${contactNumber}</td>
      <td>${address}</td>
      <td>${leadStatusSelect}</td>
      <td>${dateAdded}</td>
      <td>${actionMarkup}</td>
    </tr>
  `;
}

function getCustomerPayload(form) {
  const firstName = form.elements.firstName ? form.elements.firstName.value.trim() : "";
  const lastName = form.elements.lastName ? form.elements.lastName.value.trim() : "";
  const contactNumber = form.elements.contactNumber ? form.elements.contactNumber.value.trim() : "";
  const address = form.elements.address ? form.elements.address.value.trim() : "";
  const leadStatus = form.elements.leadStatus ? form.elements.leadStatus.value.trim() : "new";

  return {
    firstName: firstName || "N/A",
    lastName: lastName || "N/A",
    contactNumber: contactNumber || "N/A",
    address: address || "N/A",
    leadStatus: leadStatus || "new"
  };
}

function getCustomerNormalizedFullName(first, last) {
  const f = String(first || "").trim();
  const l = String(last || "").trim();
  const cleanF = (f.toLowerCase() === "n/a") ? "" : f;
  const cleanL = (l.toLowerCase() === "n/a") ? "" : l;
  return `${cleanF} ${cleanL}`.trim().toLowerCase().replace(/\s+/g, " ");
}

function validateCustomerPayload(payload, currentCustomerId = null) {
  if (payload.firstName === "N/A" && payload.lastName === "N/A" && payload.contactNumber === "N/A" && payload.address === "N/A") {
    return {
      fieldName: "firstName",
      message: "Please enter at least one customer detail (name, contact, or address)."
    };
  }

  const normFullName = getCustomerNormalizedFullName(payload.firstName, payload.lastName);
  if (normFullName) {
    const isDuplicate = customersPageState.customers.some((c) => {
      const cId = getCustomerId(c);
      if (currentCustomerId && cId === currentCustomerId) return false;
      const cNorm = getCustomerNormalizedFullName(c.firstName, c.lastName) || (c.fullName ? c.fullName.trim().toLowerCase().replace(/\s+/g, " ") : "");
      return cNorm === normFullName;
    });
    if (isDuplicate) {
      const displayName = `${payload.firstName === "N/A" ? "" : payload.firstName} ${payload.lastName === "N/A" ? "" : payload.lastName}`.trim();
      return {
        fieldName: "firstName",
        message: `A customer named "${displayName}" already exists.`
      };
    }
  }

  if (payload.firstName && payload.firstName !== "N/A" && payload.firstName.length > 45) {
    return {
      fieldName: "firstName",
      message: "First name must be 45 characters or fewer."
    };
  }

  if (payload.lastName && payload.lastName !== "N/A" && payload.lastName.length > 45) {
    return {
      fieldName: "lastName",
      message: "Last name must be 45 characters or fewer."
    };
  }

  if (payload.contactNumber && payload.contactNumber !== "N/A" && payload.contactNumber.length > 30) {
    return {
      fieldName: "contactNumber",
      message: "Contact number must be 30 characters or fewer."
    };
  }

  if (payload.address && payload.address !== "N/A" && payload.address.length > 160) {
    return {
      fieldName: "address",
      message: "Customer address must be 160 characters or fewer."
    };
  }

  return null;
}

function replaceCustomer(nextCustomer) {
  const normalizedNextCustomer = normalizeCustomer(nextCustomer);
  customersPageState.customers = customersPageState.customers.map((item) => {
    return getCustomerId(item) === normalizedNextCustomer.customerId ? normalizedNextCustomer : item;
  });
}

function canManageCustomerRecords(currentUser) {
  return true;
}

function hasCustomerChanges(initialCustomer, nextCustomer) {
  const normalizedInitialCustomer = normalizeCustomer(initialCustomer);
  const normalizedNextCustomer = normalizeCustomer(nextCustomer);

  return normalizedInitialCustomer.firstName !== normalizedNextCustomer.firstName
    || normalizedInitialCustomer.lastName !== normalizedNextCustomer.lastName
    || normalizedInitialCustomer.contactNumber !== normalizedNextCustomer.contactNumber
    || normalizedInitialCustomer.address !== normalizedNextCustomer.address;
}

function normalizeCustomer(customer) {
  const customerId = getCustomerId(customer);
  const formattedCustomerId = String(customerId).padStart(3, "0");
  const firstName = String(customer.firstName ?? customer.FirstName ?? "").trim();
  const lastName = String(customer.lastName ?? customer.LastName ?? "").trim();
  const rawFullName = String(customer.fullName ?? customer.FullName ?? `${firstName} ${lastName}`).trim();
  const fullName = (rawFullName && rawFullName !== "N/A N/A") ? rawFullName : (firstName || lastName || "N/A");
  const rawLead = customer.leadStatus ?? customer.customer_lead_status ?? customer.LeadStatus ?? "new";
  const leadStatus = normalizeLeadStatus(rawLead);
  let contactNumber = String(customer.contactNumber ?? customer.ContactNumber ?? "").trim();
  let address = String(customer.address ?? customer.Address ?? "").trim();
  if (!contactNumber || contactNumber === "--") contactNumber = "N/A";
  if (!address || address === "--") address = "N/A";
  const createdAt = customer.createdAt || customer.customer_created_at || "";
  const dateAdded = customer.dateAdded || formatCustomerDateAdded(createdAt);

  return {
    customerId,
    formattedCustomerId,
    firstName: firstName || "N/A",
    lastName: lastName || "N/A",
    fullName: fullName || "N/A",
    contactNumber,
    address,
    leadStatus,
    createdAt,
    dateAdded
  };
}

function formatCustomerDateAdded(dateValue) {
  if (!dateValue || dateValue === "N/A") return "N/A";
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(d.getTime())) return "N/A";
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const year = String(d.getFullYear()).slice(-2);
  return `${month}/${day}/${year}`;
}

function normalizeLeadStatus(status) {
  const s = String(status || "").toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (s === "converted" || s === "ordered" || s === "will_order") return "converted";
  if (s === "no_reply" || s === "no_response" || s === "did_not_reply" || s === "did_not_reply_yet") return "no_reply";
  return "new";
}

function formatLeadStatusLabel(status) {
  const s = normalizeLeadStatus(status);
  if (s === "converted") return "CONVERTED";
  if (s === "no_reply") return "NO REPLY";
  return "NEW";
}

function getCustomerId(customer) {
  return Number(customer.customerId ?? customer.CustomerId ?? 0);
}

function formatCustomerId(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return "0000";
  }

  return String(Math.trunc(numericValue)).padStart(4, "0");
}

function escapeCustomerHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function initializeCustomerPurchaseHistory() {
  const historyModal = document.querySelector("[data-customer-history-modal]");
  const historyTitle = historyModal?.querySelector("[data-customer-history-name]");
  const historyBody = historyModal?.querySelector("[data-customer-history-items]");

  const invoiceModal = document.querySelector("[data-invoice-modal]");
  const closeInvoiceBtns = invoiceModal?.querySelectorAll("[data-close-invoice]");

  const closeHistory = () => {
    if (historyModal) {
      historyModal.setAttribute("hidden", "");
    }
    document.body.classList.remove("modal-open");
  };

  window.closeCustomerPurchaseHistoryModal = closeHistory;

  const closeInvoice = () => {
    if (invoiceModal) {
      invoiceModal.setAttribute("hidden", "");
    }
  };

  // Bind all buttons with data-close-customer-history
  historyModal?.querySelectorAll("[data-close-customer-history]").forEach((btn) => {
    if (btn.dataset.bound !== "true") {
      btn.dataset.bound = "true";
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeHistory();
      });
    }
  });

  // Clicking backdrop closes history modal
  if (historyModal && historyModal.dataset.backdropBound !== "true") {
    historyModal.dataset.backdropBound = "true";
    historyModal.addEventListener("click", (event) => {
      if (event.target === historyModal) {
        closeHistory();
      }
    });
  }

  // Document level click delegation
  if (document.body.dataset.historyCloseDelegated !== "true") {
    document.body.dataset.historyCloseDelegated = "true";
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-close-customer-history]")) {
        closeHistory();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && historyModal && !historyModal.hasAttribute("hidden")) {
        closeHistory();
      }
    });
  }

  closeInvoiceBtns?.forEach((btn) => {
    if (btn.dataset.bound !== "true") {
      btn.dataset.bound = "true";
      btn.addEventListener("click", closeInvoice);
    }
  });

  if (invoiceModal && invoiceModal.dataset.backdropBound !== "true") {
    invoiceModal.dataset.backdropBound = "true";
    invoiceModal.addEventListener("click", (e) => {
      if (e.target === invoiceModal) {
        closeInvoice();
      }
    });
  }

  // Clicking row in history table opens Invoice Modal
  if (historyBody && historyBody.dataset.bound !== "true") {
    historyBody.dataset.bound = "true";
    historyBody.addEventListener("click", async (e) => {
      const tr = e.target.closest("[data-history-order-id]");
      if (!tr) return;
      const orderId = Number(tr.dataset.historyOrderId);
      if (!orderId) return;

      try {
        const response = await fetch(`${ROOTSTOCK_API_BASE}/api/orders/${orderId}`, {
          method: "GET",
          credentials: "include"
        });
        const result = typeof readJsonResponse === "function"
          ? await readJsonResponse(response, "Unable to load order detail.")
          : await response.json();

        if (response.ok && result?.data) {
          openInvoiceModal(result.data);
        }
      } catch (err) {
        console.error("Error loading order invoice:", err);
      }
    });
  }

  window.openCustomerHistoryModal = async (customerId, customerName) => {
    if (!historyModal || !historyBody) return;
    if (historyTitle) historyTitle.textContent = customerName || "Customer";
    historyBody.innerHTML = '<tr><td colspan="3" style="text-align: center; color: #6b7280; padding: 24px;">Loading purchase history...</td></tr>';
    historyModal.removeAttribute("hidden");

    try {
      const response = await fetch(`${ROOTSTOCK_API_BASE}/api/customers/${customerId}/orders`, {
        method: "GET",
        credentials: "include"
      });
      const result = typeof readJsonResponse === "function"
        ? await readJsonResponse(response, "Unable to load purchase history.")
        : await response.json();

      if (!response.ok || !Array.isArray(result?.data)) {
        historyBody.innerHTML = '<tr><td colspan="3" style="text-align: center; color: #b91c1c; padding: 24px;">Failed to load purchase history.</td></tr>';
        return;
      }

      const orders = result.data;
      if (orders.length === 0) {
        historyBody.innerHTML = '<tr><td colspan="3" style="text-align: center; color: #6b7280; padding: 24px;">No purchase history found for this customer.</td></tr>';
        return;
      }

      historyBody.innerHTML = orders.map(o => `
        <tr data-history-order-id="${o.orderId}">
          <td style="font-weight: 700; color: #1e293b;">${o.orderId}</td>
          <td>${o.formattedDate || formatInvoiceDate(o.dateOrdered)}</td>
          <td style="font-weight: 700; color: #1e293b;">${o.formattedAmount || `PHP ${Number(o.amount).toFixed(2)}`}</td>
        </tr>
      `).join("");
    } catch (err) {
      historyBody.innerHTML = '<tr><td colspan="3" style="text-align: center; color: #b91c1c; padding: 24px;">Unable to reach server.</td></tr>';
    }
  };

  let activeFloatingInvoiceOrder = null;

  function openInvoiceModal(order) {
    if (!invoiceModal) return;

    const custNameEl = invoiceModal.querySelector("[data-invoice-customer-name]");
    const custAddrEl = invoiceModal.querySelector("[data-invoice-customer-address]");
    const custPhoneEl = invoiceModal.querySelector("[data-invoice-customer-phone]");
    const invNumEl = invoiceModal.querySelector("[data-invoice-number]");
    const invDateEl = invoiceModal.querySelector("[data-invoice-date]");
    const tbodyEl = invoiceModal.querySelector("[data-invoice-items-body]");
    const totalEl = invoiceModal.querySelector("[data-invoice-total-amount]");

    if (custNameEl) custNameEl.textContent = order.customerName || "Valued Customer";
    if (custAddrEl) custAddrEl.textContent = order.address || "N/A";
    if (custPhoneEl) custPhoneEl.textContent = order.contactNumber || "N/A";
    if (invNumEl) invNumEl.textContent = String(order.orderId);
    if (invDateEl) invDateEl.textContent = formatInvoiceDate(order.dateOrdered);

    if (tbodyEl) {
      if (!Array.isArray(order.items) || order.items.length === 0) {
        tbodyEl.innerHTML = '<tr><td colspan="4" style="text-align: center; color: #6b7280; padding: 24px;">No products chosen yet (Inquiry / Future Order)</td></tr>';
      } else {
        tbodyEl.innerHTML = order.items.map(item => `
          <tr>
            <td style="font-weight: 600; color: #1e293b;">${escapeCustomerHtml(item.plantName)}</td>
            <td>${item.quantity}</td>
            <td>${formatCurrency(item.unitPrice)}</td>
            <td style="font-weight: 700;">${formatCurrency(item.lineTotal)}</td>
          </tr>
        `).join("");
      }
    }

    if (totalEl) {
      totalEl.textContent = formatCurrency(order.amount || 0);
    }

    activeFloatingInvoiceOrder = order;

    const exportBtn = invoiceModal.querySelector('[data-export-invoice-png="customer"]');
    if (exportBtn && exportBtn.dataset.bound !== "true") {
      exportBtn.dataset.bound = "true";
      exportBtn.addEventListener("click", () => {
        const card = invoiceModal.querySelector(".invoice-modal-card");
        if (card && activeFloatingInvoiceOrder) {
          const province = extractCustomerProvince(activeFloatingInvoiceOrder.address || "").replace(/[\/\\:*?"<>|]/g, "").trim();
          const custName = (activeFloatingInvoiceOrder.customerName || "Customer").replace(/[\/\\:*?"<>|]/g, "").trim();
          const fileName = `${province}-CustomerInvoice-${custName}.png`;
          exportInvoiceCardAsPng(card, fileName, exportBtn);
        }
      });
    }

    const closeCorner = invoiceModal.querySelector(".modal-close-corner-btn");
    if (closeCorner) {
      closeCorner.onclick = () => invoiceModal.setAttribute("hidden", "");
    }

    invoiceModal.onclick = (e) => {
      if (e.target === invoiceModal) invoiceModal.setAttribute("hidden", "");
    };

    invoiceModal.removeAttribute("hidden");
  }

  function extractCustomerProvince(address) {
    if (!address || address.trim().toLowerCase() === "n/a") return "Camarines Sur";
    const lower = address.toLowerCase();
    if (lower.includes("camarines sur") || lower.includes("cam sur") || lower.includes("naga")) return "Camarines Sur";
    if (lower.includes("camarines norte") || lower.includes("daet")) return "Camarines Norte";
    if (lower.includes("albay") || lower.includes("legazpi") || lower.includes("guinobatan") || lower.includes("bacacay") || lower.includes("libon")) return "Albay";
    if (lower.includes("sorsogon") || lower.includes("bulan") || lower.includes("gubat")) return "Sorsogon";
    if (lower.includes("masbate")) return "Masbate";
    if (lower.includes("catanduanes")) return "Catanduanes";
    const cleanAddr = address.replace(/\(.*?\)/g, "").trim();
    const parts = cleanAddr.split(",").map(p => p.trim()).filter(Boolean);
    return parts.length >= 2 ? parts[parts.length - 1] : parts[0] || "Camarines Sur";
  }

  async function exportInvoiceCardAsPng(cardElement, fileName, buttonElement) {
    if (!cardElement) return;
    if (typeof html2canvas !== "function") {
      alert("html2canvas library is not loaded.");
      return;
    }

    const originalBtnText = buttonElement ? buttonElement.innerHTML : "";
    if (buttonElement) {
      buttonElement.disabled = true;
      buttonElement.textContent = "Exporting...";
    }

    // Folio / Long Bond Paper standard dimensions: 8.5" x 13"
    // At standard 96 DPI: 816px width x 1248px height
    const FOLIO_WIDTH = 816;
    const FOLIO_HEIGHT = 1248;
    const PAGE_PADDING_TOP = 40;
    const PAGE_PADDING_BOTTOM = 32;
    const PAGE_PADDING_X = 44;
    const FOOTER_HEIGHT = 32;
    const MAX_CONTENT_HEIGHT = FOLIO_HEIGHT - PAGE_PADDING_TOP - PAGE_PADDING_BOTTOM - FOOTER_HEIGHT; // ~1144px

    // Clone card to render complete invoice without scroll or viewport clipping
    const clone = cardElement.cloneNode(true);

    // Remove buttons and close icons in the clone
    const toRemove = clone.querySelectorAll("[data-html2canvas-ignore='true'], .modal-close-corner-btn, .invoice-footer-bar, .invoice-export-png-btn");
    toRemove.forEach(el => el.remove());

    // Create staging container off-screen to measure elements accurately
    const staging = document.createElement("div");
    staging.style.position = "fixed";
    staging.style.left = "-99999px";
    staging.style.top = "0";
    staging.style.width = `${FOLIO_WIDTH}px`;
    staging.style.zIndex = "-9999";
    staging.style.background = "#ffffff";
    document.body.appendChild(staging);

    // Measure initial clone scrollHeight as required for full unclipped export
    staging.appendChild(clone);
    const fullScrollHeight = clone.scrollHeight;
    staging.removeChild(clone);

    try {
      const isAdmin = cardElement.classList.contains("admin-invoice-modal-card") || !!cardElement.querySelector(".admin-invoice-table");
      const cardClass = isAdmin ? "admin-invoice-modal-card" : "invoice-modal-card";

      // Extract meta info for continuation headers if multi-page
      let customerName = "Valued Customer";
      let invoiceNumber = "";
      let invoiceDate = "";

      if (isAdmin) {
        customerName = cardElement.querySelector("[data-admin-invoice-customer-name]")?.textContent?.trim() || "Valued Customer";
        invoiceNumber = cardElement.querySelector("[data-admin-invoice-number]")?.textContent?.trim() || "";
        invoiceDate = cardElement.querySelector("[data-admin-invoice-date]")?.textContent?.trim() || "";
      } else {
        customerName = cardElement.querySelector("[data-invoice-customer-name]")?.textContent?.trim() || "Valued Customer";
        invoiceNumber = cardElement.querySelector("[data-invoice-number]")?.textContent?.trim() || "";
        invoiceDate = cardElement.querySelector("[data-invoice-date]")?.textContent?.trim() || "";
      }

      const topBar = clone.querySelector(".invoice-top-bar");
      const metaGrid = clone.querySelector(".invoice-meta-grid");
      const tableEl = clone.querySelector(isAdmin ? ".admin-invoice-table" : ".invoice-table");
      const theadEl = tableEl ? tableEl.querySelector("thead") : null;
      const tbodyEl = tableEl ? tableEl.querySelector("tbody") : null;
      const rowElements = tbodyEl ? Array.from(tbodyEl.querySelectorAll("tr")) : [];
      const summarySection = clone.querySelector(isAdmin ? ".admin-profit-summary-box" : ".invoice-total-section");
      const bottomRule = clone.querySelector(".invoice-bottom-rule");

      const pages = [];

      function createPageElement() {
        const page = document.createElement("div");
        page.className = `${cardClass} folio-export-page`;
        page.style.position = "relative";
        page.style.width = `${FOLIO_WIDTH}px`;
        page.style.minWidth = `${FOLIO_WIDTH}px`;
        page.style.maxWidth = `${FOLIO_WIDTH}px`;
        page.style.height = `${FOLIO_HEIGHT}px`;
        page.style.minHeight = `${FOLIO_HEIGHT}px`;
        page.style.maxHeight = `${FOLIO_HEIGHT}px`;
        page.style.boxSizing = "border-box";
        page.style.padding = `${PAGE_PADDING_TOP}px ${PAGE_PADDING_X}px ${PAGE_PADDING_BOTTOM}px ${PAGE_PADDING_X}px`;
        page.style.background = "#ffffff";
        page.style.color = "#1e293b";
        page.style.fontFamily = "Arial, Helvetica, sans-serif";
        page.style.display = "flex";
        page.style.flexDirection = "column";
        page.style.justifyContent = "space-between";
        page.style.overflow = "hidden";
        page.style.borderRadius = "0";
        page.style.boxShadow = "none";

        const contentWrapper = document.createElement("div");
        contentWrapper.className = "folio-page-content";
        contentWrapper.style.display = "flex";
        contentWrapper.style.flexDirection = "column";
        contentWrapper.style.width = "100%";
        contentWrapper.style.flex = "1";
        contentWrapper.style.minHeight = "0";
        contentWrapper.style.boxSizing = "border-box";

        const footer = document.createElement("div");
        footer.className = "folio-export-footer";
        footer.style.display = "flex";
        footer.style.justifyContent = "space-between";
        footer.style.alignItems = "center";
        footer.style.width = "100%";
        footer.style.height = `${FOOTER_HEIGHT - 8}px`;
        footer.style.marginTop = "8px";
        footer.style.paddingTop = "6px";
        footer.style.borderTop = "1px solid #e2e8f0";
        footer.style.fontSize = "11px";
        footer.style.color = "#94a3b8";
        footer.style.fontWeight = "600";
        footer.style.boxSizing = "border-box";

        const footerLeft = document.createElement("span");
        footerLeft.textContent = "RootStock System • Leni's Nursery";
        const footerRight = document.createElement("span");
        footerRight.setAttribute("data-folio-page-indicator", "true");

        footer.appendChild(footerLeft);
        footer.appendChild(footerRight);

        page.appendChild(contentWrapper);
        page.appendChild(footer);

        staging.appendChild(page);

        return {
          pageElement: page,
          contentWrapper,
          footerRight,
          currentTable: null,
          currentTbody: null
        };
      }

      function createContinuationHeader(pageNum) {
        const headerBox = document.createElement("div");
        headerBox.className = "folio-continuation-header";
        headerBox.style.marginBottom = "14px";

        const topBarClone = document.createElement("div");
        topBarClone.className = "invoice-top-bar";
        topBarClone.style.marginBottom = "12px";
        topBarClone.style.paddingRight = "0";

        const rule = document.createElement("div");
        rule.className = "invoice-top-rule";
        topBarClone.appendChild(rule);

        const titleWrap = document.createElement("div");
        titleWrap.style.textAlign = "right";

        if (isAdmin) {
          const badge = document.createElement("div");
          badge.className = "admin-badge";
          badge.style.marginBottom = "4px";
          badge.textContent = "Admin Audit View";
          titleWrap.appendChild(badge);
        }

        const title = document.createElement("h2");
        title.className = "invoice-title";
        title.style.fontSize = "20px";
        title.innerHTML = `${isAdmin ? "ADMIN INVOICE" : "INVOICE"} <span style="font-size: 13px; font-weight: 700; color: #64748b;">(Page ${pageNum})</span>`;
        titleWrap.appendChild(title);
        topBarClone.appendChild(titleWrap);
        headerBox.appendChild(topBarClone);

        const compactMeta = document.createElement("div");
        compactMeta.className = "folio-export-header-compact";
        compactMeta.style.display = "flex";
        compactMeta.style.justifyContent = "space-between";
        compactMeta.style.alignItems = "center";
        compactMeta.style.fontSize = "12.5px";
        compactMeta.style.color = "#475569";
        compactMeta.style.paddingBottom = "10px";
        compactMeta.style.borderBottom = "1px solid #e2e8f0";

        const metaLeft = document.createElement("span");
        metaLeft.innerHTML = `<strong>${isAdmin ? "CUSTOMER" : "ISSUED TO"}:</strong> ${customerName}`;
        const metaRight = document.createElement("span");
        metaRight.innerHTML = `<strong>${isAdmin ? "ORDER NO" : "INVOICE NO"}:</strong> ${invoiceNumber} &nbsp;&bull;&nbsp; <strong>DATE:</strong> ${invoiceDate}`;

        compactMeta.appendChild(metaLeft);
        compactMeta.appendChild(metaRight);
        headerBox.appendChild(compactMeta);

        return headerBox;
      }

      function initTableOnPage(pageObj) {
        const newTable = document.createElement("table");
        newTable.className = tableEl ? tableEl.className : (isAdmin ? "admin-invoice-table" : "invoice-table");
        newTable.style.width = "100%";
        newTable.style.margin = "12px 0 16px 0";
        if (theadEl) {
          newTable.appendChild(theadEl.cloneNode(true));
        }
        const newTbody = document.createElement("tbody");
        newTable.appendChild(newTbody);
        pageObj.contentWrapper.appendChild(newTable);
        pageObj.currentTable = newTable;
        pageObj.currentTbody = newTbody;
        return newTable;
      }

      // --- Start Building Page 1 ---
      let currentPageObj = createPageElement();
      pages.push(currentPageObj);

      if (topBar) {
        const topBarClone = topBar.cloneNode(true);
        topBarClone.style.paddingRight = "0";
        currentPageObj.contentWrapper.appendChild(topBarClone);
      }
      if (metaGrid) {
        currentPageObj.contentWrapper.appendChild(metaGrid.cloneNode(true));
      }

      initTableOnPage(currentPageObj);

      const rowsToProcess = rowElements.length > 0 ? rowElements : (tbodyEl ? Array.from(tbodyEl.children) : []);

      for (let i = 0; i < rowsToProcess.length; i++) {
        const row = rowsToProcess[i];
        const rowClone = row.cloneNode(true);

        currentPageObj.currentTbody.appendChild(rowClone);

        // If adding this row exceeds available height, paginate to next page
        if (currentPageObj.contentWrapper.scrollHeight > MAX_CONTENT_HEIGHT && currentPageObj.currentTbody.children.length > 1) {
          currentPageObj.currentTbody.removeChild(rowClone);

          currentPageObj = createPageElement();
          pages.push(currentPageObj);

          currentPageObj.contentWrapper.appendChild(createContinuationHeader(pages.length));
          initTableOnPage(currentPageObj);

          currentPageObj.currentTbody.appendChild(rowClone);
        }
      }

      // Append summary section and bottom rule
      if (summarySection || bottomRule) {
        const summaryWrapper = document.createElement("div");
        summaryWrapper.className = "folio-summary-wrapper";
        if (summarySection) summaryWrapper.appendChild(summarySection.cloneNode(true));
        if (bottomRule) summaryWrapper.appendChild(bottomRule.cloneNode(true));

        currentPageObj.contentWrapper.appendChild(summaryWrapper);

        // If summary causes overflow, move it to next page
        if (currentPageObj.contentWrapper.scrollHeight > MAX_CONTENT_HEIGHT) {
          currentPageObj.contentWrapper.removeChild(summaryWrapper);

          const prevPageObj = currentPageObj;
          currentPageObj = createPageElement();
          pages.push(currentPageObj);

          currentPageObj.contentWrapper.appendChild(createContinuationHeader(pages.length));

          // Carry over last row if previous page had more than 1 row to prevent orphaned summary
          if (prevPageObj.currentTbody && prevPageObj.currentTbody.children.length > 1) {
            const lastRow = prevPageObj.currentTbody.lastElementChild;
            if (lastRow) {
              prevPageObj.currentTbody.removeChild(lastRow);
              initTableOnPage(currentPageObj);
              currentPageObj.currentTbody.appendChild(lastRow);
            }
          }

          currentPageObj.contentWrapper.appendChild(summaryWrapper);
        }
      }

      // Set page indicator numbers across all pages
      const totalPages = pages.length;
      pages.forEach((p, idx) => {
        p.footerRight.textContent = `Page ${idx + 1} of ${totalPages}`;
      });

      // Ensure all internal containers in pages allow full rendering
      staging.querySelectorAll("*").forEach(el => {
        if (el instanceof HTMLElement) {
          el.style.maxHeight = "none";
          el.style.overflow = "visible";
        }
      });

      await new Promise(resolve => requestAnimationFrame(resolve));
      await new Promise(resolve => setTimeout(resolve, 60));

      const cleanBaseName = fileName.replace(/\.png$/i, "");

      for (let i = 0; i < pages.length; i++) {
        if (buttonElement && pages.length > 1) {
          buttonElement.textContent = `Exporting page ${i + 1}/${pages.length}...`;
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
        });

        const dataUrl = canvas.toDataURL("image/png");
        const link = document.createElement("a");
        const suffix = pages.length > 1 ? `_Page_${i + 1}` : "";
        link.download = `${cleanBaseName}${suffix}.png`;
        link.href = dataUrl;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        if (pages.length > 1 && i < pages.length - 1) {
          await new Promise(r => setTimeout(r, 350));
        }
      }
    } catch (err) {
      console.error("Failed to export invoice PNG:", err);
      alert("Failed to export invoice image.");
    } finally {
      if (staging.parentNode) {
        staging.parentNode.removeChild(staging);
      }
      if (buttonElement) {
        buttonElement.disabled = false;
        buttonElement.innerHTML = originalBtnText;
      }
    }
  }

  function formatInvoiceDate(value) {
    if (!value || value === "N/A") return "N/A";
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return "N/A";
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = String(d.getFullYear()).slice(-2);
    return `${day} / ${month} / ${year}`;
  }

  function formatCurrency(val) {
    const n = Number(val) || 0;
    return `PHP ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}

/* ==========================================================================
   Customer Creation Choice Modal (Single vs Batch)
   ========================================================================== */

let customerChoiceCallbacks = {
  onChooseSingle: null,
  onChooseBatch: null
};

function openCustomerChoiceModal(callbacks = {}) {
  customerChoiceCallbacks = { ...callbacks };
  const modal = document.querySelector("[data-customer-choice-modal]");
  if (!modal) return;
  modal.removeAttribute("hidden");
  document.body.classList.add("modal-open");
}

function closeCustomerChoiceModal() {
  const modal = document.querySelector("[data-customer-choice-modal]");
  if (!modal) return;
  modal.setAttribute("hidden", "");
  document.body.classList.remove("modal-open");
}

function initializeCustomerChoiceModal() {
  const modal = document.querySelector("[data-customer-choice-modal]");
  if (!modal || modal.dataset.bound === "true") return;
  modal.dataset.bound = "true";

  const closeBtns = modal.querySelectorAll("[data-close-customer-choice]");
  closeBtns.forEach((btn) => {
    btn.addEventListener("click", closeCustomerChoiceModal);
  });

  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      closeCustomerChoiceModal();
    }
  });

  const singleCard = modal.querySelector('[data-choose-customer-type="single"]');
  const batchCard = modal.querySelector('[data-choose-customer-type="batch"]');

  if (singleCard) {
    const handleSingle = () => {
      closeCustomerChoiceModal();
      if (typeof customerChoiceCallbacks.onChooseSingle === "function") {
        customerChoiceCallbacks.onChooseSingle();
      }
    };
    singleCard.addEventListener("click", handleSingle);
    singleCard.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleSingle();
      }
    });
  }

  if (batchCard) {
    const handleBatch = () => {
      closeCustomerChoiceModal();
      if (typeof customerChoiceCallbacks.onChooseBatch === "function") {
        customerChoiceCallbacks.onChooseBatch();
      }
    };
    batchCard.addEventListener("click", handleBatch);
    batchCard.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleBatch();
      }
    });
  }
}

/* ==========================================================================
   Batch Add Customers Modal Logic
   ========================================================================== */

function initializeBatchCustomerModal(currentUser, tableBody, feedbackElement) {
  const modal = document.querySelector("[data-batch-customer-modal]");
  if (!modal) return;

  const tbody = modal.querySelector("[data-batch-customer-tbody]");
  const rowCountBadge = modal.querySelector("[data-batch-row-count]");
  const statusEl = modal.querySelector("#batch-customer-status");
  const submitBtn = modal.querySelector("[data-batch-customer-submit]");
  const submitLabel = modal.querySelector("[data-batch-submit-label]");
  const closeBtns = modal.querySelectorAll("[data-close-batch-customer]");

  let rows = [
    { firstName: "", lastName: "", contactNumber: "", address: "", leadStatus: "new" }
  ];

  const isRowNotEmpty = (r) => {
    if (!r) return false;
    return Boolean(
      (r.firstName || "").trim() ||
      (r.lastName || "").trim() ||
      (r.contactNumber || "").trim() ||
      (r.address || "").trim()
    );
  };

  const updateBadge = () => {
    if (!rowCountBadge) return;
    const nonEmptyCount = rows.filter(isRowNotEmpty).length;
    rowCountBadge.textContent = `${rows.length} row${rows.length === 1 ? '' : 's'}${nonEmptyCount > 0 ? ` (${nonEmptyCount} active)` : ''}`;
  };

  const buildRowHtml = (r, idx) => `
    <tr data-row-index="${idx}">
      <td class="batch-row-num">${idx + 1}</td>
      <td>
        <input type="text" class="batch-input" data-field="firstName" data-row-idx="${idx}" placeholder="e.g. Maria" value="${escapeCustomerHtml(r.firstName || '')}" maxlength="45">
      </td>
      <td>
        <input type="text" class="batch-input" data-field="lastName" data-row-idx="${idx}" placeholder="e.g. Santos" value="${escapeCustomerHtml(r.lastName || '')}" maxlength="45">
      </td>
      <td>
        <input type="text" class="batch-input" data-field="contactNumber" data-row-idx="${idx}" placeholder="e.g. 09171234567" value="${escapeCustomerHtml(r.contactNumber || '')}" maxlength="30">
      </td>
      <td>
        <input type="text" class="batch-input" data-field="address" data-row-idx="${idx}" placeholder="e.g. Quezon City" value="${escapeCustomerHtml(r.address || '')}" maxlength="160">
      </td>
      <td>
        <select class="batch-input batch-select" data-field="leadStatus" data-row-idx="${idx}">
          <option value="new" ${(r.leadStatus || 'new') === 'new' ? 'selected' : ''}>NEW</option>
          <option value="no_reply" ${r.leadStatus === 'no_reply' ? 'selected' : ''}>NO REPLY</option>
          <option value="converted" ${r.leadStatus === 'converted' ? 'selected' : ''}>CONVERTED</option>
        </select>
      </td>
    </tr>
  `;

  const checkRowDuplicate = (r, rowIndex) => {
    if (!r) return null;
    const normFullName = getCustomerNormalizedFullName(r.firstName, r.lastName);
    if (!normFullName) return null;

    // Check against existing database customers
    const dbMatch = customersPageState.customers.find(c => {
      const cNorm = getCustomerNormalizedFullName(c.firstName, c.lastName) || (c.fullName ? c.fullName.trim().toLowerCase().replace(/\s+/g, " ") : "");
      return cNorm === normFullName;
    });

    if (dbMatch) {
      const displayName = `${r.firstName || ''} ${r.lastName || ''}`.trim();
      return {
        type: "database",
        displayName,
        message: `Customer "${displayName}" already exists in records.`
      };
    }

    // Check against other active rows in the batch
    for (let i = 0; i < rows.length; i++) {
      if (i === rowIndex) continue;
      const otherRow = rows[i];
      const otherNorm = getCustomerNormalizedFullName(otherRow?.firstName, otherRow?.lastName);
      if (otherNorm && otherNorm === normFullName) {
        const displayName = `${r.firstName || ''} ${r.lastName || ''}`.trim();
        return {
          type: "batch",
          displayName,
          message: `Duplicate customer "${displayName}" appears multiple times in batch.`
        };
      }
    }

    return null;
  };

  const validateAndHighlightDuplicates = () => {
    let firstDuplicateError = null;

    rows.forEach((r, idx) => {
      const tr = tbody?.querySelector(`tr[data-row-index="${idx}"]`);
      const firstInput = tr?.querySelector('input[data-field="firstName"]');
      const lastInput = tr?.querySelector('input[data-field="lastName"]');
      const dup = checkRowDuplicate(r, idx);

      if (dup) {
        if (!firstDuplicateError) {
          firstDuplicateError = dup;
        }
        firstInput?.classList.add("is-duplicate-name");
        lastInput?.classList.add("is-duplicate-name");
        tr?.classList.add("has-duplicate-customer");
      } else {
        firstInput?.classList.remove("is-duplicate-name");
        lastInput?.classList.remove("is-duplicate-name");
        tr?.classList.remove("has-duplicate-customer");
      }
    });

    if (firstDuplicateError) {
      renderStatus(statusEl, firstDuplicateError.message, "is-error");
      if (submitBtn) submitBtn.disabled = true;
      return true;
    } else {
      if (submitBtn) submitBtn.disabled = false;
      renderStatus(statusEl, "", "");
      return false;
    }
  };

  const handleInputChange = (e) => {
    const input = e.target;
    const idx = Number(input.dataset.rowIdx);
    const field = input.dataset.field;
    if (rows[idx]) {
      rows[idx][field] = input.value;
    }
    updateBadge();

    const hasAnyDuplicate = validateAndHighlightDuplicates();
    const isCurrentRowDuplicate = Boolean(checkRowDuplicate(rows[idx], idx));

    // When the last row is inputted, automatically add a new row
    // PREVENT from being added automatically even before hitting add button if duplicate with database customer
    if (idx === rows.length - 1 && isRowNotEmpty(rows[idx]) && !isCurrentRowDuplicate && !hasAnyDuplicate) {
      addNewRow();
    }
  };

  const handleInputKeydown = (e) => {
    const input = e.target;
    const idx = Number(input.dataset.rowIdx);
    const field = input.dataset.field;
    const isCurrentRowDuplicate = Boolean(checkRowDuplicate(rows[idx], idx));

    if (e.key === "Enter") {
      e.preventDefault();
      if (idx === rows.length - 1 && isRowNotEmpty(rows[idx]) && !isCurrentRowDuplicate) {
        addNewRow();
      }
      const nextRowFirstInput = tbody?.querySelector(`tr[data-row-index="${idx + 1}"] input[data-field="firstName"]`);
      if (nextRowFirstInput) {
        nextRowFirstInput.focus();
      }
    } else if (e.key === "Tab" && !e.shiftKey && field === "leadStatus") {
      if (idx === rows.length - 1 && isRowNotEmpty(rows[idx]) && !isCurrentRowDuplicate) {
        addNewRow();
      }
    }
  };

  const bindRowElement = (tr) => {
    tr.querySelectorAll("input[data-field], select[data-field]").forEach(input => {
      const evt = input.tagName === "SELECT" ? "change" : "input";
      input.addEventListener(evt, handleInputChange);
      input.addEventListener("keydown", handleInputKeydown);
    });
  };

  const addNewRow = () => {
    const newIdx = rows.length;
    rows.push({ firstName: "", lastName: "", contactNumber: "", address: "", leadStatus: "new" });

    if (tbody) {
      const tr = document.createElement("tr");
      tr.setAttribute("data-row-index", newIdx);
      tr.innerHTML = `
        <td class="batch-row-num">${newIdx + 1}</td>
        <td>
          <input type="text" class="batch-input" data-field="firstName" data-row-idx="${newIdx}" placeholder="e.g. Maria" value="" maxlength="45">
        </td>
        <td>
          <input type="text" class="batch-input" data-field="lastName" data-row-idx="${newIdx}" placeholder="e.g. Santos" value="" maxlength="45">
        </td>
        <td>
          <input type="text" class="batch-input" data-field="contactNumber" data-row-idx="${newIdx}" placeholder="e.g. 09171234567" value="" maxlength="30">
        </td>
        <td>
          <input type="text" class="batch-input" data-field="address" data-row-idx="${newIdx}" placeholder="e.g. Quezon City" value="" maxlength="160">
        </td>
        <td>
          <select class="batch-input batch-select" data-field="leadStatus" data-row-idx="${newIdx}">
            <option value="new" selected>NEW</option>
            <option value="no_reply">NO REPLY</option>
            <option value="converted">CONVERTED</option>
          </select>
        </td>
      `;
      tbody.appendChild(tr);
      bindRowElement(tr);
    }
    updateBadge();
  };

  const renderGrid = () => {
    if (!tbody) return;
    tbody.innerHTML = rows.map((r, idx) => buildRowHtml(r, idx)).join("");
    updateBadge();
    tbody.querySelectorAll("tr").forEach(tr => bindRowElement(tr));
  };

  const openBatchModal = () => {
    renderStatus(statusEl, "", "");
    rows = [
      { firstName: "", lastName: "", contactNumber: "", address: "", leadStatus: "new" }
    ];
    renderGrid();
    if (submitBtn) submitBtn.disabled = false;
    modal.removeAttribute("hidden");
    document.body.classList.add("modal-open");
    tbody?.querySelector("input")?.focus();
  };

  const closeBatchModal = () => {
    modal.setAttribute("hidden", "");
    document.body.classList.remove("modal-open");
    renderStatus(statusEl, "", "");
  };

  customersPageState.openBatchModal = openBatchModal;
  customersPageState.closeBatchModal = closeBatchModal;

  closeBtns.forEach(btn => btn.addEventListener("click", closeBatchModal));

  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      closeBatchModal();
    }
  });

  // Submit Batch
  submitBtn?.addEventListener("click", async () => {
    renderStatus(statusEl, "", "");

    if (validateAndHighlightDuplicates()) {
      return;
    }

    const activeRows = rows.map((r, i) => ({
      index: i + 1,
      firstName: (r.firstName || "").trim(),
      lastName: (r.lastName || "").trim(),
      contactNumber: (r.contactNumber || "").trim(),
      address: (r.address || "").trim(),
      leadStatus: (r.leadStatus || "new").trim()
    })).filter(r => r.firstName || r.lastName || r.contactNumber || r.address);

    if (activeRows.length === 0) {
      renderStatus(statusEl, "Please enter at least one customer row.", "is-error");
      return;
    }

    const seenNames = new Set();
    for (const r of activeRows) {
      if (!r.firstName && !r.lastName) {
        renderStatus(statusEl, `Row ${r.index}: At least First Name or Last Name is required.`, "is-error");
        return;
      }
      if (r.firstName.length > 45 || r.lastName.length > 45) {
        renderStatus(statusEl, `Row ${r.index}: Customer names must be 45 characters or fewer.`, "is-error");
        return;
      }
      if (r.contactNumber && r.contactNumber.length > 30) {
        renderStatus(statusEl, `Row ${r.index}: Contact number must be 30 characters or fewer.`, "is-error");
        return;
      }
      if (r.address && r.address.length > 160) {
        renderStatus(statusEl, `Row ${r.index}: Address must be 160 characters or fewer.`, "is-error");
        return;
      }

      const displayName = `${r.firstName} ${r.lastName}`.trim();
      const normFullName = getCustomerNormalizedFullName(r.firstName, r.lastName);

      if (normFullName) {
        if (seenNames.has(normFullName)) {
          renderStatus(statusEl, `Duplicate customer "${displayName}" appears multiple times in batch.`, "is-error");
          return;
        }
        seenNames.add(normFullName);

        const isDbDup = customersPageState.customers.some(c => {
          const cNorm = getCustomerNormalizedFullName(c.firstName, c.lastName) || (c.fullName ? c.fullName.trim().toLowerCase().replace(/\s+/g, " ") : "");
          return cNorm === normFullName;
        });
        if (isDbDup) {
          renderStatus(statusEl, `Customer "${displayName}" already exists in records.`, "is-error");
          return;
        }
      }
    }

    const payload = {
      customers: activeRows.map(r => ({
        firstName: r.firstName || "N/A",
        lastName: r.lastName || "N/A",
        contactNumber: r.contactNumber || "N/A",
        address: r.address || "N/A",
        leadStatus: r.leadStatus || "new"
      }))
    };

    submitBtn.disabled = true;
    if (submitLabel) submitLabel.textContent = "Adding Customers...";

    try {
      const response = await fetch(`${ROOTSTOCK_API_BASE}/api/customers/batch`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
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
        renderStatus(statusEl, result.message || "Failed to add batch customers.", "is-error");
        return;
      }

      if (Array.isArray(result?.data)) {
        customersPageState.customers = [...result.data, ...customersPageState.customers];
        renderCustomersTable(tableBody, feedbackElement);
      }

      const successMsg = result.message || `Successfully added ${activeRows.length} customer(s).`;
      renderStatus(statusEl, successMsg, "is-success");
      renderStatus(feedbackElement, successMsg, "is-success");

      rows = [
        { firstName: "", lastName: "", contactNumber: "", address: "", leadStatus: "new" }
      ];

      setTimeout(() => {
        closeBatchModal();
      }, 700);
    } catch (err) {
      renderStatus(statusEl, "Unable to reach server to save batch customers.", "is-error");
    } finally {
      submitBtn.disabled = false;
      if (submitLabel) submitLabel.textContent = "Add All Customers";
    }
  });

  renderGrid();
}


