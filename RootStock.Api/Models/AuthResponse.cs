namespace RootStock.Api.Models;

public sealed class AuthResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public Dictionary<string, string[]>? Errors { get; init; }

    public AuthUserDto? Data { get; init; }
}

public sealed class AuthUserDto
{
    public int UserId { get; init; }

    public string Username { get; init; } = string.Empty;

    public string Email { get; init; } = string.Empty;

    public string Role { get; init; } = "user";
}
