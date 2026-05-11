namespace RootStock.Api.Models;

public sealed class PasswordResetRequestCreateRequest
{
    public string? Email { get; init; }
}

public sealed class PasswordResetRequestActionResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public Dictionary<string, string[]>? Errors { get; init; }

    public PasswordResetRequestDto? Data { get; init; }
}

public sealed class PasswordResetRequestsResponse
{
    public bool Success { get; init; }

    public string Message { get; init; } = string.Empty;

    public List<PasswordResetRequestDto>? Data { get; init; }
}

public sealed class PasswordResetRequestDto
{
    public int RequestId { get; init; }

    public int UserId { get; init; }

    public string Username { get; init; } = string.Empty;

    public string Email { get; init; } = string.Empty;

    public string FullName { get; init; } = string.Empty;

    public string Status { get; init; } = "pending";

    public DateTime RequestedAt { get; init; }

    public DateTime? ReviewedAt { get; init; }

    public int? ReviewedByUserId { get; init; }
}
