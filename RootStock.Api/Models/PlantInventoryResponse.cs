namespace RootStock.Api.Models;

public class PlantInventoryResponse
{
    public bool Success { get; set; }
    public string? Message { get; set; }
    public IEnumerable<PlantItem>? Data { get; set; }
}

public class PlantItem
{
    public int PlantId { get; set; }
    public string PlantName { get; set; } = string.Empty;
    public string ClassificationName { get; set; } = string.Empty;
    public decimal Price { get; set; }
    public int StockQuantity { get; set; }
}
