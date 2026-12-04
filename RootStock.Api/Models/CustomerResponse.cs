namespace RootStock.Api.Models;

public sealed class CustomerListResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public IEnumerable<CustomerItemDto>? Data { get; init; }
}

public sealed class CustomerItemResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public CustomerItemDto? Data { get; init; }
}

public sealed class CustomerItemDto
{
    public int CustomerId { get; init; }

    public string FirstName { get; init; } = string.Empty;

    public string LastName { get; init; } = string.Empty;

    public string FullName { get; init; } = string.Empty;

    public string ContactNumber { get; init; } = string.Empty;

    public string Address { get; init; } = string.Empty;
}

public sealed class BatchCustomerResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public int AddedCount { get; init; }

    public int SkippedCount { get; init; }

    public List<CustomerItemDto>? Data { get; init; }

    public List<string>? Errors { get; init; }
}
