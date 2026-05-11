namespace RootStock.Api.Models;

public sealed class AdminCreateUserRequest
{
    public string? Email { get; init; }

    public string? Password { get; init; }

    public string? FullName { get; init; }

    public string? Status { get; init; }
}
