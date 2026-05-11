const customersPageState = {
  customers: [],
  query: "",
  canManageCustomers: false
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
      // Customer search runs against the in-memory list to keep the UI snappy.
      customersPageState.query = searchInput.value.trim();
      renderCustomersTable(tableBody, feedbackElement);
    });
  }

  initializeCustomerModal(currentUser, tableBody, feedbackElement);
  bindCustomerTableActions(tableBody, feedbackElement);
  await loadCustomersData(tableBody, feedbackElement);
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

  if (form.dataset.statusInputsBound !== "true") {
    form.dataset.statusInputsBound = "true";
    trackedInputs.forEach((input) => {
      input.addEventListener("input", () => {
        // Remove old validation messages once the user changes any affected field.
        renderStatus(statusElement, "", "");
      });
    });
  }

  const configureCreateMode = () => {
    modalState.mode = "create";
    modalState.customerId = null;
    form.reset();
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
    const validationError = validateCustomerPayload(payload);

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

function bindCustomerTableActions(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement) || tableBody.dataset.boundCustomerActions === "true") {
    return;
  }

  tableBody.dataset.boundCustomerActions = "true";
  tableBody.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const actionButton = event.target.closest("[data-customer-action]");

    if (!(actionButton instanceof HTMLButtonElement)) {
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
      tableBody.innerHTML = '<tr><td colspan="5">Unable to load customers.</td></tr>';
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
    tableBody.innerHTML = '<tr><td colspan="5">Unable to reach the API.</td></tr>';
  }
}

function renderCustomersLoadingState(tableBody) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  tableBody.innerHTML = '<tr><td colspan="5">Loading customers...</td></tr>';
}

function renderCustomersTable(tableBody, feedbackElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  const filteredCustomers = getFilteredCustomers();

  if (customersPageState.customers.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="5">No customers found.</td></tr>';
    return;
  }

  if (filteredCustomers.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="5">No customers match your search.</td></tr>';
    return;
  }

  renderStatus(feedbackElement, "", "");
  tableBody.innerHTML = filteredCustomers
    .map((customer) => buildCustomerRowMarkup(customer))
    .join("");
}

function getFilteredCustomers() {
  const normalizedQuery = customersPageState.query.trim().toLowerCase();

  if (!normalizedQuery) {
    return customersPageState.customers;
  }

  return customersPageState.customers.filter((customer) => {
    const normalizedCustomer = normalizeCustomer(customer);

    return normalizedCustomer.fullName.toLowerCase().includes(normalizedQuery)
      || normalizedCustomer.contactNumber.toLowerCase().includes(normalizedQuery)
      || normalizedCustomer.address.toLowerCase().includes(normalizedQuery);
  });
}

function buildCustomerRowMarkup(customer) {
  const normalizedCustomer = normalizeCustomer(customer);
  const fullName = escapeCustomerHtml(normalizedCustomer.fullName);
  const contactNumber = escapeCustomerHtml(normalizedCustomer.contactNumber);
  const address = escapeCustomerHtml(normalizedCustomer.address);
  const actionMarkup = customersPageState.canManageCustomers
    ? `<button class="user-action-button" type="button" data-customer-action="edit" data-customer-id="${normalizedCustomer.customerId}">Edit</button>`
    : `<span class="customer-action-placeholder">-</span>`;

  return `
    <tr>
      <td><input type="checkbox" aria-label="Select customer ${fullName}"></td>
      <td>${fullName}</td>
      <td>${contactNumber}</td>
      <td>${address}</td>
      <td>${actionMarkup}</td>
    </tr>
  `;
}

function getCustomerPayload(form) {
  return {
    firstName: form.elements.firstName.value.trim(),
    lastName: form.elements.lastName.value.trim(),
    contactNumber: form.elements.contactNumber.value.trim(),
    address: form.elements.address.value.trim()
  };
}

function validateCustomerPayload(payload) {
  if (!payload.firstName) {
    return {
      fieldName: "firstName",
      message: "Enter a first name."
    };
  }

  if (payload.firstName.length > 45) {
    return {
      fieldName: "firstName",
      message: "First name must be 45 characters or fewer."
    };
  }

  if (!payload.lastName) {
    return {
      fieldName: "lastName",
      message: "Enter a last name."
    };
  }

  if (payload.lastName.length > 45) {
    return {
      fieldName: "lastName",
      message: "Last name must be 45 characters or fewer."
    };
  }

  if (!payload.contactNumber) {
    return {
      fieldName: "contactNumber",
      message: "Enter a contact number."
    };
  }

  if (payload.contactNumber.length > 30) {
    return {
      fieldName: "contactNumber",
      message: "Contact number must be 30 characters or fewer."
    };
  }

  if (!payload.address) {
    return {
      fieldName: "address",
      message: "Enter a customer address."
    };
  }

  if (payload.address.length > 160) {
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

function normalizeCustomer(customer) {
  const firstName = String(customer.firstName ?? customer.FirstName ?? "").trim();
  const lastName = String(customer.lastName ?? customer.LastName ?? "").trim();
  const fullName = String(customer.fullName ?? customer.FullName ?? `${firstName} ${lastName}`).trim();

  return {
    customerId: getCustomerId(customer),
    firstName,
    lastName,
    fullName,
    contactNumber: String(customer.contactNumber ?? customer.ContactNumber ?? "").trim(),
    address: String(customer.address ?? customer.Address ?? "").trim()
  };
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
