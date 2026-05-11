namespace RootStock.Api.Models;

public class CreatePlantRequest
{
    public string? PlantName { get; set; }
    public string? ClassificationName { get; set; }
    public decimal? Price { get; set; }
    public int? StockQuantity { get; set; }
}

public class PlantItemResponse
{
    public bool Success { get; set; }
    public string? Message { get; set; }
    public PlantItem? Data { get; set; }
}
