namespace RootStock.Api.Models;

public sealed class CreateCustomerRequest
{
    public string? FirstName { get; init; }

    public string? LastName { get; init; }

    public string? ContactNumber { get; init; }

    public string? Address { get; init; }
}
