using System.Security.Cryptography;

namespace RootStock.Api.Security;

public sealed class PasswordHasher
{
    private const int SaltSize = 16;
    private const int HashSize = 32;
    private const int Iterations = 100_000;

    public string HashPassword(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, HashSize);

        return $"pbkdf2${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public PasswordVerificationResult VerifyPassword(string password, string storedValue)
    {
        if (string.IsNullOrWhiteSpace(storedValue))
        {
            return PasswordVerificationResult.Failed();
        }

        if (!storedValue.StartsWith("pbkdf2$", StringComparison.Ordinal))
        {
            var legacyMatch = string.Equals(password, storedValue, StringComparison.Ordinal);
            return legacyMatch
                ? PasswordVerificationResult.Success(needsRehash: true)
                : PasswordVerificationResult.Failed();
        }

        var parts = storedValue.Split('$', StringSplitOptions.RemoveEmptyEntries);

        if (parts.Length != 4 || !int.TryParse(parts[1], out var iterations))
        {
            return PasswordVerificationResult.Failed();
        }

        var salt = Convert.FromBase64String(parts[2]);
        var expectedHash = Convert.FromBase64String(parts[3]);
        var actualHash = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, expectedHash.Length);

        var isValid = CryptographicOperations.FixedTimeEquals(actualHash, expectedHash);
        return isValid
            ? PasswordVerificationResult.Success(needsRehash: iterations < Iterations)
            : PasswordVerificationResult.Failed();
    }
}

public sealed record PasswordVerificationResult(bool IsValid, bool NeedsRehash)
{
    public static PasswordVerificationResult Success(bool needsRehash) => new(true, needsRehash);

    public static PasswordVerificationResult Failed() => new(false, false);
}
