namespace RootStock.Api.Models;

public sealed class CreateCustomerRequest
{
    public string? FirstName { get; init; }

    public string? LastName { get; init; }

    public string? ContactNumber { get; init; }

    public string? Address { get; init; }
 
    public string? LeadStatus { get; init; }
}

public sealed class BatchCreateCustomerRequest
{
    public List<CreateCustomerRequest>? Customers { get; init; }
}
