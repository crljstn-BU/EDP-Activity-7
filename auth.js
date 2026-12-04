const ROOTSTOCK_API_BASE =
  window.location.port === "5096" ? window.location.origin : "http://localhost:5096";
const ROOTSTOCK_USER_STORAGE_KEY = "rootstockUser";
const notificationsPageState = {
  requests: []
};
const usersPageState = {
  query: "",
  users: [],
  sortRules: []
};

document.addEventListener("DOMContentLoaded", () => {
  initializePasswordToggles();

  const currentUser = getStoredUser();
  // Re-apply the last known user immediately so protected UI can render before the profile refresh completes.
  initializeAuthenticatedApp(currentUser);

  const authForm = document.querySelector("[data-auth-form]");

  if (authForm) {
    initializeAuthForm(authForm);
  }

  const recoveryForm = document.querySelector("[data-recovery-form]");

  if (recoveryForm) {
    initializeRecoveryForm(recoveryForm);
  }

  const adminUserForm = document.querySelector("[data-admin-user-form]");

  if (adminUserForm) {
    initializeAdminUserForm(adminUserForm, currentUser);
  }

  if (document.querySelector("[data-users-table-body]")) {
    void initializeUsersPage(currentUser);
  }

  const profileForm = document.querySelector("[data-profile-form]");

  if (profileForm) {
    initializeProfileForm(profileForm, currentUser);
  }
});

function initializeAuthForm(form) {
  const mode = form.getAttribute("data-auth-form");
  const statusElement = form.querySelector(".form-status");
  const submitButton = form.querySelector('button[type="submit"]');
  const trackedInputs = Array.from(form.querySelectorAll("input[name]"));

  trackedInputs.forEach((input) => {
    input.addEventListener("input", () => {
      renderStatus(statusElement, "", "");
    });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const payload = getPayload(mode, form);
    const validationError = validatePayload(mode, payload);

    renderStatus(statusElement, "", "");

    if (validationError) {
      focusField(form, validationError.fieldName);
      renderStatus(statusElement, validationError.message, "is-error");
      return;
    }

    const originalButtonLabel = submitButton ? submitButton.textContent : "";

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = mode === "register" ? "Registering..." : "Logging in...";
    }

    try {
      const response = await fetch(`${ROOTSTOCK_API_BASE}/api/auth/${mode}`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const result = await readJsonResponse(response, "The server returned an unreadable response.");

      if (!response.ok) {
        const serverError = firstServerError(result.errors);

        if (serverError) {
          focusField(form, serverError.fieldName);
        }

        renderStatus(
          statusElement,
          serverError?.message || result.message || "Please try again.",
          "is-error"
        );
        return;
      }

      renderStatus(statusElement, result.message || "Success.", "is-success");

      if (mode === "login") {
        if (result.data) {
          setStoredUser(result.data);
        }

        window.setTimeout(() => {
          // Inventory acts as the authenticated landing page for both admins and staff.
          window.location.href = "inventory.html";
        }, 700);

        return;
      }

      form.reset();
      window.setTimeout(() => {
        window.location.href = "index.html";
      }, 1200);
    } catch {
      renderStatus(
        statusElement,
        "Unable to reach the C# API. Start RootStock.Api and try again.",
        "is-error"
      );
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = originalButtonLabel;
      }
    }
  });
}

function initializeAuthenticatedApp(currentUser) {
  bindLogoutLinks();

  if (currentUser) {
    applyRoleVisibility(currentUser);
    applyHomeLink(currentUser);
    populateUserChrome(currentUser);
  }
}

function initializeRecoveryForm(form) {
  const statusElement = document.getElementById("recovery-status");
  const submitButton = form.querySelector('button[type="submit"]');
  const trackedInputs = Array.from(form.querySelectorAll("input[name]"));

  trackedInputs.forEach((input) => {
    input.addEventListener("input", () => {
      renderStatus(statusElement, "", "");
    });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const payload = {
      email: form.elements.email.value.trim()
    };
    const validationError = validateRecoveryPayload(payload);

    renderStatus(statusElement, "", "");

    if (validationError) {
      focusField(form, validationError.fieldName);
      renderStatus(statusElement, validationError.message, "is-error");
      return;
    }

    const originalButtonLabel = submitButton ? submitButton.textContent : "";

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Sending...";
    }

    try {
      const response = await fetch(`${ROOTSTOCK_API_BASE}/api/auth/password-reset-requests`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const result = await readJsonResponse(response, "The server returned an unreadable response.");

      if (!response.ok) {
        const serverError = firstServerError(result.errors);

        if (serverError) {
          focusField(form, serverError.fieldName);
        }

        renderStatus(
          statusElement,
          serverError?.message || result.message || "Unable to send your password reset request.",
          "is-error"
        );
        return;
      }

      form.reset();
      renderStatus(statusElement, result.message || "Password reset request sent successfully.", "is-success");
    } catch {
      renderStatus(
        statusElement,
        "Unable to reach the C# API. Start RootStock.Api and try again.",
        "is-error"
      );
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = originalButtonLabel;
      }
    }
  });
}

async function initializeUsersPage(currentUser) {
  const tableBody = document.querySelector("[data-users-table-body]");
  const feedbackElement = document.querySelector("[data-users-feedback]");
  const searchInput = document.querySelector("[data-users-search]");

  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  usersPageState.users = [];
  usersPageState.query = searchInput instanceof HTMLInputElement ? searchInput.value.trim() : "";

  if (searchInput instanceof HTMLInputElement && searchInput.dataset.bound !== "true") {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", () => {
      usersPageState.query = searchInput.value.trim();
      renderCurrentUsersTable(tableBody, feedbackElement);
    });
  }

  const thead = document.querySelector(".users-table thead");
  if (thead && window.RootStockTableSort) {
    window.RootStockTableSort.bindHeaderClicks(thead, usersPageState.sortRules, () => {
      renderCurrentUsersTable(tableBody, feedbackElement);
    });
  }

  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/admin/users`, {
      method: "GET",
      credentials: "include"
    });

    const result = await readJsonResponse(response, "Unable to load users.");

    if (response.status === 401) {
      handleSignedOutState();
      return;
    }

    if (response.status === 403) {
      // Keep the page usable for non-admins by showing a message instead of hard failing.
      renderUsersMessage(tableBody, result.message || "Only the admin can manage users.");
      return;
    }

    if (!response.ok || !Array.isArray(result.data)) {
      renderUsersMessage(tableBody, result.message || "Unable to load users.");
      return;
    }

    usersPageState.users = result.data;
    renderCurrentUsersTable(tableBody, feedbackElement);
  } catch {
    renderUsersMessage(tableBody, "Unable to reach the C# API. Start RootStock.Api and try again.");
  }
}

function initializeAdminUserForm(form, currentUser) {
  const modal = document.querySelector("[data-add-user-modal]");
  const openButton = document.querySelector("[data-open-add-user]");
  const closeButtons = document.querySelectorAll("[data-close-add-user]");
  const statusElement = document.getElementById("admin-user-status");
  const pageStatusElement = document.querySelector("[data-users-feedback]");
  const titleElement = document.querySelector("[data-admin-user-title]");
  const submitLabel = document.querySelector("[data-admin-user-submit-label]");
  const submitButton = form.querySelector('button[type="submit"]');
  const tableBody = document.querySelector("[data-users-table-body]");
  const passwordFields = Array.from(form.querySelectorAll("[data-admin-password-field]"));
  const passwordInputs = ["password", "confirmPassword"]
    .map((fieldName) => form.elements.namedItem(fieldName))
    .filter((input) => input instanceof HTMLInputElement);
  const trackedInputs = Array.from(form.querySelectorAll("input[name], select[name]"));
  const modalState = {
    mode: "create",
    userId: null
  };
  let canOpenModal = false;

  modal?.setAttribute("hidden", "");
  document.body.classList.remove("modal-open");
  window.setTimeout(() => {
    // Delay activation slightly so the opening click cannot immediately retrigger modal logic.
    canOpenModal = true;
  }, 250);

  trackedInputs.forEach((input) => {
    input.addEventListener("input", () => {
      renderStatus(statusElement, "", "");
    });
    input.addEventListener("change", () => {
      renderStatus(statusElement, "", "");
    });
  });

  function setPasswordFieldVisibility(isVisible) {
    passwordFields.forEach((field) => {
      field.hidden = !isVisible;
    });

    passwordInputs.forEach((input) => {
      input.required = isVisible;

      if (!isVisible) {
        input.value = "";
      }
    });
  }

  function configureCreateMode() {
    modalState.mode = "create";
    modalState.userId = null;
    form.reset();
    setPasswordFieldVisibility(true);
    renderStatus(statusElement, "", "");

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Add User";
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Create User";
    }
  }

  function configureEditMode(user) {
    modalState.mode = "edit";
    modalState.userId = user.userId;
    form.reset();
    setPasswordFieldVisibility(false);
    renderStatus(statusElement, "", "");

    if (form.elements.email instanceof HTMLInputElement) {
      form.elements.email.value = user.email || "";
    }

    if (form.elements.fullName instanceof HTMLInputElement) {
      form.elements.fullName.value = user.fullName || combineName(user.firstName, user.lastName);
    }

    if (titleElement instanceof HTMLElement) {
      titleElement.textContent = "Edit User";
    }

    if (submitLabel instanceof HTMLElement) {
      submitLabel.textContent = "Save Changes";
    }
  }

  function openModal() {
    modal?.removeAttribute("hidden");
    document.body.classList.add("modal-open");
    form.elements.email?.focus();
  }

  function closeModal() {
    closeAdminUserModal(form, modal, statusElement);
    configureCreateMode();
  }

  configureCreateMode();

  openButton?.addEventListener("click", () => {
    if (!canOpenModal) {
      return;
    }

    renderStatus(pageStatusElement, "", "");
    configureCreateMode();
    openModal();
  });

  closeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      closeModal();
    });
  });

  modal?.addEventListener("click", (event) => {
    if (event.target === modal) {
      closeModal();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal && !modal.hasAttribute("hidden")) {
      closeModal();
    }
  });

  if (tableBody instanceof HTMLElement) {
    tableBody.addEventListener("click", async (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }

      const actionButton = event.target.closest("[data-user-action]");

      if (!(actionButton instanceof HTMLButtonElement)) {
        return;
      }

      const row = actionButton.closest("tr[data-user-id]");
      const user = getUserFromRow(row);

      if (!user) {
        return;
      }

      renderStatus(pageStatusElement, "", "");

      if (actionButton.dataset.userAction === "edit") {
        configureEditMode(user);
        openModal();
        return;
      }

      if (actionButton.dataset.userAction !== "delete") {
        return;
      }

      const confirmed = window.confirm(
        `Delete ${user.username || user.email} permanently? This action cannot be undone.`
      );

      if (!confirmed) {
        return;
      }

      setUserRowBusy(row, true);
      const result = await deleteUser(user.userId, pageStatusElement);

      if (result.success) {
        removeUserRow(tableBody, user.userId, pageStatusElement);
        return;
      }

      setUserRowBusy(row, false);
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const payload = getAdminUserPayload(form, modalState.mode);
    const validationError = validateAdminUserPayload(payload, {
      requirePassword: modalState.mode === "create"
    });

    renderStatus(statusElement, "", "");

    if (validationError) {
      focusField(form, validationError.fieldName);
      renderStatus(statusElement, validationError.message, "is-error");
      return;
    }

    const confirmationMessage =
      modalState.mode === "create"
        ? `Create this user?\n\nEmail: ${payload.email}\nFull Name: ${payload.fullName}\nStatus: ${capitalizeStatus(payload.status)}`
        : `Save changes for ${payload.fullName}?\n\nEmail: ${payload.email}`;

    const confirmed = window.confirm(confirmationMessage);

    if (!confirmed) {
      return;
    }

    const originalButtonLabel = submitLabel instanceof HTMLElement
      ? submitLabel.textContent
      : submitButton?.textContent || "";

    if (submitButton) {
      submitButton.disabled = true;

      if (submitLabel instanceof HTMLElement) {
        submitLabel.textContent = modalState.mode === "create" ? "Creating..." : "Saving...";
      }
    }

    try {
      const endpoint =
        modalState.mode === "create"
          ? `${ROOTSTOCK_API_BASE}/api/admin/users`
          : `${ROOTSTOCK_API_BASE}/api/admin/users/${modalState.userId}`;
      const method = modalState.mode === "create" ? "POST" : "PUT";
      const response = await fetch(endpoint, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const result = await readJsonResponse(response, "The server returned an unreadable response.");

      if (response.status === 401) {
        handleSignedOutState();
        return;
      }

      if (response.status === 403) {
        renderStatus(
          statusElement,
          result.message || `Only admins can ${modalState.mode === "create" ? "create" : "edit"} users.`,
          "is-error"
        );
        return;
      }

      if (!response.ok) {
        const serverError = firstServerError(result.errors);

        if (serverError) {
          focusField(form, serverError.fieldName);
        }

        renderStatus(
          statusElement,
          serverError?.message || result.message || "Unable to create user.",
          "is-error"
        );
        return;
      }

      if (result.data && tableBody) {
        if (modalState.mode === "create") {
          prependUserRow(tableBody, result.data, pageStatusElement);
        } else {
          replaceUserRow(tableBody, result.data, pageStatusElement);
        }
      }

      renderStatus(
        statusElement,
        result.message || (modalState.mode === "create" ? "User created successfully." : "User updated successfully."),
        "is-success"
      );
      renderStatus(pageStatusElement, result.message || "User saved successfully.", "is-success");

      window.setTimeout(() => {
        closeModal();
      }, 700);
    } catch {
      renderStatus(
        statusElement,
        "Unable to reach the C# API. Start RootStock.Api and try again.",
        "is-error"
      );
    } finally {
      if (submitButton) {
        submitButton.disabled = false;

        if (submitLabel instanceof HTMLElement) {
          submitLabel.textContent = originalButtonLabel || "";
        }
      }
    }
  });
}

function initializeProfileForm(form, currentUser) {
  const statusElement = document.getElementById("profile-status");
  const actionButton = document.querySelector("[data-profile-action]");
  const deactivateButton = document.querySelector("[data-profile-deactivate]");
  const deleteButton = document.querySelector("[data-profile-delete]");
  const staffActions = document.querySelector("[data-staff-profile-actions]");
  const editableInputs = Array.from(form.querySelectorAll("[data-profile-editable='true']"));
  let isEditing = false;

  applyBasicProfileData(form, currentUser);
  populateProfilePage(form, currentUser);
  syncProfileActionVisibility(currentUser, staffActions, deactivateButton, deleteButton);
  initializeProfileViewNavigation(currentUser);
  initializeAdminNotifications(currentUser);

  void loadProfileData(form, statusElement, currentUser);

  if (!(actionButton instanceof HTMLButtonElement)) {
    return;
  }

  actionButton.addEventListener("click", async () => {
    renderStatus(statusElement, "", "");

    if (!isEditing) {
      isEditing = true;
      setProfileEditing(form, editableInputs, actionButton, true);
      editableInputs[0]?.focus();
      return;
    }

    const payload = getProfilePayload(form);
    const validationError = validateProfilePayload(payload);

    if (validationError) {
      focusField(form, validationError.fieldName);
      renderStatus(statusElement, validationError.message, "is-error");
      return;
    }

    const originalButtonLabel = actionButton.textContent;
    actionButton.disabled = true;
    actionButton.textContent = "Saving...";

    try {
      const response = await fetch(`${ROOTSTOCK_API_BASE}/api/profile/me`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const result = await readJsonResponse(response, "The server returned an unreadable response.");

      if (response.status === 401) {
        handleSignedOutState();
        return;
      }

      if (!response.ok) {
        const serverError = firstServerError(result.errors);

        if (serverError) {
          focusField(form, serverError.fieldName);
        }

        renderStatus(
          statusElement,
          serverError?.message || result.message || "Unable to save your profile.",
          "is-error"
        );
        return;
      }

      const mergedUser = mergeUserData(getStoredUser(), result.data);

      setProfileEditing(form, editableInputs, actionButton, false);
      isEditing = false;
      applyRoleVisibility(mergedUser);
      applyHomeLink(mergedUser);
      populateUserChrome(mergedUser);
      populateProfilePage(form, mergedUser);
      syncProfileActionVisibility(mergedUser, staffActions, deactivateButton, deleteButton);
      initializeProfileViewNavigation(mergedUser);
      renderStatus(statusElement, result.message || "Profile saved successfully.", "is-success");
    } catch {
      renderStatus(
        statusElement,
        "Unable to save your profile right now. Please try again.",
        "is-error"
      );
    } finally {
      actionButton.disabled = false;
      if (actionButton.textContent === "Saving...") {
        actionButton.textContent = originalButtonLabel || "Save Changes";
      }
    }
  });

  if (deactivateButton instanceof HTMLButtonElement) {
    deactivateButton.addEventListener("click", async () => {
      if (isEditing || actionButton.disabled) {
        renderStatus(statusElement, "Save or leave edit mode before changing account access.", "is-error");
        return;
      }

      if (!window.confirm("Deactivate this staff account? You will be signed out right away.")) {
        return;
      }

      await handleSelfServiceAccountAction({
        button: deactivateButton,
        siblingButton: deleteButton,
        statusElement,
        endpoint: `${ROOTSTOCK_API_BASE}/api/profile/me/deactivate`,
        method: "POST",
        loadingText: "Deactivating...",
        fallbackError: "Unable to deactivate your account right now."
      });
    });
  }

  if (deleteButton instanceof HTMLButtonElement) {
    deleteButton.addEventListener("click", async () => {
      if (isEditing || actionButton.disabled) {
        renderStatus(statusElement, "Save or leave edit mode before changing account access.", "is-error");
        return;
      }

      if (!window.confirm("Delete this staff account permanently? This action cannot be undone.")) {
        return;
      }

      await handleSelfServiceAccountAction({
        button: deleteButton,
        siblingButton: deactivateButton,
        statusElement,
        endpoint: `${ROOTSTOCK_API_BASE}/api/profile/me`,
        method: "DELETE",
        loadingText: "Deleting...",
        fallbackError: "Unable to delete your account right now."
      });
    });
  }
}

async function loadProfileData(form, statusElement, currentUser) {
  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/profile/me`, {
      method: "GET",
      credentials: "include"
    });

    const result = await readJsonResponse(response, "Unable to load profile details.");

    if (response.status === 401) {
      handleSignedOutState();
      return;
    }

    if (!response.ok) {
      renderStatus(statusElement, result.message || "Unable to load profile details.", "is-error");
      return;
    }

    const mergedUser = mergeUserData(currentUser, result.data);
    applyRoleVisibility(mergedUser);
    applyHomeLink(mergedUser);
    populateUserChrome(mergedUser);
    populateProfilePage(form, mergedUser);
    syncProfileActionVisibility(
      mergedUser,
      document.querySelector("[data-staff-profile-actions]"),
      document.querySelector("[data-profile-deactivate]"),
      document.querySelector("[data-profile-delete]")
    );
    initializeProfileViewNavigation(mergedUser);
    initializeAdminNotifications(mergedUser);
  } catch {
    renderStatus(
      statusElement,
      "Unable to load your saved profile details right now.",
      "is-error"
    );
  }
}

function getPayload(mode, form) {
  return mode === "register" ? getRegisterPayload(form) : getLoginPayload(form);
}

function getLoginPayload(form) {
  return {
    loginIdentifier: form.elements.loginIdentifier.value.trim(),
    password: form.elements.password.value
  };
}

function getRegisterPayload(form) {
  return {
    email: form.elements.email.value.trim(),
    password: form.elements.password.value
  };
}

function getProfilePayload(form) {
  return {
    name: form.elements.name.value.trim(),
    phoneNumber: form.elements.phoneNumber.value.trim(),
    address: form.elements.address.value.trim()
  };
}

function getAdminUserPayload(form, mode = "create") {
  const payload = {
    email: form.elements.email.value.trim(),
    fullName: form.elements.fullName.value.trim()
  };

  if (mode === "create") {
    payload.password = form.elements.password.value;
    payload.confirmPassword = form.elements.confirmPassword.value;
    payload.status = "active";
  }

  return payload;
}

function validatePayload(mode, payload) {
  return mode === "register" ? validateRegistration(payload) : validateLogin(payload);
}

function validateLogin(payload) {
  if (!payload.loginIdentifier) {
    return {
      fieldName: "loginIdentifier",
      message: "Username or email is required."
    };
  }

  if (!payload.password) {
    return {
      fieldName: "password",
      message: "Password is required."
    };
  }

  return null;
}

function validateRegistration(payload) {
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!payload.email) {
    return {
      fieldName: "email",
      message: "Email is required."
    };
  }

  if (!emailPattern.test(payload.email)) {
    return {
      fieldName: "email",
      message: "Enter a valid email address."
    };
  }

  if (payload.email.length > 255) {
    return {
      fieldName: "email",
      message: "Email must not exceed 255 characters."
    };
  }

  if (!payload.password) {
    return {
      fieldName: "password",
      message: "Password is required."
    };
  }

  if (payload.password.length < 8) {
    return {
      fieldName: "password",
      message: "Password must be at least 8 characters long."
    };
  }

  if (payload.password.length > 128) {
    return {
      fieldName: "password",
      message: "Password must not exceed 128 characters."
    };
  }

  if (!/[a-z]/.test(payload.password)) {
    return {
      fieldName: "password",
      message: "Password must include at least one lowercase letter."
    };
  }

  if (!/[A-Z]/.test(payload.password)) {
    return {
      fieldName: "password",
      message: "Password must include at least one uppercase letter."
    };
  }

  if (!/\d/.test(payload.password)) {
    return {
      fieldName: "password",
      message: "Password must include at least one number."
    };
  }

  return null;
}

function validateProfilePayload(payload) {
  if (payload.name.length > 91) {
    return {
      fieldName: "name",
      message: "Name must not exceed 91 characters."
    };
  }

  if (payload.phoneNumber.length > 30) {
    return {
      fieldName: "phoneNumber",
      message: "Phone number must not exceed 30 characters."
    };
  }

  if (payload.address.length > 120) {
    return {
      fieldName: "address",
      message: "Address must not exceed 120 characters."
    };
  }

  return null;
}

function validateAdminUserPayload(payload, options = {}) {
  const { requirePassword = true } = options;
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!payload.email) {
    return {
      fieldName: "email",
      message: "Email is required."
    };
  }

  if (!emailPattern.test(payload.email)) {
    return {
      fieldName: "email",
      message: "Enter a valid email address."
    };
  }

  if (payload.email.length > 255) {
    return {
      fieldName: "email",
      message: "Email must not exceed 255 characters."
    };
  }

  if (requirePassword) {
    const registrationValidation = validateRegistration({
      email: payload.email,
      password: payload.password
    });

    if (registrationValidation) {
      return registrationValidation;
    }

    if (!payload.confirmPassword) {
      return {
        fieldName: "confirmPassword",
        message: "Please confirm the password."
      };
    }

    if (payload.password !== payload.confirmPassword) {
      return {
        fieldName: "confirmPassword",
        message: "Passwords do not match."
      };
    }
  }

  if (!payload.fullName) {
    return {
      fieldName: "fullName",
      message: "Full name is required."
    };
  }

  if (payload.fullName.length > 91) {
    return {
      fieldName: "fullName",
      message: "Full name must not exceed 91 characters."
    };
  }

  return null;
}

function validateRecoveryPayload(payload) {
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!payload.email) {
    return {
      fieldName: "email",
      message: "Email is required."
    };
  }

  if (!emailPattern.test(payload.email)) {
    return {
      fieldName: "email",
      message: "Enter a valid email address."
    };
  }

  if (payload.email.length > 255) {
    return {
      fieldName: "email",
      message: "Email must not exceed 255 characters."
    };
  }

  return null;
}

async function updateUserStatus(userId, status, statusElement) {
  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/admin/users/${userId}/status`, {
      method: "PUT",
      credentials: "include",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ status })
    });

    const result = await readJsonResponse(response, "Unable to update user status.");

    if (response.status === 401) {
      handleSignedOutState();
      return { success: false };
    }

    if (!response.ok) {
      if (statusElement) {
        renderStatus(statusElement, result.message || "Unable to update user status.", "is-error");
      }

      return { success: false };
    }

    if (statusElement) {
      renderStatus(statusElement, result.message || "User status updated.", "is-success");
    }

    return { success: true, data: result.data };
  } catch {
    if (statusElement) {
      renderStatus(statusElement, "Unable to reach the C# API. Start RootStock.Api and try again.", "is-error");
    }

    return { success: false };
  }
}

async function deleteUser(userId, statusElement) {
  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/admin/users/${userId}`, {
      method: "DELETE",
      credentials: "include"
    });

    const result = await readJsonResponse(response, "Unable to delete user.");

    if (response.status === 401) {
      handleSignedOutState();
      return { success: false };
    }

    if (!response.ok) {
      if (statusElement) {
        renderStatus(statusElement, result.message || "Unable to delete user.", "is-error");
      }

      return { success: false };
    }

    if (statusElement) {
      renderStatus(statusElement, result.message || "User deleted successfully.", "is-success");
    }

    return { success: true, data: result.data };
  } catch {
    if (statusElement) {
      renderStatus(statusElement, "Unable to reach the C# API. Start RootStock.Api and try again.", "is-error");
    }

    return { success: false };
  }
}

function initializeAdminNotifications(currentUser) {
  const notificationsList = document.querySelector("[data-notifications-list]");
  const statusElement = document.querySelector("[data-notifications-status]");

  if (!isAdmin(currentUser)) {
    notificationsPageState.requests = [];
    renderNotificationCount(0);
    return;
  }

  if (!(notificationsList instanceof HTMLElement)) {
    return;
  }

  if (notificationsList.dataset.bound !== "true") {
    notificationsList.dataset.bound = "true";

    notificationsList.addEventListener("click", async (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }

      const actionButton = event.target.closest("[data-reset-request-action]");

      if (!(actionButton instanceof HTMLButtonElement)) {
        return;
      }

      const card = actionButton.closest("[data-reset-request-id]");
      const requestId = Number(actionButton.dataset.requestId || 0);
      const action = actionButton.dataset.resetRequestAction;

      if (!requestId || !(card instanceof HTMLElement) || (action !== "approve" && action !== "deny")) {
        return;
      }

      const confirmed = window.confirm(
        action === "approve"
          ? "Approve this request? The staff password will be reset to Temp1234."
          : "Deny this password reset request?"
      );

      if (!confirmed) {
        return;
      }

      setNotificationItemBusy(card, true);
      renderStatus(statusElement, "", "");

      try {
        const response = await fetch(
          `${ROOTSTOCK_API_BASE}/api/admin/password-reset-requests/${requestId}/${action}`,
          {
            method: "POST",
            credentials: "include"
          }
        );

        const result = await readJsonResponse(response, "Unable to update password reset request.");

        if (response.status === 401) {
          handleSignedOutState();
          return;
        }

        if (!response.ok) {
          renderStatus(
            statusElement,
            result.message || "Unable to update password reset request.",
            "is-error"
          );
          setNotificationItemBusy(card, false);
          return;
        }

        renderStatus(statusElement, result.message || "Password reset request updated.", "is-success");
        const refreshed = await loadAdminNotifications();

        if (!refreshed) {
          setNotificationItemBusy(card, false);
        }
      } catch {
        renderStatus(
          statusElement,
          "Unable to reach the C# API. Start RootStock.Api and try again.",
          "is-error"
        );
        setNotificationItemBusy(card, false);
      }
    });
  }

  void loadAdminNotifications();
}

async function loadAdminNotifications() {
  const notificationsList = document.querySelector("[data-notifications-list]");
  const statusElement = document.querySelector("[data-notifications-status]");

  if (!(notificationsList instanceof HTMLElement)) {
    return false;
  }

  try {
    const response = await fetch(`${ROOTSTOCK_API_BASE}/api/admin/password-reset-requests`, {
      method: "GET",
      credentials: "include"
    });

    const result = await readJsonResponse(response, "Unable to load password reset notifications.");

    if (response.status === 401) {
      handleSignedOutState();
      return false;
    }

    if (!response.ok || !Array.isArray(result.data)) {
      renderStatus(
        statusElement,
        result.message || "Unable to load password reset notifications.",
        "is-error"
      );
      return false;
    }

    notificationsPageState.requests = result.data;
    renderAdminNotifications(notificationsList, result.data);
    return true;
  } catch {
    renderStatus(
      statusElement,
      "Unable to reach the C# API. Start RootStock.Api and try again.",
      "is-error"
    );
    return false;
  }
}

function renderAdminNotifications(container, requests) {
  if (!(container instanceof HTMLElement)) {
    return;
  }

  renderNotificationCount(
    requests.filter((request) => isPendingResetRequest(request)).length
  );

  if (!Array.isArray(requests) || requests.length === 0) {
    container.innerHTML = '<p class="notifications-empty">No notifications yet.</p>';
    return;
  }

  container.innerHTML = requests
    .map((request) => buildNotificationMarkup(request))
    .join("");
}

function buildNotificationMarkup(request) {
  const safeName = escapeHtml(request.fullName || request.username || request.email || "Staff account");
  const safeEmail = escapeHtml(request.email || "");
  const safeUsername = escapeHtml(request.username || "");
  const safeStatus = escapeHtml(capitalizeStatus(request.status || ""));
  const requestedAt = escapeHtml(formatDateTime(request.requestedAt));
  const reviewedAt = request.reviewedAt ? escapeHtml(formatDateTime(request.reviewedAt)) : "";
  const reviewCopy = request.reviewedAt
    ? `<p class="notification-meta">Reviewed: ${reviewedAt}</p>`
    : "";
  const actionMarkup = isPendingResetRequest(request)
    ? `
      <div class="notification-item-actions">
        <button class="notification-action-button" type="button" data-reset-request-action="approve" data-request-id="${request.requestId}">Approve</button>
        <button class="notification-action-button is-deny" type="button" data-reset-request-action="deny" data-request-id="${request.requestId}">Deny</button>
      </div>
    `
    : "";

  return `
    <article class="notification-item" data-reset-request-id="${request.requestId}">
      <div class="notification-item-header">
        <div>
          <h3 class="notification-title">${safeName}</h3>
          <p class="notification-meta">${safeEmail}</p>
          <p class="notification-meta">Username: ${safeUsername}</p>
          <p class="notification-meta">Requested: ${requestedAt}</p>
          ${reviewCopy}
        </div>
        <span class="notification-status-badge ${escapeHtml((request.status || "").toLowerCase())}">${safeStatus}</span>
      </div>
      ${actionMarkup}
    </article>
  `;
}

function setNotificationItemBusy(item, isBusy) {
  if (!(item instanceof HTMLElement)) {
    return;
  }

  item.classList.toggle("is-busy", isBusy);

  item.querySelectorAll("button").forEach((button) => {
    button.disabled = isBusy;
  });
}

function renderNotificationCount(count) {
  document.querySelectorAll("[data-notification-count]").forEach((badge) => {
    badge.textContent = String(count);
    badge.hidden = count <= 0;
  });
}

function isPendingResetRequest(request) {
  return String(request?.status || "").toLowerCase() === "pending";
}

function formatDateTime(value) {
  if (!value) {
    return "";
  }

  const parsedValue = new Date(value);

  if (Number.isNaN(parsedValue.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("en-SG", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(parsedValue);
}

function initializePasswordToggles() {
  const toggleButtons = document.querySelectorAll("[data-password-toggle]");

  toggleButtons.forEach((button) => {
    if (!(button instanceof HTMLButtonElement)) {
      return;
    }

    const passwordInput = button.closest(".password-input")?.querySelector("input");

    if (!(passwordInput instanceof HTMLInputElement)) {
      return;
    }

    button.addEventListener("click", () => {
      const isHidden = passwordInput.type === "password";
      passwordInput.type = isHidden ? "text" : "password";
      button.classList.toggle("is-visible", isHidden);
      button.setAttribute("aria-label", `${isHidden ? "Hide" : "Show"} password`);
      button.setAttribute("aria-pressed", isHidden ? "true" : "false");
    });
  });
}

function getStoredUser() {
  const rawValue = localStorage.getItem(ROOTSTOCK_USER_STORAGE_KEY);

  if (!rawValue) {
    return null;
  }

  try {
    const parsed = JSON.parse(rawValue);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    localStorage.removeItem(ROOTSTOCK_USER_STORAGE_KEY);
    return null;
  }
}

function setStoredUser(user) {
  if (!user || typeof user !== "object") {
    return;
  }

  localStorage.setItem(ROOTSTOCK_USER_STORAGE_KEY, JSON.stringify(user));
}

function mergeUserData(currentUser, profileData) {
  if (!profileData || typeof profileData !== "object") {
    return currentUser;
  }

  const mergedUser = {
    ...(currentUser || {}),
    userId: profileData.userId ?? currentUser?.userId ?? 0,
    username: profileData.username ?? currentUser?.username ?? "",
    email: profileData.email ?? currentUser?.email ?? "",
    role: profileData.role ?? currentUser?.role ?? "user",
    name: profileData.name ?? currentUser?.name ?? "",
    phoneNumber: profileData.phoneNumber ?? currentUser?.phoneNumber ?? "",
    address: profileData.address ?? currentUser?.address ?? ""
  };

  setStoredUser(mergedUser);
  return mergedUser;
}

function isAdmin(user) {
  return user?.role === "admin";
}

function initializeProfileViewNavigation(currentUser) {
  const profileLinks = Array.from(document.querySelectorAll("[data-profile-view-link]"));
  const profilePanels = Array.from(document.querySelectorAll("[data-profile-view-panel]"));

  if (profileLinks.length === 0 || profilePanels.length === 0) {
    return;
  }

  profileLinks.forEach((link) => {
    if (!(link instanceof HTMLAnchorElement) || link.dataset.boundProfileView === "true") {
      return;
    }

    link.dataset.boundProfileView = "true";
    link.addEventListener("click", (event) => {
      event.preventDefault();

      const targetView = link.dataset.profileViewLink === "notifications" ? "notifications" : "details";
      const nextHash = targetView === "notifications" ? "#profile-notifications" : "#profile-details";

      if (window.location.hash === nextHash) {
        syncProfileViewNavigation(getStoredUser() || currentUser);
        return;
      }

      window.location.hash = nextHash;
    });
  });

  if (document.body.dataset.profileViewBound !== "true") {
    document.body.dataset.profileViewBound = "true";
    window.addEventListener("hashchange", () => {
      syncProfileViewNavigation(getStoredUser());
    });
  }

  syncProfileViewNavigation(currentUser);
}

function syncProfileViewNavigation(currentUser) {
  const profileLinks = Array.from(document.querySelectorAll("[data-profile-view-link]"));
  const profilePanels = Array.from(document.querySelectorAll("[data-profile-view-panel]"));

  if (profileLinks.length === 0 || profilePanels.length === 0) {
    return;
  }

  const requestedView = window.location.hash === "#profile-notifications" ? "notifications" : "details";
  const activeView = requestedView === "notifications" && isAdmin(currentUser) ? "notifications" : "details";

  profileLinks.forEach((link) => {
    const isActive = link.dataset.profileViewLink === activeView;

    link.classList.toggle("active", isActive);

    if (isActive) {
      link.setAttribute("aria-current", "page");
      return;
    }

    link.removeAttribute("aria-current");
  });

  profilePanels.forEach((panel) => {
    const isActive = panel.dataset.profileViewPanel === activeView;

    panel.classList.toggle("is-hidden-view", !isActive);
    panel.setAttribute("aria-hidden", isActive ? "false" : "true");
  });

  if (requestedView === "notifications" && activeView !== "notifications") {
    window.history.replaceState(null, "", "#profile-details");
  }
}

function syncProfileActionVisibility(currentUser, section, deactivateButton, deleteButton) {
  const showActions = !isAdmin(currentUser);

  if (section instanceof HTMLElement) {
    section.hidden = !showActions;
  }

  if (deactivateButton instanceof HTMLButtonElement) {
    deactivateButton.hidden = !showActions;
  }

  if (deleteButton instanceof HTMLButtonElement) {
    deleteButton.hidden = !showActions;
  }
}

function getCurrentPageName() {
  const pathname = window.location.pathname;
  const pageName = pathname.split("/").pop();
  return pageName || "index.html";
}

function bindLogoutLinks() {
  document.querySelectorAll("[data-auth-logout]").forEach((link) => {
    link.addEventListener("click", async (event) => {
      event.preventDefault();

      try {
        await fetch(`${ROOTSTOCK_API_BASE}/api/auth/logout`, {
          method: "POST",
          credentials: "include"
        });
      } catch {
        // Best-effort sign out: local state still needs to be cleared even if the request fails.
      }

      handleSignedOutState();
    });
  });
}

function handleSignedOutState() {
  localStorage.removeItem(ROOTSTOCK_USER_STORAGE_KEY);
  window.location.href = "index.html";
}

function applyRoleVisibility(currentUser) {
  document.querySelectorAll("[data-admin-only]").forEach((element) => {
    element.hidden = !isAdmin(currentUser);
  });
}

function applyHomeLink(currentUser) {
  const homeLink = document.querySelector(".app-brand");

  if (!(homeLink instanceof HTMLAnchorElement)) {
    return;
  }

  homeLink.href = "inventory.html";
}

function populateUserChrome(currentUser) {
  const initials = getUserInitials(currentUser);

  document.querySelectorAll(".profile-button, .profile-avatar").forEach((element) => {
    element.textContent = initials;
  });
}

function applyBasicProfileData(form, currentUser) {
  if (!form || !currentUser) {
    setPasswordPreview(form);
    return;
  }

  if (form.elements.username instanceof HTMLInputElement) {
    form.elements.username.value = currentUser.username || "";
  }

  if (form.elements.email instanceof HTMLInputElement) {
    form.elements.email.value = currentUser.email || "";
  }

  if (form.elements.name instanceof HTMLInputElement && typeof currentUser.name === "string") {
    form.elements.name.value = currentUser.name;
  }

  if (form.elements.phoneNumber instanceof HTMLInputElement && typeof currentUser.phoneNumber === "string") {
    form.elements.phoneNumber.value = currentUser.phoneNumber;
  }

  if (form.elements.address instanceof HTMLInputElement && typeof currentUser.address === "string") {
    form.elements.address.value = currentUser.address;
  }

  setPasswordPreview(form);
}

function populateProfilePage(form, profileData) {
  if (!form) {
    return;
  }

  if (form.elements.username instanceof HTMLInputElement) {
    form.elements.username.value = profileData?.username || "";
  }

  if (form.elements.name instanceof HTMLInputElement) {
    form.elements.name.value = profileData?.name || "";
  }

  if (form.elements.email instanceof HTMLInputElement) {
    form.elements.email.value = profileData?.email || "";
  }

  if (form.elements.phoneNumber instanceof HTMLInputElement) {
    form.elements.phoneNumber.value = profileData?.phoneNumber || "";
  }

  if (form.elements.address instanceof HTMLInputElement) {
    form.elements.address.value = profileData?.address || "";
  }

  setPasswordPreview(form);
}

function setPasswordPreview(form) {
  if (form?.elements?.passwordPreview instanceof HTMLInputElement) {
    form.elements.passwordPreview.value = "********";
  }
}

function setProfileEditing(form, editableInputs, actionButton, isEditing) {
  form.classList.toggle("is-editing", isEditing);

  editableInputs.forEach((input) => {
    input.readOnly = !isEditing;
  });

  if (actionButton instanceof HTMLButtonElement) {
    actionButton.textContent = isEditing ? "Save Changes" : "Edit Profile";
  }
}

async function handleSelfServiceAccountAction({
  button,
  siblingButton,
  statusElement,
  endpoint,
  method,
  loadingText,
  fallbackError
}) {
  if (!(button instanceof HTMLButtonElement)) {
    return;
  }

  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = loadingText;

  if (siblingButton instanceof HTMLButtonElement) {
    siblingButton.disabled = true;
  }

  renderStatus(statusElement, "", "");

  try {
    const response = await fetch(endpoint, {
      method,
      credentials: "include"
    });

    const result = await readJsonResponse(response, "The server returned an unreadable response.");

    if (response.status === 401) {
      handleSignedOutState();
      return;
    }

    if (!response.ok) {
      renderStatus(statusElement, result.message || fallbackError, "is-error");
      return;
    }

    handleSignedOutState();
  } catch {
    renderStatus(statusElement, fallbackError, "is-error");
  } finally {
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = originalText || "";
    }

    if (siblingButton instanceof HTMLButtonElement && siblingButton.isConnected) {
      siblingButton.disabled = false;
    }
  }
}

function getUserInitials(currentUser) {
  const nameSource =
    (typeof currentUser?.name === "string" && currentUser.name.trim()) ||
    (typeof currentUser?.username === "string" && currentUser.username.trim()) ||
    (typeof currentUser?.email === "string" && currentUser.email.trim()) ||
    "RS";

  return nameSource
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "RS";
}

function focusField(form, fieldName) {
  if (!fieldName) {
    return;
  }

  const input = form.elements.namedItem(fieldName);

  if (input instanceof HTMLElement) {
    input.focus();
  } else {
    form.querySelector(`[name="${fieldName}"]`)?.focus();
  }
}

function renderStatus(element, message, stateClass) {
  if (!element) {
    return;
  }

  element.classList.remove("is-error", "is-success");
  element.textContent = message;

  if (stateClass) {
    element.classList.add(stateClass);
  }
}

function closeAdminUserModal(form, modal, statusElement) {
  form.reset();
  renderStatus(statusElement, "", "");
  modal?.setAttribute("hidden", "");
  document.body.classList.remove("modal-open");
}

function renderUsersTable(tableBody, users, statusElement) {
  if (window.RootStockTableSort) {
    window.RootStockTableSort.updateHeaderUI(".users-table thead", usersPageState.sortRules);
  }
  tableBody.innerHTML = "";
  const visibleUsers = filterUsers(users, usersPageState.query);

  if (visibleUsers.length === 0) {
    renderUsersMessage(
      tableBody,
      usersPageState.query ? "No users match your search." : "No users found."
    );
    return;
  }

  const fragment = document.createDocumentFragment();

  visibleUsers.forEach((user) => {
    fragment.appendChild(buildUserRow(user, statusElement));
  });

  tableBody.appendChild(fragment);
}

function prependUserRow(tableBody, user, statusElement) {
  usersPageState.users = [user, ...usersPageState.users.filter((item) => item.userId !== user.userId)];
  renderCurrentUsersTable(tableBody, statusElement);
}

function replaceUserRow(tableBody, user, statusElement) {
  usersPageState.users = usersPageState.users.map((item) =>
    item.userId === user.userId ? user : item
  );
  renderCurrentUsersTable(tableBody, statusElement);
}

function removeUserRow(tableBody, userId, statusElement) {
  usersPageState.users = usersPageState.users.filter((item) => item.userId !== userId);
  renderCurrentUsersTable(tableBody, statusElement);
}

function buildUserRow(user, statusElement) {
  const row = document.createElement("tr");
  const initialStatus = typeof user.status === "string" ? user.status.toLowerCase() : "active";
  const fullName = user.fullName || combineName(user.firstName, user.lastName);

  row.dataset.userId = String(user.userId || "");
  row.dataset.username = user.username || "";
  row.dataset.email = user.email || "";
  row.dataset.firstName = user.firstName || "";
  row.dataset.lastName = user.lastName || "";
  row.dataset.fullName = fullName;
  row.dataset.status = initialStatus;
  row.innerHTML = `
    <td>${escapeHtml(user.username || "")}</td>
    <td>${escapeHtml(user.firstName || "")}</td>
    <td>${escapeHtml(user.lastName || "")}</td>
    <td>${escapeHtml(user.email || "")}</td>
    <td class="user-status-cell"></td>
    <td class="user-actions-cell">
      <div class="user-row-actions">
        <button class="user-action-button" type="button" data-user-action="edit">Edit</button>
        <button class="user-action-button is-delete" type="button" data-user-action="delete">Delete</button>
      </div>
    </td>
  `;

  const statusCell = row.querySelector(".user-status-cell");

  if (statusCell instanceof HTMLTableCellElement) {
    const select = document.createElement("select");
    select.className = `user-status-select ${initialStatus}`;
    select.setAttribute("aria-label", `Set status for ${user.username || user.email}`);
    select.innerHTML = `
      <option value="active">Active</option>
      <option value="inactive">Inactive</option>
    `;
    select.value = initialStatus;

    select.addEventListener("change", async () => {
      const nextStatus = select.value;

      if (nextStatus === initialStatus) {
        return;
      }

      const confirmed = window.confirm(
        `Change ${user.username || user.email} to ${capitalizeStatus(nextStatus)}?`
      );

      if (!confirmed) {
        select.value = initialStatus;
        return;
      }

      select.disabled = true;
      const result = await updateUserStatus(user.userId, nextStatus, statusElement);

      if (result.success && result.data) {
        replaceUserRow(
          row.closest("[data-users-table-body]"),
          result.data,
          statusElement
        );
        return;
      }

      select.value = initialStatus;
      select.disabled = false;
    });

    statusCell.appendChild(select);
  }

  return row;
}

function renderUsersMessage(tableBody, message) {
  tableBody.innerHTML = `
    <tr>
      <td colspan="6">${escapeHtml(message)}</td>
    </tr>
  `;
}

function renderCurrentUsersTable(tableBody, statusElement) {
  if (!(tableBody instanceof HTMLElement)) {
    return;
  }

  renderUsersTable(tableBody, usersPageState.users, statusElement);
}

function filterUsers(users, query) {
  const normalizedQuery = String(query || "").trim().toLowerCase();
  let visibleUsers = users.filter(
    (user) => String(user.email || "").toLowerCase() !== "justin123@gmail.com"
  );

  if (normalizedQuery) {
    visibleUsers = visibleUsers.filter((user) => {
      const haystack = [
        user.username,
        user.firstName,
        user.lastName,
        user.fullName,
        user.email,
        user.status
      ]
        .map((value) => String(value || "").toLowerCase())
        .join(" ");

      return haystack.includes(normalizedQuery);
    });
  }

  if (window.RootStockTableSort && usersPageState.sortRules.length > 0) {
    const extractors = {
      username: (u) => u.username || "",
      firstName: (u) => u.firstName || "",
      lastName: (u) => u.lastName || "",
      email: (u) => u.email || "",
      status: (u) => u.status || ""
    };
    return window.RootStockTableSort.sortList(visibleUsers, usersPageState.sortRules, extractors);
  }

  return visibleUsers;
}

function getUserFromRow(row) {
  if (!(row instanceof HTMLTableRowElement)) {
    return null;
  }

  return {
    userId: Number(row.dataset.userId || 0),
    username: row.dataset.username || "",
    email: row.dataset.email || "",
    firstName: row.dataset.firstName || "",
    lastName: row.dataset.lastName || "",
    fullName: row.dataset.fullName || combineName(row.dataset.firstName || "", row.dataset.lastName || ""),
    status: row.dataset.status || "active"
  };
}

function setUserRowBusy(row, isBusy) {
  if (!(row instanceof HTMLTableRowElement)) {
    return;
  }

  row.classList.toggle("is-busy", isBusy);

  row.querySelectorAll("button, select").forEach((control) => {
    control.disabled = isBusy;
  });
}

function combineName(firstName, lastName) {
  return [firstName, lastName].filter(Boolean).join(" ").trim();
}

function capitalizeStatus(status) {
  return status ? status.charAt(0).toUpperCase() + status.slice(1).toLowerCase() : "";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function firstServerError(errors) {
  if (!errors || typeof errors !== "object") {
    return null;
  }

  for (const [fieldName, messages] of Object.entries(errors)) {
    if (Array.isArray(messages) && messages.length > 0 && typeof messages[0] === "string") {
      return {
        fieldName,
        message: messages[0]
      };
    }
  }

  return null;
}

async function readJsonResponse(response, fallbackMessage) {
  return response.json().catch(() => ({
    success: false,
    message: fallbackMessage
  }));
}
