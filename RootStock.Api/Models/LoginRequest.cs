namespace RootStock.Api.Models;

public sealed class LoginRequest
{
    public string? LoginIdentifier { get; init; }

    public string? Password { get; init; }
}
