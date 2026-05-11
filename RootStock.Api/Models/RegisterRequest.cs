namespace RootStock.Api.Models;

public sealed class RegisterRequest
{
    public string? Email { get; init; }

    public string? Password { get; init; }
}
