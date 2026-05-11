namespace RootStock.Api.Models;

public sealed class ProfileResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public Dictionary<string, string[]>? Errors { get; init; }

    public ProfileDto? Data { get; init; }
}

public sealed class ProfileDto
{
    public int UserId { get; init; }

    public string Username { get; init; } = string.Empty;

    public string Email { get; init; } = string.Empty;

    public string Role { get; init; } = "user";

    public string Name { get; init; } = string.Empty;

    public string PhoneNumber { get; init; } = string.Empty;

    public string Address { get; init; } = string.Empty;

    public string Status { get; init; } = "active";
}

public sealed class UpdateProfileRequest
{
    public string? Name { get; init; }

    public string? PhoneNumber { get; init; }

    public string? Address { get; init; }
}
