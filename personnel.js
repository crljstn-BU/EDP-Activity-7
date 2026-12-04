(() => {
  const apiBase =
    typeof ROOTSTOCK_API_BASE === "string"
      ? ROOTSTOCK_API_BASE
      : window.location.port === "5096"
        ? window.location.origin
        : "http://localhost:5096";

  const personnelPageState = {
    personnel: [],
    query: "",
    sortRules: [],
    selectedPersonnelIds: new Set()
  };

  function initializePersonnel() {
    const currentUser = typeof getStoredUser === "function" ? getStoredUser() : null;
    const tableBody = document.querySelector("[data-personnel-table-body]");
    const feedbackElement = document.querySelector("[data-personnel-feedback]");
    const searchInput = document.querySelector("[data-personnel-search]");

    if (tableBody) {
      void initializePersonnelPage(tableBody, feedbackElement, searchInput);
      void refreshPersonnelPageUser(currentUser);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializePersonnel);
  } else {
    initializePersonnel();
  }

  async function refreshPersonnelPageUser(storedUser) {
    try {
      const response = await fetch(`${apiBase}/api/profile/me`, {
        method: "GET",
        credentials: "include"
      });

      if (response.status === 401) {
        if (typeof handleSignedOutState === "function") {
          handleSignedOutState();
        }
        return;
      }

      const result = await response.json();
      if (!response.ok || !result?.data) return;

      const currentUser = typeof mergeUserData === "function"
        ? mergeUserData(storedUser, result.data)
        : { ...(storedUser || {}), ...result.data };

      if (typeof applyRoleVisibility === "function") {
        applyRoleVisibility(currentUser);
      }
      if (typeof applyHomeLink === "function") {
        applyHomeLink(currentUser);
      }
    } catch {
      // Network failure on profile refresh - continue with cached state
    }
  }

  async function initializePersonnelPage(tableBody, feedbackElement, searchInput) {
    initializePersonnelModals(tableBody, feedbackElement);
    initializePersonnelBulkSelection(tableBody, feedbackElement);
    initializePersonnelSearch(searchInput, tableBody, feedbackElement);
    initializePersonnelSorting(tableBody, feedbackElement);
    updateBulkBar();
    await loadPersonnelData(tableBody, feedbackElement);
  }

  function updateBulkBar() {
    const bulkBar = document.querySelector("[data-personnel-bulk-bar]");
    const masterCheck = document.querySelector("[data-personnel-select-all]");
    const count = personnelPageState.selectedPersonnelIds.size;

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
      const visible = getFilteredPersonnel();
      const allSelected = visible.length > 0 && visible.every(p => personnelPageState.selectedPersonnelIds.has(p.personnelId));
      masterCheck.checked = allSelected;
    }
  }

  function formatPersonnelCurrency(value) {
    const num = Number(value) || 0;
    return `PHP ${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function escapePersonnelHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function renderPersonnelStatus(element, message, modifier) {
    if (!element) return;
    element.textContent = message;
    const baseClass = element.classList.contains("users-feedback") ? "form-status users-feedback" : "form-status";
    element.className = `${baseClass} ${modifier || ""}`.trim();
  }

  async function loadPersonnelData(tableBody, feedbackElement) {
    renderPersonnelMessage(tableBody, "Loading delivery personnel...");

    try {
      const res = await fetch(`${apiBase}/api/personnel`, {
        credentials: "include"
      });

      if (res.status === 401) {
        if (typeof handleSignedOutState === "function") {
          handleSignedOutState();
        }
        return;
      }

      if (!res.ok) {
        renderPersonnelMessage(tableBody, "Failed to load personnel.");
        renderPersonnelStatus(feedbackElement, "Unable to load delivery personnel data.", "is-error");
        return;
      }

      const result = await res.json();
      if (result.success && Array.isArray(result.data)) {
        personnelPageState.personnel = result.data;
        updatePersonnelMetrics(result.data);
        renderPersonnelTable(tableBody, feedbackElement);
      } else {
        renderPersonnelMessage(tableBody, "Failed to parse personnel response.");
      }
    } catch {
      renderPersonnelMessage(tableBody, "Unable to reach server. Please ensure RootStock server is running.");
      renderPersonnelStatus(feedbackElement, "Network error while fetching personnel.", "is-error");
    } finally {
      updateBulkBar();
    }
  }

  function updatePersonnelMetrics(list) {
    const totalEl = document.querySelector("[data-metric-total-personnel]");
    const activeEl = document.querySelector("[data-metric-active-personnel]");
    const deliveriesEl = document.querySelector("[data-metric-total-deliveries]");
    const commissionEl = document.querySelector("[data-metric-total-commission]");

    const total = list.length;
    const active = list.filter(p => (p.status || "").toLowerCase() === "active").length;
    const totalDeliveries = list.reduce((sum, p) => sum + (Number(p.deliveriesCount) || 0), 0);
    const totalCommission = list.reduce((sum, p) => sum + (Number(p.totalCommission) || 0), 0);

    if (totalEl) totalEl.textContent = String(total);
    if (activeEl) activeEl.textContent = String(active);
    if (deliveriesEl) deliveriesEl.textContent = String(totalDeliveries);
    if (commissionEl) commissionEl.textContent = formatPersonnelCurrency(totalCommission);
  }

  function getFilteredPersonnel() {
    const q = personnelPageState.query.trim().toLowerCase();
    let list = [...personnelPageState.personnel];

    if (q) {
      list = list.filter(p =>
        (p.fullName || "").toLowerCase().includes(q) ||
        (p.firstName || "").toLowerCase().includes(q) ||
        (p.lastName || "").toLowerCase().includes(q) ||
        (p.contactNo || "").toLowerCase().includes(q) ||
        (p.email || "").toLowerCase().includes(q) ||
        (p.address || "").toLowerCase().includes(q) ||
        (p.status || "").toLowerCase().includes(q) ||
        String(p.personnelId).includes(q)
      );
    }

    if (window.RootStockTableSort && personnelPageState.sortRules.length > 0) {
      const extractors = {
        personnelId: p => p.personnelId,
        fullName: p => p.fullName || "",
        contactNo: p => p.contactNo || "",
        email: p => p.email || "",
        address: p => p.address || "",
        status: p => p.status || "",
        deliveriesCount: p => Number(p.deliveriesCount) || 0,
        totalCommission: p => Number(p.totalCommission) || 0
      };
      return window.RootStockTableSort.sortList(list, personnelPageState.sortRules, extractors);
    }

    // Fallback sort
    if (personnelPageState.sortRules && personnelPageState.sortRules.length > 0) {
      list.sort((a, b) => {
        for (const rule of personnelPageState.sortRules) {
          const key = rule.key;
          const direction = rule.dir || rule.direction || "asc";
          let valA = a[key];
          let valB = b[key];

          if (typeof valA === "number" || typeof valB === "number" || key === "personnelId" || key === "deliveriesCount" || key === "totalCommission") {
            valA = Number(valA) || 0;
            valB = Number(valB) || 0;
            if (valA !== valB) {
              return direction === "asc" ? valA - valB : valB - valA;
            }
          } else {
            valA = String(valA || "").toLowerCase();
            valB = String(valB || "").toLowerCase();
            if (valA !== valB) {
              return direction === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA);
            }
          }
        }
        return 0;
      });
    }

    return list;
  }

  function renderPersonnelTable(tableBody, feedbackElement) {
    if (window.RootStockTableSort) {
      window.RootStockTableSort.updateHeaderUI(".personnel-table thead", personnelPageState.sortRules);
    }

    const list = getFilteredPersonnel();

    if (list.length === 0) {
      const isSearching = Boolean(personnelPageState.query.trim());
      renderPersonnelMessage(
        tableBody,
        isSearching ? "No delivery personnel matching your search." : "No delivery personnel registered yet."
      );
      updateBulkBar();
      return;
    }

    tableBody.innerHTML = list.map(p => {
      const isActive = (p.status || "").toLowerCase() === "active";
      const deliveriesCount = Number(p.deliveriesCount || 0);
      const commission = Number(p.totalCommission || 0);
      const isChecked = personnelPageState.selectedPersonnelIds.has(p.personnelId);

      return `
        <tr>
          <td style="text-align: center;">
            <input type="checkbox" data-personnel-checkbox="${p.personnelId}" ${isChecked ? 'checked' : ''} aria-label="Select ${escapePersonnelHtml(p.fullName)}">
          </td>
          <td style="font-weight: 800; color: #475569;">#${p.personnelId}</td>
          <td><strong style="color: #0f172a;">${escapePersonnelHtml(p.fullName)}</strong></td>
          <td>${escapePersonnelHtml(p.contactNo || "N/A")}</td>
          <td>${escapePersonnelHtml(p.email || "N/A")}</td>
          <td>${escapePersonnelHtml(p.address || "N/A")}</td>
          <td>
            <span class="personnel-status-badge ${isActive ? 'is-active' : 'is-inactive'}">
              ${isActive ? 'ACTIVE' : 'INACTIVE'}
            </span>
          </td>
          <td>
            <span class="personnel-deliveries-badge">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
              ${deliveriesCount}
            </span>
          </td>
          <td class="personnel-commission-cell">
            ${formatPersonnelCurrency(commission)}
          </td>
          <td>
            <div style="display: inline-flex; gap: 6px;">
              <button class="action-btn" type="button" data-view-history="${p.personnelId}" title="View Deliveries & Commissions" style="background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; border-radius: 4px; padding: 4px 8px; font-size: 12px; font-weight: 700; cursor: pointer;">
                History
              </button>
              <button class="action-btn edit-user-btn" type="button" data-edit-personnel="${p.personnelId}" title="Edit Personnel">
                Edit
              </button>
              <button class="action-btn delete-user-btn" type="button" data-delete-personnel="${p.personnelId}" title="Delete Personnel">
                Delete
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join("");

    updateBulkBar();
  }

  function renderPersonnelMessage(tableBody, message) {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="10" style="text-align: center; padding: 24px; color: #64748b;">${escapePersonnelHtml(message)}</td></tr>`;
  }

  function initializePersonnelSearch(searchInput, tableBody, feedbackElement) {
    if (!searchInput) return;

    searchInput.addEventListener("input", () => {
      personnelPageState.query = searchInput.value;
      renderPersonnelTable(tableBody, feedbackElement);
    });
  }

  function initializePersonnelSorting(tableBody, feedbackElement) {
    const thead = document.querySelector(".personnel-table thead");

    if (thead && window.RootStockTableSort) {
      window.RootStockTableSort.bindHeaderClicks(thead, personnelPageState.sortRules, () => {
        renderPersonnelTable(tableBody, feedbackElement);
      });
      return;
    }

    const headers = document.querySelectorAll(".personnel-table th.is-sortable");

    headers.forEach(th => {
      th.addEventListener("click", () => {
        const key = th.dataset.sortKey;
        if (!key) return;

        const currentRule = personnelPageState.sortRules.find(r => r.key === key);
        let direction = "asc";

        if (currentRule) {
          direction = (currentRule.dir || currentRule.direction) === "asc" ? "desc" : "asc";
        }

        personnelPageState.sortRules = [{ key, dir: direction, direction }];

        headers.forEach(h => {
          const icon = h.querySelector(".sort-icon");
          if (h === th) {
            if (icon) icon.textContent = direction === "asc" ? "▲" : "▼";
          } else {
            if (icon) icon.textContent = "↕";
          }
        });

        renderPersonnelTable(tableBody, feedbackElement);
      });
    });
  }

  function initializePersonnelBulkSelection(tableBody, feedbackElement) {
    const masterCheck = document.querySelector("[data-personnel-select-all]");
    const bulkDeleteBtn = document.querySelector("[data-personnel-bulk-delete]");
    const deleteModal = document.querySelector("[data-personnel-delete-modal]");
    const deleteMsg = document.querySelector("[data-personnel-delete-message]");
    const deleteProceedBtn = document.querySelector("[data-personnel-delete-proceed]");

    // Master select all toggle
    if (masterCheck) {
      masterCheck.addEventListener("change", () => {
        const visible = getFilteredPersonnel();
        if (masterCheck.checked) {
          visible.forEach(p => personnelPageState.selectedPersonnelIds.add(p.personnelId));
        } else {
          visible.forEach(p => personnelPageState.selectedPersonnelIds.delete(p.personnelId));
        }
        renderPersonnelTable(tableBody, feedbackElement);
      });
    }

    // Individual row selection toggle
    tableBody.addEventListener("change", (e) => {
      const checkbox = e.target.closest("[data-personnel-checkbox]");
      if (!checkbox) return;

      const id = parseInt(checkbox.dataset.personnelCheckbox, 10);
      if (checkbox.checked) {
        personnelPageState.selectedPersonnelIds.add(id);
      } else {
        personnelPageState.selectedPersonnelIds.delete(id);
      }
      updateBulkBar();
    });

    // Bulk Delete Click Handler
    if (bulkDeleteBtn) {
      bulkDeleteBtn.addEventListener("click", () => {
        const selectedIds = Array.from(personnelPageState.selectedPersonnelIds);
        if (selectedIds.length === 0) return;

        const selectedPersonnel = personnelPageState.personnel.filter(p => selectedIds.includes(p.personnelId));
        const withDeliveries = selectedPersonnel.filter(p => Number(p.deliveriesCount) > 0);
        const eligible = selectedPersonnel.filter(p => Number(p.deliveriesCount) === 0);

        if (deleteMsg) {
          if (withDeliveries.length === selectedPersonnel.length) {
            deleteMsg.innerHTML = `All ${selectedPersonnel.length} selected personnel have completed delivery records.<br><br><span style="color: #b91c1c;">⚠️ Note:</span> Cannot delete personnel with completed deliveries. You can deactivate their status instead.`;
            if (deleteProceedBtn) deleteProceedBtn.style.display = "none";
          } else if (withDeliveries.length > 0) {
            deleteMsg.innerHTML = `Are you sure you want to delete <strong>${eligible.length}</strong> selected personnel?<br><br><span style="color: #d97706;">⚠️ Note:</span> ${withDeliveries.length} personnel with completed deliveries will be skipped.`;
            if (deleteProceedBtn) deleteProceedBtn.style.display = "inline-flex";
          } else {
            deleteMsg.innerHTML = `Are you sure you want to delete <strong>${selectedPersonnel.length}</strong> selected personnel? This action cannot be undone.`;
            if (deleteProceedBtn) deleteProceedBtn.style.display = "inline-flex";
          }
        }

        // Attach bulk delete handler to proceed button
        if (deleteProceedBtn) {
          deleteProceedBtn.onclick = async () => {
            if (eligible.length === 0) {
              if (deleteModal) deleteModal.setAttribute("hidden", "");
              return;
            }

            if (deleteModal) deleteModal.setAttribute("hidden", "");
            renderPersonnelStatus(feedbackElement, "Deleting selected personnel...", "");

            try {
              const res = await fetch(`${apiBase}/api/personnel`, {
                method: "DELETE",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ids: eligible.map(p => p.personnelId) })
              });

              if (res.status === 401) {
                if (typeof handleSignedOutState === "function") {
                  handleSignedOutState();
                }
                return;
              }

              const result = await res.json();
              if (res.ok && result.success) {
                personnelPageState.selectedPersonnelIds.clear();
                renderPersonnelStatus(feedbackElement, result.message || "Personnel deleted successfully.", "is-success");
                await loadPersonnelData(tableBody, feedbackElement);
              } else {
                renderPersonnelStatus(feedbackElement, result.message || "Failed to delete selected personnel.", "is-error");
              }
            } catch {
              renderPersonnelStatus(feedbackElement, "Unable to reach server to delete personnel.", "is-error");
            }
          };
        }

        if (deleteModal) deleteModal.removeAttribute("hidden");
      });
    }
  }

  function initializePersonnelModals(tableBody, feedbackElement) {
    const openAddBtn = document.querySelector("[data-open-personnel-modal]");
    const modal = document.querySelector("[data-personnel-modal]");
    const form = document.querySelector("[data-personnel-form]");
    const modalTitle = document.querySelector("[data-personnel-modal-title]");
    const closeBtns = document.querySelectorAll("[data-close-personnel-modal]");
    const formStatus = document.querySelector("[data-personnel-form-status]");
    const idInput = document.querySelector("[data-personnel-id-hidden]");

    // Delete modal
    const deleteModal = document.querySelector("[data-personnel-delete-modal]");
    const deleteMsg = document.querySelector("[data-personnel-delete-message]");
    const deleteCancelBtn = document.querySelector("[data-personnel-delete-cancel]");
    const deleteProceedBtn = document.querySelector("[data-personnel-delete-proceed]");

    // History modal
    const historyModal = document.querySelector("[data-personnel-history-modal]");
    const historyNameEl = document.querySelector("[data-history-personnel-name]");
    const historyDeliveriesEl = document.querySelector("[data-history-deliveries-count]");
    const historyProfitEl = document.querySelector("[data-history-total-profit]");
    const historyCommEl = document.querySelector("[data-history-total-commission]");
    const historyListEl = document.querySelector("[data-history-deliveries-list]");
    const closeHistoryBtns = document.querySelectorAll("[data-close-personnel-history]");

    let pendingDeleteId = null;

    // Open Add Modal
    if (openAddBtn) {
      openAddBtn.addEventListener("click", () => {
        if (form) form.reset();
        if (idInput) idInput.value = "";
        if (modalTitle) modalTitle.textContent = "Add Personnel";
        if (formStatus) {
          formStatus.textContent = "";
          formStatus.className = "form-status";
        }
        if (modal) modal.removeAttribute("hidden");
        const fnameInput = document.getElementById("personnel-fname");
        if (fnameInput) fnameInput.focus();
      });
    }

    // Close Modal buttons (Cancel + header 'x')
    closeBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        if (modal) modal.setAttribute("hidden", "");
      });
    });

    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.setAttribute("hidden", "");
      });
    }

    // Handle Form Submit (Add / Edit)
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const formData = new FormData(form);
        const personnelId = formData.get("personnelId");
        const firstName = String(formData.get("firstName") || "").trim();
        const lastName = String(formData.get("lastName") || "").trim();
        const contactNo = String(formData.get("contactNo") || "").trim();
        const email = String(formData.get("email") || "").trim();
        const address = String(formData.get("address") || "").trim();
        const status = String(formData.get("status") || "active").trim();

        if (!firstName || !lastName) {
          renderPersonnelStatus(formStatus, "Please provide both first and last name.", "is-error");
          return;
        }

        const payload = { firstName, lastName, contactNo, email, address, status };
        const isEditing = Boolean(personnelId);
        const url = isEditing
          ? `${apiBase}/api/personnel/${personnelId}`
          : `${apiBase}/api/personnel`;
        const method = isEditing ? "PUT" : "POST";

        renderPersonnelStatus(formStatus, isEditing ? "Updating personnel..." : "Adding personnel...", "");

        const submitBtn = form.querySelector('[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;

        try {
          const res = await fetch(url, {
            method,
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });

          if (res.status === 401) {
            if (typeof handleSignedOutState === "function") {
              handleSignedOutState();
            }
            return;
          }

          const result = await res.json();
          if (res.ok && result.success) {
            if (modal) modal.setAttribute("hidden", "");
            renderPersonnelStatus(
              feedbackElement,
              result.message || (isEditing ? "Personnel updated successfully." : "Personnel added successfully."),
              "is-success"
            );
            await loadPersonnelData(tableBody, feedbackElement);
          } else {
            renderPersonnelStatus(formStatus, result.message || "Failed to save personnel.", "is-error");
          }
        } catch {
          renderPersonnelStatus(formStatus, "Network error saving personnel.", "is-error");
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    // Table action clicks (History, Edit, Delete)
    tableBody.addEventListener("click", async (e) => {
      const historyBtn = e.target.closest("[data-view-history]");
      const editBtn = e.target.closest("[data-edit-personnel]");
      const deleteBtn = e.target.closest("[data-delete-personnel]");

      if (historyBtn) {
        const id = parseInt(historyBtn.dataset.viewHistory, 10);
        await openPersonnelHistoryModal(id);
        return;
      }

      if (editBtn) {
        const id = parseInt(editBtn.dataset.editPersonnel, 10);
        const p = personnelPageState.personnel.find(item => item.personnelId === id);
        if (!p) return;

        if (idInput) idInput.value = String(p.personnelId);
        if (modalTitle) modalTitle.textContent = "Edit Personnel";
        if (formStatus) {
          formStatus.textContent = "";
          formStatus.className = "form-status";
        }

        if (form) {
          form.elements.firstName.value = p.firstName || "";
          form.elements.lastName.value = p.lastName || "";
          form.elements.contactNo.value = (p.contactNo === "N/A" ? "" : p.contactNo) || "";
          form.elements.email.value = (p.email === "N/A" ? "" : p.email) || "";
          form.elements.address.value = (p.address === "N/A" ? "" : p.address) || "";
          form.elements.status.value = p.status || "active";
        }

        if (modal) modal.removeAttribute("hidden");
        const fnameInput = document.getElementById("personnel-fname");
        if (fnameInput) fnameInput.focus();
        return;
      }

      if (deleteBtn) {
        const id = parseInt(deleteBtn.dataset.deletePersonnel, 10);
        const p = personnelPageState.personnel.find(item => item.personnelId === id);
        if (!p) return;

        pendingDeleteId = id;
        if (deleteMsg) {
          if (Number(p.deliveriesCount) > 0) {
            deleteMsg.innerHTML = `Personnel <strong>${escapePersonnelHtml(p.fullName)}</strong> has <strong>${p.deliveriesCount} delivery record(s)</strong>.<br><br><span style="color: #b91c1c;">⚠️ Note:</span> Cannot delete personnel with completed deliveries. You can deactivate their status instead.`;
            if (deleteProceedBtn) deleteProceedBtn.style.display = "none";
          } else {
            deleteMsg.innerHTML = `Are you sure you want to delete <strong>${escapePersonnelHtml(p.fullName)}</strong>? This action cannot be undone.`;
            if (deleteProceedBtn) deleteProceedBtn.style.display = "inline-flex";
          }
        }

        if (deleteProceedBtn) {
          deleteProceedBtn.onclick = async () => {
            if (!pendingDeleteId) return;
            const singleId = pendingDeleteId;
            pendingDeleteId = null;
            if (deleteModal) deleteModal.setAttribute("hidden", "");

            renderPersonnelStatus(feedbackElement, "Deleting personnel...", "");
            try {
              const res = await fetch(`${apiBase}/api/personnel/${singleId}`, {
                method: "DELETE",
                credentials: "include"
              });

              if (res.status === 401) {
                if (typeof handleSignedOutState === "function") {
                  handleSignedOutState();
                }
                return;
              }

              const result = await res.json();
              if (res.ok && result.success) {
                personnelPageState.selectedPersonnelIds.delete(singleId);
                renderPersonnelStatus(feedbackElement, result.message || "Personnel deleted successfully.", "is-success");
                await loadPersonnelData(tableBody, feedbackElement);
              } else {
                renderPersonnelStatus(feedbackElement, result.message || "Failed to delete personnel.", "is-error");
              }
            } catch {
              renderPersonnelStatus(feedbackElement, "Unable to reach server to delete personnel.", "is-error");
            }
          };
        }

        if (deleteModal) deleteModal.removeAttribute("hidden");
      }
    });

    // Delete modal cancel
    if (deleteCancelBtn) {
      deleteCancelBtn.addEventListener("click", () => {
        pendingDeleteId = null;
        if (deleteModal) deleteModal.setAttribute("hidden", "");
      });
    }

    if (deleteModal) {
      deleteModal.addEventListener("click", (e) => {
        if (e.target === deleteModal) {
          pendingDeleteId = null;
          deleteModal.setAttribute("hidden", "");
        }
      });
    }

    // History modal close
    closeHistoryBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        if (historyModal) historyModal.setAttribute("hidden", "");
      });
    });

    if (historyModal) {
      historyModal.addEventListener("click", (e) => {
        if (e.target === historyModal) historyModal.setAttribute("hidden", "");
      });
    }

    async function openPersonnelHistoryModal(id) {
      if (!historyModal) return;

      if (historyListEl) {
        historyListEl.innerHTML = `<p style="padding: 16px; color: #64748b; text-align: center;">Loading deliveries and commission records...</p>`;
      }
      historyModal.removeAttribute("hidden");

      try {
        const res = await fetch(`${apiBase}/api/personnel/${id}`, {
          credentials: "include"
        });

        if (res.status === 401) {
          if (typeof handleSignedOutState === "function") {
            handleSignedOutState();
          }
          return;
        }

        if (!res.ok) {
          if (historyListEl) historyListEl.innerHTML = `<p style="padding: 16px; color: #b91c1c; text-align: center;">Failed to load delivery records.</p>`;
          return;
        }

        const result = await res.json();
        if (!result.success || !result.data) return;

        const p = result.data;
        const deliveries = Array.isArray(p.deliveries) ? p.deliveries : [];
        const totalProfit = deliveries.reduce((sum, d) => sum + (Number(d.profit) || 0), 0);
        const totalCommission = Number(p.totalCommission || 0);

        if (historyNameEl) historyNameEl.textContent = `${p.fullName} - Delivery History & Commissions`;
        if (historyDeliveriesEl) historyDeliveriesEl.textContent = String(deliveries.length);
        if (historyProfitEl) historyProfitEl.textContent = formatPersonnelCurrency(totalProfit);
        if (historyCommEl) historyCommEl.textContent = formatPersonnelCurrency(totalCommission);

        if (deliveries.length === 0) {
          if (historyListEl) {
            historyListEl.innerHTML = `<p style="padding: 24px; color: #64748b; text-align: center;">No orders delivered by this personnel yet.</p>`;
          }
          return;
        }

        let html = `<table>
          <thead>
            <tr>
              <th>ORDER #</th>
              <th>DATE</th>
              <th>CUSTOMER</th>
              <th>AMOUNT</th>
              <th>PROFIT</th>
              <th>10% COMMISSION</th>
            </tr>
          </thead>
          <tbody>`;

        deliveries.forEach(d => {
          html += `<tr>
            <td style="font-weight: 700;">#${String(d.orderId).padStart(2, "0")}</td>
            <td>${escapePersonnelHtml(d.dateOrdered || "N/A")}</td>
            <td><strong>${escapePersonnelHtml(d.customerName || "Customer")}</strong></td>
            <td>${formatPersonnelCurrency(d.amount)}</td>
            <td style="font-weight: 700; color: #15803d;">${formatPersonnelCurrency(d.profit)}</td>
            <td style="font-weight: 800; color: #15803d; background: #f0fdf4;">${formatPersonnelCurrency(d.commissionAmount)}</td>
          </tr>`;
        });

        html += `</tbody></table>`;
        if (historyListEl) historyListEl.innerHTML = html;

      } catch {
        if (historyListEl) historyListEl.innerHTML = `<p style="padding: 16px; color: #b91c1c; text-align: center;">Error loading delivery history.</p>`;
      }
    }
  }
})();
