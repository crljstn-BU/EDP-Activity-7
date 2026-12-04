namespace RootStock.Api.Models;

public sealed class OrderListResponse
{
    public bool Success { get; init; }
    public string? Message { get; init; }
    public IEnumerable<OrderListItemDto>? Data { get; init; }
}

public sealed class OrderItemResponse
{
    public bool Success { get; init; }
    public string? Message { get; init; }
    public OrderDetailDto? Data { get; init; }
}

public sealed class SaveOrderRequest
{
    public int? CustomerId { get; set; }
    public DateTime? DateOrdered { get; set; }
    public string? Status { get; set; }
    public List<SaveOrderLineItemRequest>? Items { get; set; }
}

public sealed class SaveOrderLineItemRequest
{
    public int? PlantId { get; set; }
    public int? Quantity { get; set; }
}

public sealed class UpdateOrderStatusRequest
{
    public string? Status { get; set; }
}

public class OrderListItemDto
{
    public int OrderId { get; init; }
    public string Status { get; init; } = "pending";
    public decimal Amount { get; init; }
    public int CustomerId { get; init; }
    public string CustomerName { get; init; } = string.Empty;
    public string Address { get; init; } = string.Empty;
    public string ContactNumber { get; init; } = string.Empty;
    public DateTime DateOrdered { get; init; }
}

public sealed class OrderDetailDto : OrderListItemDto
{
    public List<OrderLineItemDto>? Items { get; init; }
}

public sealed class OrderLineItemDto
{
    public int PlantId { get; init; }
    public string PlantName { get; init; } = string.Empty;
    public decimal UnitPrice { get; init; }
    public int Quantity { get; init; }
    public decimal LineTotal { get; init; }
}
