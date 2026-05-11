namespace RootStock.Api.Models;

public sealed class AdminUserResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public Dictionary<string, string[]>? Errors { get; init; }

    public AdminUserDto? Data { get; init; }
}

public sealed class AdminUsersResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public List<AdminUserDto>? Data { get; init; }
}

public sealed class AdminUserDto
{
    public int UserId { get; init; }

    public string Username { get; init; } = string.Empty;

    public string Email { get; init; } = string.Empty;

    public string FullName { get; init; } = string.Empty;

    public string FirstName { get; init; } = string.Empty;

    public string LastName { get; init; } = string.Empty;

    public string Status { get; init; } = "active";
}
