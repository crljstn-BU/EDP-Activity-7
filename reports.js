(() => {
  const reportsPageState = {
    activeDateReportType: "",
    isExporting: false,
    logoDataUrl: null
  };

  const apiBase =
    typeof ROOTSTOCK_API_BASE === "string"
      ? ROOTSTOCK_API_BASE
      : window.location.port === "5096"
        ? window.location.origin
        : "http://localhost:5096";

  const reportConfigs = {
    sales: {
      title: "Sales Transaction Report",
      historyType: "Sales Transactions Report",
      sheetName: "Sales Transactions",
      filePrefix: "SalesTransactions",
      endpoint: "/api/reports/sales",
      requiresDateRange: true,
      dateModalTitle: "Sales Transaction Date Range",
      columns: [
        { header: "Order ID", key: "orderId", width: 12 },
        { header: "Date Ordered", key: "dateOrdered", width: 18 },
        { header: "Status", key: "status", width: 18 },
        { header: "Customer", key: "customerName", width: 28 },
        { header: "Contact No.", key: "contactNumber", width: 18 },
        { header: "Order Total", key: "orderTotal", width: 14, numFmt: "#,##0.00" }
      ],
      mapRows: (rows) => {
        // Sales rows arrive flattened by order item, so collapse them back to one row per order for export.
        const orders = new Map();

        rows.forEach((row) => {
          const orderId = row.orderId;

          if (orders.has(orderId)) {
            return;
          }

          orders.set(orderId, {
            orderId,
            dateOrdered: formatReportDate(row.dateOrdered),
            status: formatOrderStatus(row.status),
            customerName: row.customerName || "",
            contactNumber: row.contactNumber || "",
            orderTotal: toNumber(row.orderTotal)
          });
        });

        return Array.from(orders.values());
      },
      summary: (rows) => ({
        label: "Total Sales",
        value: rows.reduce((sum, row) => sum + toNumber(row.orderTotal), 0)
      }),
      buildAnalytics: (rows) => buildSalesTrendAnalytics(rows)
    },
    inventory: {
      title: "Inventory Report",
      historyType: "Inventory Report",
      sheetName: "Inventory",
      filePrefix: "InventoryReport",
      endpoint: "/api/reports/inventory",
      requiresDateRange: false,
      columns: [
        { header: "Plant ID", key: "plantId", width: 12 },
        { header: "Plant", key: "plantName", width: 30 },
        { header: "Classification", key: "classificationName", width: 24 },
        { header: "Price", key: "price", width: 14, numFmt: "#,##0.00" },
        { header: "Stock Quantity", key: "stockQuantity", width: 16 }
      ],
      mapRows: (rows) => rows.map((row) => ({
        plantId: row.plantId,
        plantName: row.plantName || "",
        classificationName: row.classificationName || "",
        price: toNumber(row.price),
        stockQuantity: toNumber(row.stockQuantity)
      })),
      summary: (rows) => ({
        label: "Total Plants With Stock",
        value: rows.length
      }),
      buildAnalytics: (rows) => buildInventoryAnalytics(rows)
    },
    customer: {
      title: "Customer Report",
      historyType: "Customer Report",
      sheetName: "Customers",
      filePrefix: "CustomerReport",
      endpoint: "/api/reports/customers",
      requiresDateRange: true,
      dateModalTitle: "Customer Date Range",
      columns: [
        { header: "Customer ID", key: "customerId", width: 14 },
        { header: "Customer Name", key: "fullName", width: 30 },
        { header: "Contact No.", key: "contactNumber", width: 20 },
        { header: "Address", key: "address", width: 46 },
        { header: "Date Added", key: "createdAt", width: 22 }
      ],
      mapRows: (rows) => rows.map((row) => {
        // Handle both camelCase (fullName) and PascalCase (FullName) from the API,
        // and fall back to combining firstName + lastName if fullName is absent or "N/A N/A".
        const firstName = String(row.firstName ?? row.FirstName ?? "").trim();
        const lastName = String(row.lastName ?? row.LastName ?? "").trim();
        const rawFull = String(row.fullName ?? row.FullName ?? "").trim();
        const combinedFallback = [firstName, lastName].filter(v => v && v !== "N/A").join(" ").trim();
        const fullName = (rawFull && rawFull !== "N/A N/A") ? rawFull : (combinedFallback || rawFull || "");
        return {
          customerId: row.customerId ?? row.CustomerId,
          fullName,
          contactNumber: row.contactNumber ?? row.ContactNumber ?? "",
          address: row.address ?? row.Address ?? "",
          createdAt: formatReportDateTime(row.createdAt ?? row.CreatedAt)
        };
      }),
      summary: (rows) => ({
        label: "Customers Added",
        value: rows.length
      }),
      buildAnalytics: (rows) => buildCustomerTrendAnalytics(rows)
    },
    restock: {
      title: "Restock Report",
      historyType: "Restock Report",
      sheetName: "Restock",
      filePrefix: "RestockReport",
      endpoint: "/api/reports/restock",
      requiresDateRange: false,
      columns: [
        { header: "Rank", key: "rank", width: 10 },
        { header: "Plant ID", key: "plantId", width: 12 },
        { header: "Plant", key: "plantName", width: 30 },
        { header: "Classification", key: "classificationName", width: 24 },
        { header: "Price", key: "price", width: 14, numFmt: "#,##0.00" },
        { header: "Stock Quantity", key: "stockQuantity", width: 16 },
        { header: "Last Restocked", key: "lastRestockedAt", width: 22 }
      ],
      mapRows: (rows) => rows.slice(0, 15).map((row, index) => ({
        rank: index + 1,
        plantId: row.plantId,
        plantName: row.plantName || "",
        classificationName: row.classificationName || "",
        price: toNumber(row.price),
        stockQuantity: toNumber(row.stockQuantity),
        lastRestockedAt: formatReportDateTime(row.lastRestockedAt)
      })),
      summary: (rows) => ({
        label: "Recently Restocked Plants",
        value: Math.min(rows.length, 15)
      }),
      buildAnalytics: (rows) => buildRestockTrendAnalytics(rows)
    }
  };

  document.addEventListener("DOMContentLoaded", () => {
    if (!document.querySelector(".reports-page")) {
      return;
    }

    bindReportCards();
    bindDateModal();
    void loadExportHistory();
  });

  function bindReportCards() {
    document.querySelectorAll("[data-export-type]").forEach((button) => {
      if (!(button instanceof HTMLButtonElement)) {
        return;
      }

      button.addEventListener("click", () => {
        const reportType = button.dataset.exportType || "";
        const config = reportConfigs[reportType];

        if (!config) {
          setReportsStatus("Unknown report type.", "is-error");
          return;
        }

        if (config.requiresDateRange) {
          // Some reports are only meaningful within a selected date window.
          openDateModal(reportType);
          return;
        }

        void exportReport(reportType, {});
      });
    });
  }

  function bindDateModal() {
    const modal = document.querySelector("[data-date-modal]");
    const form = document.querySelector("[data-date-form]");
    const closeButton = document.querySelector("[data-close-date-modal]");

    if (!(modal instanceof HTMLElement) || !(form instanceof HTMLFormElement)) {
      return;
    }

    closeButton?.addEventListener("click", closeDateModal);

    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        closeDateModal();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.hasAttribute("hidden")) {
        closeDateModal();
      }
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();

      const statusElement = document.getElementById("date-form-status");
      const startDate = getInputValue(form.elements.namedItem("startDate"));
      const endDate = getInputValue(form.elements.namedItem("endDate"));

      renderLocalStatus(statusElement, "", "");

      if (!startDate || !endDate) {
        renderLocalStatus(statusElement, "Choose both dates.", "is-error");
        return;
      }

      if (endDate < startDate) {
        renderLocalStatus(statusElement, "End date must be on or after start date.", "is-error");
        return;
      }

      const reportType = reportsPageState.activeDateReportType;
      closeDateModal();
      void exportReport(reportType, { startDate, endDate });
    });
  }

  function openDateModal(reportType) {
    const modal = document.querySelector("[data-date-modal]");
    const form = document.querySelector("[data-date-form]");
    const title = document.querySelector("[data-date-modal-title]");
    const config = reportConfigs[reportType];

    if (!(modal instanceof HTMLElement) || !(form instanceof HTMLFormElement) || !config) {
      return;
    }

    reportsPageState.activeDateReportType = reportType;
    form.reset();

    const startInput = form.elements.namedItem("startDate");
    const endInput = form.elements.namedItem("endDate");
    const today = toInputDate(new Date());

    if (startInput instanceof HTMLInputElement) {
      // Default to the first day of the current month for quicker recurring exports.
      startInput.value = toInputDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    }

    if (endInput instanceof HTMLInputElement) {
      endInput.value = today;
    }

    if (title instanceof HTMLElement) {
      title.textContent = config.dateModalTitle || "Select Date Range";
    }

    renderLocalStatus(document.getElementById("date-form-status"), "", "");
    modal.removeAttribute("hidden");
    document.body.classList.add("modal-open");

    if (startInput instanceof HTMLInputElement) {
      startInput.focus();
    }
  }

  function closeDateModal() {
    const modal = document.querySelector("[data-date-modal]");
    const form = document.querySelector("[data-date-form]");

    if (form instanceof HTMLFormElement) {
      form.reset();
    }

    modal?.setAttribute("hidden", "");
    document.body.classList.remove("modal-open");
    reportsPageState.activeDateReportType = "";
  }

  async function exportReport(reportType, filters) {
    const config = reportConfigs[reportType];

    if (!config || reportsPageState.isExporting) {
      return;
    }

    if (typeof ExcelJS === "undefined") {
      setReportsStatus("Excel export library is not available. Check your connection and reload the page.", "is-error");
      return;
    }

    reportsPageState.isExporting = true;
    setExportButtonsBusy(true, reportType);
    setReportsStatus(`Preparing ${config.title}...`, "");

    try {
      const response = await fetch(buildReportUrl(config, filters), {
        method: "GET",
        credentials: "include"
      });

      const result = typeof readJsonResponse === "function"
        ? await readJsonResponse(response, "Unable to load report data.")
        : await response.json();

      if (response.status === 401) {
        if (typeof handleSignedOutState === "function") {
          handleSignedOutState();
        }
        return;
      }

      if (!response.ok || !Array.isArray(result.data)) {
        setReportsStatus(result.message || "Unable to load report data.", "is-error");
        return;
      }

      const rows = config.mapRows(result.data);
      const fileName = `${config.filePrefix}_${formatFileDate(new Date())}.xlsx`;
      const workbook = await buildWorkbook(config, rows, filters, {
        analyticsSourceData: result.data,
        includeAnalyticsSheet: true
      });
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });

      saveWorkbookBlob(blob, fileName);

      const historySaved = await saveExportHistory(fileName, config.historyType, buffer);
      await loadExportHistory();

      if (historySaved) {
        setReportsStatus(`${config.title} exported successfully.`, "is-success");
      } else {
        setReportsStatus(`${config.title} downloaded, but export history could not be saved.`, "is-error");
      }
    } catch {
      setReportsStatus("Unable to export the report. Start RootStock.Api and try again.", "is-error");
    } finally {
      reportsPageState.isExporting = false;
      setExportButtonsBusy(false, reportType);
    }
  }

  function buildReportUrl(config, filters) {
    const url = new URL(`${apiBase}${config.endpoint}`);

    if (config.requiresDateRange) {
      url.searchParams.set("startDate", filters.startDate || "");
      url.searchParams.set("endDate", filters.endDate || "");
    }

    return url.toString();
  }

  async function exportCustomReport(config, rows, filters, options = {}) {
    if (reportsPageState.isExporting) {
      return {
        success: false,
        message: "Another export is already in progress."
      };
    }

    if (typeof ExcelJS === "undefined") {
      return {
        success: false,
        message: "Excel export library is not available."
      };
    }

    reportsPageState.isExporting = true;

    try {
      const workbook = await buildWorkbook(config, rows, filters || {}, {
        analyticsSourceData: options.analyticsSourceData ?? rows,
        includeAnalyticsSheet: options.includeAnalyticsSheet !== false
      });
      const buffer = await workbook.xlsx.writeBuffer();
      const fileName = options.fileName || `${config.filePrefix}_${formatFileDate(new Date())}.xlsx`;
      const blob = new Blob([buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });

      saveWorkbookBlob(blob, fileName);
      const historySaved = await saveExportHistory(fileName, config.historyType, buffer);

      return {
        success: historySaved,
        downloaded: true,
        historySaved,
        message: historySaved
          ? `${config.title} exported successfully.`
          : `${config.title} downloaded, but export history could not be saved.`
      };
    } catch {
      return {
        success: false,
        message: "Unable to export the report."
      };
    } finally {
      reportsPageState.isExporting = false;
    }
  }

  async function buildWorkbook(config, rows, filters, options = {}) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "RootStock";
    workbook.created = new Date();
    workbook.modified = new Date();

    const worksheet = workbook.addWorksheet(config.sheetName);
    const columnCount = config.columns.length;
    const headerRowIndex = 7;
    const signerName = getCurrentUserDisplayName();
    const generatedDate = formatReportDateTime(new Date());
    const reportScope = getReportScope(config, filters);

    worksheet.properties.defaultRowHeight = 20;
    worksheet.pageSetup = {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    };
    worksheet.views = [{ state: "frozen", ySplit: headerRowIndex }];

    config.columns.forEach((column, index) => {
      const worksheetColumn = worksheet.getColumn(index + 1);
      worksheetColumn.width = column.width;

      if (column.numFmt) {
        worksheetColumn.numFmt = column.numFmt;
      }
    });

    await addWorkbookHeader(workbook, worksheet, config, {
      columnCount,
      generatedDate,
      reportScope,
      signerName
    });

    const headerRow = worksheet.getRow(headerRowIndex);
    headerRow.height = 24;

    config.columns.forEach((column, index) => {
      const cell = headerRow.getCell(index + 1);
      cell.value = column.header;
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF095D40" }
      };
      cell.font = {
        name: "Arial",
        color: { argb: "FFFFFFFF" },
        bold: true,
        size: 11
      };
      cell.alignment = {
        vertical: "middle",
        horizontal: "center",
        wrapText: true
      };
      cell.border = thinBorder("FFFFFFFF");
    });

    if (rows.length === 0) {
      const emptyRow = worksheet.getRow(headerRowIndex + 1);
      worksheet.mergeCells(headerRowIndex + 1, 1, headerRowIndex + 1, columnCount);
      emptyRow.getCell(1).value = "No records found.";
      emptyRow.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
      emptyRow.getCell(1).font = { name: "Arial", italic: true, color: { argb: "FF5F5F5F" } };
    } else {
      rows.forEach((rowData) => {
        const row = worksheet.addRow(config.columns.map((column) => rowData[column.key] ?? ""));
        row.height = 22;
        row.eachCell((cell) => {
          cell.font = { name: "Arial", size: 10, color: { argb: "FF333333" } };
          cell.alignment = { vertical: "middle", wrapText: true };
          cell.border = thinBorder("FFD9E5DD");
        });
      });
    }

    addSummaryRow(worksheet, config, rows, columnCount);
    addSignatureBlock(worksheet, signerName, columnCount);

    if (options.includeAnalyticsSheet !== false && typeof config.buildAnalytics === "function") {
      await addAnalyticsSheet(workbook, config, options.analyticsSourceData ?? rows);
    }

    return workbook;
  }

  async function loadLogoBase64() {
    if (reportsPageState.logoDataUrl) {
      return reportsPageState.logoDataUrl;
    }

    try {
      const response = await fetch("/logo.png");
      
      if (!response.ok) {
        return null;
      }
      
      const blob = await response.blob();
      
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          reportsPageState.logoDataUrl = reader.result;
          resolve(reader.result);
        };
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  async function addWorkbookHeader(workbook, worksheet, config, details) {
    const logoDataUrl = await loadLogoBase64();

    if (logoDataUrl) {
      worksheet.mergeCells(1, 1, 2, 1);
      const logoCell1 = worksheet.getCell(1, 1);
      const logoCell2 = worksheet.getCell(2, 1);
      const bgStyle = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF095D40" }
      };
      logoCell1.fill = bgStyle;
      logoCell2.fill = bgStyle;

      if (details.columnCount > 1) {
        worksheet.mergeCells(1, 2, 1, details.columnCount);
        worksheet.mergeCells(2, 2, 2, details.columnCount);
      }

      const imageId = workbook.addImage({
        base64: logoDataUrl,
        extension: "png"
      });

      worksheet.addImage(imageId, {
        tl: { col: 0.2, row: 0.15 },
        ext: { width: 65, height: 65 }
      });
    } else {
      worksheet.mergeCells(1, 1, 1, details.columnCount);
      worksheet.mergeCells(2, 1, 2, details.columnCount);
    }

    worksheet.mergeCells(3, 1, 3, details.columnCount);
    worksheet.mergeCells(4, 1, 4, details.columnCount);
    worksheet.mergeCells(5, 1, 5, details.columnCount);

    worksheet.getRow(1).height = 28;
    worksheet.getRow(2).height = 28;
    worksheet.getRow(3).height = 20;
    worksheet.getRow(4).height = 20;
    worksheet.getRow(5).height = 8;

    const startCol = logoDataUrl && details.columnCount > 1 ? 2 : 1;

    const companyCell = worksheet.getCell(1, startCol);
    companyCell.value = "ROOTSTOCK";
    companyCell.font = { name: "Arial", bold: true, size: 18, color: { argb: "FF095D40" } };
    companyCell.alignment = { horizontal: "center", vertical: "middle" };

    const titleCell = worksheet.getCell(2, startCol);
    titleCell.value = config.title;
    titleCell.font = { name: "Arial", bold: true, size: 14, color: { argb: "FF333333" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };

    const scopeCell = worksheet.getCell(3, 1);
    scopeCell.value = details.reportScope;
    scopeCell.font = { name: "Arial", size: 10, color: { argb: "FF5F5F5F" } };
    scopeCell.alignment = { horizontal: "center", vertical: "middle" };

    const generatedCell = worksheet.getCell(4, 1);
    generatedCell.value = `Generated: ${details.generatedDate} | Signatory: ${details.signerName}`;
    generatedCell.font = { name: "Arial", size: 10, color: { argb: "FF5F5F5F" } };
    generatedCell.alignment = { horizontal: "center", vertical: "middle" };

    const separator = worksheet.getCell(5, 1);
    separator.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF095D40" }
    };
  }

  function addSummaryRow(worksheet, config, rows, columnCount) {
    if (typeof config.summary !== "function") {
      return;
    }

    const summary = config.summary(rows);
    const startRow = worksheet.lastRow.number + 2;
    worksheet.mergeCells(startRow, 1, startRow, Math.max(1, columnCount - 1));

    const labelCell = worksheet.getCell(startRow, 1);
    labelCell.value = summary.label;
    labelCell.font = { name: "Arial", bold: true, color: { argb: "FF095D40" } };
    labelCell.alignment = { horizontal: "right" };

    const valueCell = worksheet.getCell(startRow, columnCount);
    valueCell.value = summary.value;
    valueCell.font = { name: "Arial", bold: true, color: { argb: "FF095D40" } };

    if (typeof config.summaryNumFmt === "string" && config.summaryNumFmt) {
      valueCell.numFmt = config.summaryNumFmt;
    } else if (typeof summary.value === "number" && summary.label.toLowerCase().includes("sales")) {
      valueCell.numFmt = "#,##0.00";
    }
  }

  function addSignatureBlock(worksheet, signerName, columnCount) {
    const startRow = worksheet.lastRow.number + 3;
    const signatureEndColumn = Math.min(4, columnCount);

    worksheet.mergeCells(startRow, 1, startRow, signatureEndColumn);
    worksheet.getCell(startRow, 1).value = "Report Signatory";
    worksheet.getCell(startRow, 1).font = { name: "Arial", bold: true, color: { argb: "FF095D40" } };

    worksheet.mergeCells(startRow + 2, 1, startRow + 2, signatureEndColumn);
    worksheet.getCell(startRow + 2, 1).value = "Signature: ______________________________";
    worksheet.getCell(startRow + 2, 1).font = { name: "Arial", size: 10 };

    worksheet.mergeCells(startRow + 3, 1, startRow + 3, signatureEndColumn);
    worksheet.getCell(startRow + 3, 1).value = `Printed Name: ${signerName}`;
    worksheet.getCell(startRow + 3, 1).font = { name: "Arial", size: 10 };

    worksheet.mergeCells(startRow + 4, 1, startRow + 4, signatureEndColumn);
    worksheet.getCell(startRow + 4, 1).value = "Date Signed: ____________________________";
    worksheet.getCell(startRow + 4, 1).font = { name: "Arial", size: 10 };
  }

  async function addAnalyticsSheet(workbook, config, sourceData) {
    const analytics = config.buildAnalytics(sourceData);

    if (!analytics || !Array.isArray(analytics.charts) || analytics.charts.length === 0) {
      return;
    }

    const worksheet = workbook.addWorksheet("Sheet 2");
    worksheet.properties.defaultRowHeight = 20;
    worksheet.views = [{ state: "frozen", ySplit: 3 }];

    worksheet.mergeCells(1, 1, 1, 8);
    worksheet.getCell(1, 1).value = `${config.title} Analytics`;
    worksheet.getCell(1, 1).font = { name: "Arial", bold: true, size: 16, color: { argb: "FF095D40" } };
    worksheet.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle" };

    worksheet.mergeCells(2, 1, 2, 8);
    worksheet.getCell(2, 1).value = analytics.description || "Trend and summary visuals";
    worksheet.getCell(2, 1).font = { name: "Arial", size: 10, color: { argb: "FF5F5F5F" } };
    worksheet.getCell(2, 1).alignment = { horizontal: "center", vertical: "middle" };

    let currentRow = 4;

    for (const chart of analytics.charts) {
      worksheet.mergeCells(currentRow, 1, currentRow, 8);
      const titleCell = worksheet.getCell(currentRow, 1);
      titleCell.value = chart.title;
      titleCell.font = { name: "Arial", bold: true, size: 12, color: { argb: "FF333333" } };
      titleCell.alignment = { horizontal: "left", vertical: "middle" };

      const imageDataUrl = renderChartImage(chart);

      if (imageDataUrl) {
        const imageId = workbook.addImage({
          base64: imageDataUrl,
          extension: "png"
        });

        worksheet.addImage(imageId, {
          tl: { col: 0, row: currentRow },
          ext: { width: 820, height: 280 }
        });
      }

      currentRow += 16;
      writeChartDataTable(worksheet, currentRow, chart);
      currentRow += Math.max((chart.labels?.length || 0) + 3, 8);
    }
  }

  function writeChartDataTable(worksheet, startRow, chart) {
    const labels = Array.isArray(chart.labels) ? chart.labels : [];
    const series = Array.isArray(chart.series) ? chart.series : [];

    if (labels.length === 0 || series.length === 0) {
      return;
    }

    worksheet.getCell(startRow, 1).value = chart.xLabel || "Label";
    worksheet.getCell(startRow, 1).font = { name: "Arial", bold: true };
    worksheet.getCell(startRow, 2).value = series[0].label || "Value";
    worksheet.getCell(startRow, 2).font = { name: "Arial", bold: true };

    if (series[1]) {
      worksheet.getCell(startRow, 3).value = series[1].label || "Value";
      worksheet.getCell(startRow, 3).font = { name: "Arial", bold: true };
    }

    labels.forEach((label, index) => {
      worksheet.getCell(startRow + index + 1, 1).value = label;

      series.forEach((entry, seriesIndex) => {
        worksheet.getCell(startRow + index + 1, seriesIndex + 2).value = toNumber(entry.values[index]);
      });
    });
  }

  function renderChartImage(chart) {
    const canvas = document.createElement("canvas");
    canvas.width = 820;
    canvas.height = 280;
    const context = canvas.getContext("2d");

    if (!context) {
      return "";
    }

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);

    if (chart.type === "line") {
      drawLineChart(context, canvas, chart);
    } else {
      drawBarChart(context, canvas, chart);
    }

    return canvas.toDataURL("image/png");
  }

  function drawLineChart(context, canvas, chart) {
    const labels = chart.labels || [];
    const values = chart.series?.[0]?.values || [];
    const padding = { top: 36, right: 30, bottom: 48, left: 54 };
    const graphWidth = canvas.width - padding.left - padding.right;
    const graphHeight = canvas.height - padding.top - padding.bottom;
    const maxValue = Math.max(...values, 1);
    const minValue = 0;
    const stepX = labels.length > 1 ? graphWidth / (labels.length - 1) : graphWidth;

    drawChartFrame(context, canvas, chart, padding);

    context.strokeStyle = "#d7e2da";
    context.lineWidth = 1;
    for (let index = 0; index <= 4; index += 1) {
      const y = padding.top + (graphHeight / 4) * index;
      context.beginPath();
      context.moveTo(padding.left, y);
      context.lineTo(canvas.width - padding.right, y);
      context.stroke();
    }

    context.strokeStyle = chart.series?.[0]?.color || "#095d40";
    context.lineWidth = 3;
    context.beginPath();

    values.forEach((value, index) => {
      const x = padding.left + (stepX * index);
      const y = padding.top + graphHeight - (((value - minValue) / (maxValue - minValue || 1)) * graphHeight);

      if (index === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    });

    context.stroke();

    values.forEach((value, index) => {
      const x = padding.left + (stepX * index);
      const y = padding.top + graphHeight - (((value - minValue) / (maxValue - minValue || 1)) * graphHeight);

      context.fillStyle = chart.series?.[0]?.color || "#095d40";
      context.beginPath();
      context.arc(x, y, 4, 0, Math.PI * 2);
      context.fill();

      context.fillStyle = "#333333";
      context.font = "11px Arial";
      context.textAlign = "center";
      context.fillText(String(value), x, y - 10);
    });

    drawXAxisLabels(context, labels, padding, graphWidth, graphHeight, labels.length > 1 ? stepX : 0);
    drawYAxisLabels(context, padding, graphHeight, maxValue);
  }

  function drawBarChart(context, canvas, chart) {
    const labels = chart.labels || [];
    const series = chart.series || [];
    const padding = { top: 36, right: 30, bottom: 58, left: 54 };
    const graphWidth = canvas.width - padding.left - padding.right;
    const graphHeight = canvas.height - padding.top - padding.bottom;
    const allValues = series.flatMap((entry) => entry.values || []);
    const maxValue = Math.max(...allValues, 1);
    const groupWidth = labels.length > 0 ? graphWidth / labels.length : graphWidth;
    const barWidth = Math.max(18, Math.min(48, (groupWidth - 16) / Math.max(series.length, 1)));

    drawChartFrame(context, canvas, chart, padding);

    context.strokeStyle = "#d7e2da";
    context.lineWidth = 1;
    for (let index = 0; index <= 4; index += 1) {
      const y = padding.top + (graphHeight / 4) * index;
      context.beginPath();
      context.moveTo(padding.left, y);
      context.lineTo(canvas.width - padding.right, y);
      context.stroke();
    }

    labels.forEach((label, labelIndex) => {
      const baseX = padding.left + (groupWidth * labelIndex) + (groupWidth / 2);

      series.forEach((entry, seriesIndex) => {
        const value = toNumber(entry.values[labelIndex]);
        const barHeight = (value / (maxValue || 1)) * graphHeight;
        const x = baseX - ((series.length * barWidth) / 2) + (seriesIndex * barWidth);
        const y = padding.top + graphHeight - barHeight;

        context.fillStyle = entry.color || "#095d40";
        context.fillRect(x, y, barWidth - 4, barHeight);

        context.fillStyle = "#333333";
        context.font = "10px Arial";
        context.textAlign = "center";
        context.fillText(String(value), x + ((barWidth - 4) / 2), y - 8);
      });
    });

    drawXAxisLabels(context, labels, padding, graphWidth, graphHeight, groupWidth, true);
    drawYAxisLabels(context, padding, graphHeight, maxValue);

    if (series.length > 1) {
      drawLegend(context, series, canvas.width - padding.right - 180, 14);
    }
  }

  function drawChartFrame(context, canvas, chart, padding) {
    context.fillStyle = "#333333";
    context.font = "bold 16px Arial";
    context.textAlign = "left";
    context.fillText(chart.title || "", padding.left, 22);

    context.strokeStyle = "#9fb3a7";
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(padding.left, padding.top);
    context.lineTo(padding.left, canvas.height - padding.bottom);
    context.lineTo(canvas.width - padding.right, canvas.height - padding.bottom);
    context.stroke();
  }

  function drawXAxisLabels(context, labels, padding, graphWidth, graphHeight, stepX, isGrouped = false) {
    context.fillStyle = "#5f5f5f";
    context.font = "10px Arial";
    context.textAlign = "center";

    labels.forEach((label, index) => {
      const x = isGrouped
        ? padding.left + (stepX * index) + (stepX / 2)
        : padding.left + (stepX * index);
      const y = padding.top + graphHeight + 18;
      const displayLabel = String(label).length > 14 ? `${String(label).slice(0, 14)}...` : String(label);
      context.fillText(displayLabel, x, y);
    });
  }

  function drawYAxisLabels(context, padding, graphHeight, maxValue) {
    context.fillStyle = "#5f5f5f";
    context.font = "10px Arial";
    context.textAlign = "right";

    for (let index = 0; index <= 4; index += 1) {
      const value = Math.round((maxValue / 4) * (4 - index));
      const y = padding.top + (graphHeight / 4) * index + 4;
      context.fillText(String(value), padding.left - 8, y);
    }
  }

  function drawLegend(context, series, x, y) {
    series.forEach((entry, index) => {
      const top = y + (index * 18);
      context.fillStyle = entry.color || "#095d40";
      context.fillRect(x, top, 12, 12);
      context.fillStyle = "#333333";
      context.font = "10px Arial";
      context.textAlign = "left";
      context.fillText(entry.label || "", x + 18, top + 10);
    });
  }

  async function saveExportHistory(fileName, reportType, buffer) {
    try {
      const response = await fetch(`${apiBase}/api/reports/history`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          fileName,
          reportType,
          fileData: arrayBufferToBase64(buffer)
        })
      });

      const result = typeof readJsonResponse === "function"
        ? await readJsonResponse(response, "Unable to save export history.")
        : await response.json();

      return response.ok && result.success !== false;
    } catch {
      return false;
    }
  }

  let historyData = [];
  const historySortRules = [];

  function renderHistoryTable() {
    const tableBody = document.querySelector("[data-history-table-body]");
    if (!(tableBody instanceof HTMLElement)) {
      return;
    }

    if (window.RootStockTableSort) {
      window.RootStockTableSort.updateHeaderUI(".reports-table thead", historySortRules);
    }

    if (historyData.length === 0) {
      tableBody.innerHTML = '<tr><td colspan="5">No reports exported yet.</td></tr>';
      return;
    }

    const extractors = {
      fileName: (i) => i.fileName || "",
      reportType: (i) => i.reportType || "",
      exportedAt: (i) => i.exportedAt || "",
      exportedBy: (i) => i.exportedBy || ""
    };

    const sorted = window.RootStockTableSort
      ? window.RootStockTableSort.sortList(historyData, historySortRules, extractors)
      : historyData;

    tableBody.innerHTML = sorted.map(buildHistoryRowMarkup).join("");
  }

  async function loadExportHistory() {
    const tableBody = document.querySelector("[data-history-table-body]");

    if (!(tableBody instanceof HTMLElement)) {
      return;
    }

    tableBody.innerHTML = '<tr><td colspan="5">Loading export history...</td></tr>';

    try {
      const response = await fetch(`${apiBase}/api/reports/history`, {
        method: "GET",
        credentials: "include"
      });

      const result = typeof readJsonResponse === "function"
        ? await readJsonResponse(response, "Unable to load export history.")
        : await response.json();

      if (response.status === 401) {
        if (typeof handleSignedOutState === "function") {
          handleSignedOutState();
        }
        return;
      }

      if (!response.ok || !Array.isArray(result.data)) {
        tableBody.innerHTML = `<tr><td colspan="5">${escapeReportHtml(result.message || "Unable to load export history.")}</td></tr>`;
        return;
      }

      historyData = result.data;
      const thead = document.querySelector(".reports-table thead");
      if (thead && window.RootStockTableSort) {
        window.RootStockTableSort.bindHeaderClicks(thead, historySortRules, () => {
          renderHistoryTable();
        });
      }
      renderHistoryTable();
    } catch {
      tableBody.innerHTML = '<tr><td colspan="5">Unable to reach the API.</td></tr>';
    }
  }

  function buildHistoryRowMarkup(item) {
    const downloadUrl = `${apiBase}/api/reports/history/${encodeURIComponent(item.exportId)}/download`;

    return `
      <tr>
        <td>
          <span class="excel-file-icon" aria-hidden="true">X</span>
          ${escapeReportHtml(item.fileName || "")}
        </td>
        <td>${escapeReportHtml(item.reportType || "")}</td>
        <td>${escapeReportHtml(formatReportDateTime(item.exportedAt))}</td>
        <td>${escapeReportHtml(item.exportedBy || "")}</td>
        <td>
          <a class="history-open-link" href="${downloadUrl}">
            <span class="history-open-icon" aria-hidden="true"></span>
            Open
          </a>
        </td>
      </tr>
    `;
  }

  function saveWorkbookBlob(blob, fileName) {
    if (typeof saveAs === "function") {
      saveAs(blob, fileName);
      return;
    }

    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function setExportButtonsBusy(isBusy, activeType) {
    document.querySelectorAll("[data-export-type]").forEach((button) => {
      if (!(button instanceof HTMLButtonElement)) {
        return;
      }

      const isActive = button.dataset.exportType === activeType;
      button.disabled = isBusy;

      if (isBusy && isActive) {
        button.textContent = "Exporting...";
      } else {
        button.textContent = "Export to Excel";
      }
    });
  }

  function setReportsStatus(message, stateClass) {
    renderLocalStatus(document.getElementById("reports-feedback"), message, stateClass);
  }

  function renderLocalStatus(element, message, stateClass) {
    if (!element) {
      return;
    }

    if (typeof renderStatus === "function") {
      renderStatus(element, message, stateClass);
      return;
    }

    element.classList.remove("is-error", "is-success");
    element.textContent = message;

    if (stateClass) {
      element.classList.add(stateClass);
    }
  }

  function getCurrentUserDisplayName() {
    const currentUser = typeof getStoredUser === "function" ? getStoredUser() : null;
    const name =
      currentUser?.name ||
      currentUser?.fullName ||
      [currentUser?.firstName, currentUser?.lastName].filter(Boolean).join(" ") ||
      currentUser?.username ||
      currentUser?.email ||
      "RootStock User";

    return String(name).trim() || "RootStock User";
  }

  function getReportScope(config, filters) {
    if (filters && typeof filters.reportScope === "string" && filters.reportScope.trim()) {
      return filters.reportScope.trim();
    }

    if (!config.requiresDateRange) {
      return `Report Date: ${formatReportDate(new Date())}`;
    }

    return `Date Range: ${formatReportDate(filters.startDate)} to ${formatReportDate(filters.endDate)}`;
  }

  function thinBorder(color) {
    return {
      top: { style: "thin", color: { argb: color } },
      left: { style: "thin", color: { argb: color } },
      bottom: { style: "thin", color: { argb: color } },
      right: { style: "thin", color: { argb: color } }
    };
  }

  function buildSalesTrendAnalytics(rows) {
    const uniqueOrders = [];
    const seenOrderIds = new Set();

    rows.forEach((row) => {
      const orderId = row?.orderId;

      if (seenOrderIds.has(orderId)) {
        return;
      }

      seenOrderIds.add(orderId);
      uniqueOrders.push(row);
    });

    const grouped = groupCountAndTotalByDate(uniqueOrders, "dateOrdered", "orderTotal");

    return {
      description: "Sheet 2 contains a sales trend chart based on exported transactions.",
      charts: [
        {
          type: "line",
          title: "Sales Trend",
          xLabel: "Date",
          labels: grouped.labels,
          series: [
            {
              label: "Sales Total",
              values: grouped.totals,
              color: "#095d40"
            }
          ]
        }
      ]
    };
  }

  function buildCustomerTrendAnalytics(rows) {
    // Normalize raw API rows so groupCountByDate can always find the createdAt field
    // regardless of whether the API serializes as camelCase or PascalCase.
    const normalizedRows = rows.map(r => ({
      ...r,
      createdAt: r.createdAt ?? r.CreatedAt
    }));
    const grouped = groupCountByDate(normalizedRows, "createdAt");

    return {
      description: "Sheet 2 contains a customer visit trend chart based on customer additions in the selected period.",
      charts: [
        {
          type: "line",
          title: "Customer Visit Trend",
          xLabel: "Date",
          labels: grouped.labels,
          series: [
            {
              label: "Customers",
              values: grouped.counts,
              color: "#2e8b57"
            }
          ]
        }
      ]
    };
  }

  function buildRestockTrendAnalytics(rows) {
    const grouped = groupCountByDate(rows, "lastRestockedAt");

    return {
      description: "Sheet 2 contains a restock trend chart based on the most recently restocked plants in this export.",
      charts: [
        {
          type: "line",
          title: "Restock Trend",
          xLabel: "Date",
          labels: grouped.labels,
          series: [
            {
              label: "Restocked Plants",
              values: grouped.counts,
              color: "#c06c2b"
            }
          ]
        }
      ]
    };
  }

  function buildInventoryAnalytics(rows) {
    const topPlants = [...rows]
      .sort((left, right) => toNumber(right.stockQuantity) - toNumber(left.stockQuantity))
      .slice(0, 7);

    const labels = topPlants.map((row) => row.plantName || `Plant ${row.plantId}`);
    const stockValues = topPlants.map((row) => toNumber(row.stockQuantity));
    const priceValues = topPlants.map((row) => toNumber(row.price));
    const inventoryValues = topPlants.map((row) => toNumber(row.stockQuantity) * toNumber(row.price));

    return {
      description: "Sheet 2 contains three bar graphs for the 7 highest-stock plants in the export.",
      charts: [
        {
          type: "bar",
          title: "Top 7 Plants by Stock Quantity",
          xLabel: "Plant",
          labels,
          series: [
            {
              label: "Stock Quantity",
              values: stockValues,
              color: "#095d40"
            }
          ]
        },
        {
          type: "bar",
          title: "Top 7 Plants by Unit Price",
          xLabel: "Plant",
          labels,
          series: [
            {
              label: "Unit Price",
              values: priceValues,
              color: "#4f7f4f"
            }
          ]
        },
        {
          type: "bar",
          title: "Top 7 Plants by Inventory Value",
          xLabel: "Plant",
          labels,
          series: [
            {
              label: "Inventory Value",
              values: inventoryValues,
              color: "#a76b2d"
            }
          ]
        }
      ]
    };
  }

  function groupCountByDate(rows, dateKey) {
    const countsByDate = new Map();
    const dateMap = new Map();

    rows.forEach((row) => {
      const parsedDate = parseDateValue(row?.[dateKey]);
      if (!parsedDate) return;

      const label = formatShortDate(parsedDate);
      if (!dateMap.has(label)) {
        dateMap.set(label, parsedDate.getTime());
      }

      countsByDate.set(label, (countsByDate.get(label) || 0) + 1);
    });

    const labels = Array.from(countsByDate.keys()).sort((a, b) => dateMap.get(a) - dateMap.get(b));
    return {
      labels,
      counts: labels.map((label) => countsByDate.get(label) || 0)
    };
  }

  function groupCountAndTotalByDate(rows, dateKey, totalKey) {
    const grouped = new Map();
    const dateMap = new Map();

    rows.forEach((row) => {
      const parsedDate = parseDateValue(row?.[dateKey]);
      if (!parsedDate) return;

      const label = formatShortDate(parsedDate);
      if (!dateMap.has(label)) {
        dateMap.set(label, parsedDate.getTime());
      }

      const current = grouped.get(label) || { count: 0, total: 0 };
      current.count += 1;
      current.total += toNumber(row?.[totalKey]);
      grouped.set(label, current);
    });

    const labels = Array.from(grouped.keys()).sort((a, b) => dateMap.get(a) - dateMap.get(b));
    return {
      labels,
      counts: labels.map((label) => grouped.get(label)?.count || 0),
      totals: labels.map((label) => roundCurrency(grouped.get(label)?.total || 0))
    };
  }

  function formatShortDate(value) {
    const parsedDate = parseDateValue(value);

    if (!parsedDate) {
      return "";
    }

    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric"
    }).format(parsedDate);
  }

  function roundCurrency(value) {
    return Math.round((toNumber(value) + Number.EPSILON) * 100) / 100;
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = "";

    for (let index = 0; index < bytes.length; index += chunkSize) {
      const chunk = bytes.subarray(index, index + chunkSize);
      binary += String.fromCharCode.apply(null, chunk);
    }

    return window.btoa(binary);
  }

  function toInputDate(date) {
    const localDate = new Date(date);
    localDate.setMinutes(localDate.getMinutes() - localDate.getTimezoneOffset());
    return localDate.toISOString().slice(0, 10);
  }

  function formatFileDate(date) {
    const parsedDate = new Date(date);
    const month = parsedDate.toLocaleString("en-US", { month: "short" }).replace(".", "");
    const day = String(parsedDate.getDate()).padStart(2, "0");
    const year = parsedDate.getFullYear();
    return `${month}${day}${year}`;
  }

  function formatReportDate(value) {
    if (!value) {
      return "";
    }

    const parsedDate = parseDateValue(value);

    if (!parsedDate) {
      return "";
    }

    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric"
    }).format(parsedDate);
  }

  function formatReportDateTime(value) {
    if (!value) {
      return "";
    }

    const parsedDate = parseDateValue(value);

    if (!parsedDate) {
      return "";
    }

    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    }).format(parsedDate);
  }

  function parseDateValue(value) {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value;
    }

    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [year, month, day] = value.split("-").map(Number);
      return new Date(year, month - 1, day);
    }

    const parsedDate = new Date(value);
    return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
  }

  function formatOrderStatus(status) {
    const normalized = String(status || "").replaceAll("_", " ").trim();

    if (!normalized) {
      return "";
    }

    return normalized.replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function toNumber(value) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : 0;
  }

  function getInputValue(input) {
    return input instanceof HTMLInputElement ? input.value.trim() : "";
  }

  function escapeReportHtml(value) {
    if (typeof escapeHtml === "function") {
      return escapeHtml(value);
    }

    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  window.RootStockReports = {
    exportCustomReport,
    formatFileDate,
    formatReportDate,
    formatReportDateTime,
    formatOrderStatus,
    toNumber
  };
})();
