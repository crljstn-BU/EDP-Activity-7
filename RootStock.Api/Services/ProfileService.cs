using MySqlConnector;
using RootStock.Api.Database;
using RootStock.Api.Models;

namespace RootStock.Api.Services;

public sealed class ProfileService
{
    private const string AdminRole = "admin";
    private const string UserRole = "user";
    private const string ActiveStatus = "active";
    private const string InactiveStatus = "inactive";

    private readonly MySqlConnectionFactory _connectionFactory;
    private readonly string _adminEmail;

    public ProfileService(MySqlConnectionFactory connectionFactory, IConfiguration configuration)
    {
        _connectionFactory = connectionFactory;
        _adminEmail = (configuration["Auth:AdminEmail"] ?? string.Empty).Trim();
    }

    public async Task<ProfileServiceResult> GetProfileAsync(int userId, CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var profile = await GetProfileAsync(connection, userId, cancellationToken);

        if (profile is null)
        {
            return NotFound("The requested profile could not be found.");
        }

        return Success("Profile loaded successfully.", profile);
    }

    public async Task<ProfileServiceResult> UpdateProfileAsync(int userId, UpdateProfileRequest request, CancellationToken cancellationToken)
    {
        var normalizedName = NormalizeValue(request.Name);
        var normalizedPhoneNumber = NormalizeValue(request.PhoneNumber);
        var normalizedAddress = NormalizeValue(request.Address);
        // The database stores first and last name separately, so the form's single field is split here.
        var (firstName, lastName) = SplitName(normalizedName);
        var errors = Validate(firstName, lastName, normalizedPhoneNumber, normalizedAddress);

        if (errors.Count > 0)
        {
            return ValidationFailure("Please correct the highlighted profile details.", errors);
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingProfile = await GetProfileAsync(connection, userId, cancellationToken);

        if (existingProfile is null)
        {
            return NotFound("The requested profile could not be found.");
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE `ADMIN_ACCOUNTS`
            SET `first_Name` = @firstName,
                `last_Name` = @lastName,
                `phone_number` = @phoneNumber,
                `address` = @address
            WHERE `admin_ID` = @userId;
            """;
        command.Parameters.AddWithValue("@firstName", ToDbValue(firstName));
        command.Parameters.AddWithValue("@lastName", ToDbValue(lastName));
        command.Parameters.AddWithValue("@phoneNumber", ToDbValue(normalizedPhoneNumber));
        command.Parameters.AddWithValue("@address", ToDbValue(normalizedAddress));
        command.Parameters.AddWithValue("@userId", userId);

        await command.ExecuteNonQueryAsync(cancellationToken);

        var updatedProfile = new ProfileDto
        {
            UserId = existingProfile.UserId,
            Username = existingProfile.Username,
            Email = existingProfile.Email,
            Role = ResolveRole(existingProfile.Email),
            Name = CombineName(firstName, lastName),
            PhoneNumber = normalizedPhoneNumber,
            Address = normalizedAddress
        };

        return Success("Profile saved successfully.", updatedProfile);
    }

    public async Task<ProfileServiceResult> DeactivateProfileAsync(int userId, CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingProfile = await GetProfileAsync(connection, userId, cancellationToken);

        if (existingProfile is null)
        {
            return NotFound("The requested profile could not be found.");
        }

        if (ResolveRole(existingProfile.Email) == AdminRole)
        {
            // The primary admin is protected from self-deactivation to avoid locking the system out.
            return Failure(StatusCodes.Status400BadRequest, "The admin account cannot deactivate itself.");
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE `ADMIN_ACCOUNTS`
            SET `status` = @status
            WHERE `admin_ID` = @userId;
            """;
        command.Parameters.AddWithValue("@status", InactiveStatus);
        command.Parameters.AddWithValue("@userId", userId);

        await command.ExecuteNonQueryAsync(cancellationToken);
        return SuccessWithoutData("Account deactivated successfully.");
    }

    public async Task<ProfileServiceResult> DeleteProfileAsync(int userId, CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingProfile = await GetProfileAsync(connection, userId, cancellationToken);

        if (existingProfile is null)
        {
            return NotFound("The requested profile could not be found.");
        }

        if (ResolveRole(existingProfile.Email) == AdminRole)
        {
            // The same guard applies to deletion so the bootstrap admin account always remains available.
            return Failure(StatusCodes.Status400BadRequest, "The admin account cannot delete itself.");
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            DELETE FROM `ADMIN_ACCOUNTS`
            WHERE `admin_ID` = @userId;
            """;
        command.Parameters.AddWithValue("@userId", userId);

        await command.ExecuteNonQueryAsync(cancellationToken);
        return SuccessWithoutData("Account deleted successfully.");
    }

    private static Dictionary<string, string[]> Validate(string firstName, string lastName, string phoneNumber, string address)
    {
        var errors = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);

        if (firstName.Length > 45)
        {
            errors["name"] = ["The first name portion must not exceed 45 characters."];
            return errors;
        }

        if (lastName.Length > 45)
        {
            errors["name"] = ["The last name portion must not exceed 45 characters."];
            return errors;
        }

        if (phoneNumber.Length > 30)
        {
            errors["phoneNumber"] = ["Phone number must not exceed 30 characters."];
            return errors;
        }

        if (address.Length > 120)
        {
            errors["address"] = ["Address must not exceed 120 characters."];
            return errors;
        }

        return errors;
    }

    private async Task<ProfileDto?> GetProfileAsync(MySqlConnection connection, int userId, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `admin_ID`, `username`, `email`, `first_Name`, `last_Name`, `phone_number`, `address`, `status`
            FROM `ADMIN_ACCOUNTS`
            WHERE `admin_ID` = @userId
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@userId", userId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        var userIdOrdinal = reader.GetOrdinal("admin_ID");
        var usernameOrdinal = reader.GetOrdinal("username");
        var emailOrdinal = reader.GetOrdinal("email");
        var firstNameOrdinal = reader.GetOrdinal("first_Name");
        var lastNameOrdinal = reader.GetOrdinal("last_Name");
        var phoneNumberOrdinal = reader.GetOrdinal("phone_number");
        var addressOrdinal = reader.GetOrdinal("address");
        var statusOrdinal = reader.GetOrdinal("status");

        var email = reader.GetString(emailOrdinal);
        var firstName = reader.IsDBNull(firstNameOrdinal) ? string.Empty : reader.GetString(firstNameOrdinal).Trim();
        var lastName = reader.IsDBNull(lastNameOrdinal) ? string.Empty : reader.GetString(lastNameOrdinal).Trim();
        var phoneNumber = reader.IsDBNull(phoneNumberOrdinal) ? string.Empty : reader.GetString(phoneNumberOrdinal).Trim();
        var address = reader.IsDBNull(addressOrdinal) ? string.Empty : reader.GetString(addressOrdinal).Trim();
        // Missing status values are treated as active for backwards compatibility with older rows.
        var status = reader.IsDBNull(statusOrdinal) ? ActiveStatus : reader.GetString(statusOrdinal).Trim().ToLowerInvariant();

        return new ProfileDto
        {
            UserId = reader.GetInt32(userIdOrdinal),
            Username = reader.GetString(usernameOrdinal),
            Email = email,
            Role = ResolveRole(email),
            Name = CombineName(firstName, lastName),
            PhoneNumber = phoneNumber,
            Address = address,
            Status = status
        };
    }

    private static ProfileServiceResult Success(string message, ProfileDto profile)
    {
        return new ProfileServiceResult(
            StatusCodes.Status200OK,
            new ProfileResponse
            {
                Success = true,
                Message = message,
                Data = profile
            });
    }

    private static ProfileServiceResult SuccessWithoutData(string message)
    {
        return new ProfileServiceResult(
            StatusCodes.Status200OK,
            new ProfileResponse
            {
                Success = true,
                Message = message
            });
    }

    private static ProfileServiceResult ValidationFailure(string message, Dictionary<string, string[]> errors)
    {
        return new ProfileServiceResult(
            StatusCodes.Status400BadRequest,
            new ProfileResponse
            {
                Success = false,
                Message = message,
                Errors = errors
            });
    }

    private static ProfileServiceResult NotFound(string message)
    {
        return new ProfileServiceResult(
            StatusCodes.Status404NotFound,
            new ProfileResponse
            {
                Success = false,
                Message = message
            });
    }

    private static ProfileServiceResult Failure(int statusCode, string message)
    {
        return new ProfileServiceResult(
            statusCode,
            new ProfileResponse
            {
                Success = false,
                Message = message
            });
    }

    private static string NormalizeValue(string? value)
    {
        return string.IsNullOrWhiteSpace(value)
            ? string.Empty
            : value.Trim();
    }

    private static object ToDbValue(string value)
    {
        return string.IsNullOrWhiteSpace(value) ? DBNull.Value : value;
    }

    private static (string FirstName, string LastName) SplitName(string fullName)
    {
        if (string.IsNullOrWhiteSpace(fullName))
        {
            return (string.Empty, string.Empty);
        }

        var parts = fullName
            .Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        if (parts.Length == 0)
        {
            return (string.Empty, string.Empty);
        }

        var firstName = parts[0];
        var lastName = parts.Length > 1 ? string.Join(' ', parts.Skip(1)) : string.Empty;
        return (firstName, lastName);
    }

    private static string CombineName(string firstName, string lastName)
    {
        return string.Join(' ', new[] { firstName, lastName }.Where(static value => !string.IsNullOrWhiteSpace(value)));
    }

    private string ResolveRole(string email)
    {
        return !string.IsNullOrWhiteSpace(_adminEmail)
            && email.Equals(_adminEmail, StringComparison.OrdinalIgnoreCase)
            ? AdminRole
            : UserRole;
    }
}

public sealed record ProfileServiceResult(int StatusCode, ProfileResponse Response);
