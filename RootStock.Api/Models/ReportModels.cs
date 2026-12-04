namespace RootStock.Api.Models;

public sealed class ReportDataResponse<T>
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public IEnumerable<T>? Data { get; init; }
}

public sealed class SalesReportRowDto
{
    public int OrderId { get; init; }
    public DateTime DateOrdered { get; init; }
    public string Status { get; init; } = string.Empty;
    public string CustomerName { get; init; } = string.Empty;
    public string ContactNumber { get; init; } = string.Empty;
    public string PlantName { get; init; } = string.Empty;
    public int Quantity { get; init; }
    public decimal UnitPrice { get; init; }
    public decimal LineTotal { get; init; }
    public decimal OrderTotal { get; init; }
}

public sealed class InventoryReportRowDto
{
    public int PlantId { get; init; }
    public string PlantName { get; init; } = string.Empty;
    public string ClassificationName { get; init; } = string.Empty;
    public decimal Price { get; init; }
    public int StockQuantity { get; init; }
    public DateTime? LastRestockedAt { get; init; }
}

public sealed class CustomerReportRowDto
{
    [System.Text.Json.Serialization.JsonPropertyName("customerId")]
    public int CustomerId { get; init; }

    [System.Text.Json.Serialization.JsonPropertyName("fullName")]
    public string FullName { get; init; } = string.Empty;

    [System.Text.Json.Serialization.JsonPropertyName("contactNumber")]
    public string ContactNumber { get; init; } = string.Empty;

    [System.Text.Json.Serialization.JsonPropertyName("address")]
    public string Address { get; init; } = string.Empty;

    [System.Text.Json.Serialization.JsonPropertyName("createdAt")]
    public DateTime CreatedAt { get; init; }
}

public sealed class RestockReportRowDto
{
    public int PlantId { get; init; }
    public string PlantName { get; init; } = string.Empty;
    public string ClassificationName { get; init; } = string.Empty;
    public decimal Price { get; init; }
    public int StockQuantity { get; init; }
    public DateTime? LastRestockedAt { get; init; }
}

public sealed class ExportHistoryListResponse
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public IEnumerable<ExportHistoryItemDto>? Data { get; init; }
}

public sealed class ExportHistoryItemDto
{
    public int ExportId { get; init; }
    public string FileName { get; init; } = string.Empty;
    public string ReportType { get; init; } = string.Empty;
    public DateTime ExportedAt { get; init; }
    public string ExportedBy { get; init; } = string.Empty;
}

public sealed class CreateExportHistoryRequest
{
    public string? FileName { get; init; }
    public string? ReportType { get; init; }
    public string? FileData { get; init; }
}

public sealed class CreateExportHistoryResponse
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
}
