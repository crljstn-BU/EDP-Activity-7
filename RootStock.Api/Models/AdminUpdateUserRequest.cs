namespace RootStock.Api.Models;

public sealed class AdminUpdateUserRequest
{
    public string? Email { get; init; }

    public string? FullName { get; init; }
}
