using System.ComponentModel.DataAnnotations;
using System.Text;
using MySqlConnector;
using RootStock.Api.Database;
using RootStock.Api.Models;
using RootStock.Api.Security;

namespace RootStock.Api.Services;

public sealed class AuthService
{
    private const string AdminRole = "admin";
    private const string UserRole = "user";
    private const string PendingResetStatus = "pending";
    private const string ApprovedResetStatus = "approved";
    private const string DeniedResetStatus = "denied";
    private const string ApprovedTemporaryPassword = "Temp1234";

    private readonly MySqlConnectionFactory _connectionFactory;
    private readonly PasswordHasher _passwordHasher;
    private readonly EmailAddressAttribute _emailValidator = new();
    private readonly string _adminEmail;

    public AuthService(MySqlConnectionFactory connectionFactory, PasswordHasher passwordHasher, IConfiguration configuration)
    {
        _connectionFactory = connectionFactory;
        _passwordHasher = passwordHasher;
        _adminEmail = (configuration["Auth:AdminEmail"] ?? string.Empty).Trim();
    }

    public async Task<AuthServiceResult> RegisterAsync(RegisterRequest request, CancellationToken cancellationToken)
    {
        var email = (request.Email ?? string.Empty).Trim();
        var password = request.Password ?? string.Empty;
        var errors = ValidateRegistration(email, password);

        if (errors.Count > 0)
        {
            return ValidationFailure("Please correct the highlighted registration errors.", errors);
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        if (await EmailExistsAsync(connection, email, cancellationToken))
        {
            return ValidationFailure(
                "An account with that email already exists.",
                new Dictionary<string, string[]>
                {
                    ["email"] = ["That email address is already registered."]
                });
        }

        // Usernames are derived centrally so registration and admin-created accounts follow the same pattern.
        var username = await GenerateUsernameAsync(connection, email, cancellationToken);
        var passwordHash = _passwordHasher.HashPassword(password);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO `ADMIN_ACCOUNTS` (`username`, `password_hash`, `email`, `status`)
            VALUES (@username, @passwordHash, @email, 'active');
            """;
        command.Parameters.AddWithValue("@username", username);
        command.Parameters.AddWithValue("@passwordHash", passwordHash);
        command.Parameters.AddWithValue("@email", email);

        await command.ExecuteNonQueryAsync(cancellationToken);

        return new AuthServiceResult(
            StatusCodes.Status201Created,
            new AuthResponse
            {
                Success = true,
                Message = $"Account created successfully. Your username is {username}. Redirecting to login...",
                Data = new AuthUserDto
                {
                    UserId = Convert.ToInt32(command.LastInsertedId),
                    Username = username,
                    Email = email,
                    Role = ResolveRole(email)
                }
            });
    }

    public async Task<PasswordResetRequestActionServiceResult> CreatePasswordResetRequestAsync(
        PasswordResetRequestCreateRequest request,
        CancellationToken cancellationToken)
    {
        var email = NormalizeValue(request.Email);
        var errors = ValidatePasswordResetRequest(email);

        if (errors.Count > 0)
        {
            return PasswordResetValidationFailure("Please correct the highlighted email address.", errors);
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingUser = await GetUserByEmailAsync(connection, email, cancellationToken);

        if (existingUser is null || ResolveRole(existingUser.Email) == AdminRole)
        {
            return new PasswordResetRequestActionServiceResult(
                StatusCodes.Status404NotFound,
                new PasswordResetRequestActionResponse
                {
                    Success = false,
                    Message = "No staff account was found for that email."
                });
        }

        // Prevent stacking duplicate pending requests for the same person while admin review is outstanding.
        var pendingRequest = await GetPendingPasswordResetRequestForUserAsync(connection, existingUser.UserId, cancellationToken);

        if (pendingRequest is not null)
        {
            return new PasswordResetRequestActionServiceResult(
                StatusCodes.Status200OK,
                new PasswordResetRequestActionResponse
                {
                    Success = true,
                    Message = "A password reset request is already pending admin review.",
                    Data = pendingRequest
                });
        }

        var fullName = !string.IsNullOrWhiteSpace(existingUser.FullName)
            ? existingUser.FullName
            : existingUser.Username;

        await using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO `PASSWORD_RESET_REQUESTS`
                (`requested_user_ID`, `requested_username`, `requested_email`, `requested_full_name`, `status`)
            VALUES
                (@userId, @username, @email, @fullName, @status);
            """;
        command.Parameters.AddWithValue("@userId", existingUser.UserId);
        command.Parameters.AddWithValue("@username", existingUser.Username);
        command.Parameters.AddWithValue("@email", existingUser.Email);
        command.Parameters.AddWithValue("@fullName", fullName);
        command.Parameters.AddWithValue("@status", PendingResetStatus);
        await command.ExecuteNonQueryAsync(cancellationToken);

        var createdRequest = await GetPasswordResetRequestByIdAsync(
            connection,
            Convert.ToInt32(command.LastInsertedId),
            cancellationToken);

        return new PasswordResetRequestActionServiceResult(
            StatusCodes.Status201Created,
            new PasswordResetRequestActionResponse
            {
                Success = true,
                Message = "Your password reset request has been sent to the admin.",
                Data = createdRequest
            });
    }

    public async Task<AdminUserServiceResult> CreateUserAsync(AdminCreateUserRequest request, CancellationToken cancellationToken)
    {
        var email = (request.Email ?? string.Empty).Trim();
        var password = request.Password ?? string.Empty;
        var fullName = NormalizeValue(request.FullName);
        var status = NormalizeStatus(request.Status);
        var (firstName, lastName) = SplitName(fullName);
        var errors = ValidateAdminUserCreation(email, password, firstName, lastName, status);

        if (errors.Count > 0)
        {
            return AdminValidationFailure("Please correct the highlighted user details.", errors);
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        if (await EmailExistsAsync(connection, email, cancellationToken))
        {
            return AdminValidationFailure(
                "An account with that email already exists.",
                new Dictionary<string, string[]>
                {
                    ["email"] = ["That email address is already registered."]
                });
        }

        var username = await GenerateUsernameAsync(connection, email, cancellationToken);
        var passwordHash = _passwordHasher.HashPassword(password);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO `ADMIN_ACCOUNTS` (`username`, `password_hash`, `email`, `first_Name`, `last_Name`, `status`)
            VALUES (@username, @passwordHash, @email, @firstName, @lastName, @status);
            """;
        command.Parameters.AddWithValue("@username", username);
        command.Parameters.AddWithValue("@passwordHash", passwordHash);
        command.Parameters.AddWithValue("@email", email);
        command.Parameters.AddWithValue("@firstName", ToDbValue(firstName));
        command.Parameters.AddWithValue("@lastName", ToDbValue(lastName));
        command.Parameters.AddWithValue("@status", status);

        await command.ExecuteNonQueryAsync(cancellationToken);

        return new AdminUserServiceResult(
            StatusCodes.Status201Created,
            new AdminUserResponse
            {
                Success = true,
                Message = $"User {username} created successfully.",
                Data = new AdminUserDto
                {
                    UserId = Convert.ToInt32(command.LastInsertedId),
                    Username = username,
                    Email = email,
                    FullName = CombineName(firstName, lastName),
                    FirstName = firstName,
                    LastName = lastName,
                    Status = status
                }
            });
    }

    public async Task<AdminUsersServiceResult> GetUsersAsync(CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `admin_ID`, `username`, `email`, `first_Name`, `last_Name`, `status`
            FROM `ADMIN_ACCOUNTS`
            ORDER BY `admin_ID` DESC;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var users = new List<AdminUserDto>();

        while (await reader.ReadAsync(cancellationToken))
        {
            var email = reader.GetString("email");

            if (ResolveRole(email) == AdminRole)
            {
                // The configured admin account is managed separately and should not appear in the staff list UI.
                continue;
            }

            var firstName = reader.IsDBNull(reader.GetOrdinal("first_Name")) ? string.Empty : reader.GetString("first_Name").Trim();
            var lastName = reader.IsDBNull(reader.GetOrdinal("last_Name")) ? string.Empty : reader.GetString("last_Name").Trim();
            var status = reader.IsDBNull(reader.GetOrdinal("status")) ? "active" : reader.GetString("status").Trim().ToLowerInvariant();

            users.Add(new AdminUserDto
            {
                UserId = reader.GetInt32("admin_ID"),
                Username = reader.GetString("username"),
                Email = email,
                FullName = CombineName(firstName, lastName),
                FirstName = firstName,
                LastName = lastName,
                Status = status
            });
        }

        return new AdminUsersServiceResult(
            StatusCodes.Status200OK,
            new AdminUsersResponse
            {
                Success = true,
                Message = "Users loaded successfully.",
                Data = users
            });
    }

    public async Task<PasswordResetRequestsServiceResult> GetPasswordResetRequestsAsync(CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `request_ID`, `requested_user_ID`, `requested_username`, `requested_email`,
                   `requested_full_name`, `status`, `requested_at`, `reviewed_at`, `reviewed_by_user_ID`
            FROM `PASSWORD_RESET_REQUESTS`
            ORDER BY (`status` = 'pending') DESC, `requested_at` DESC, `request_ID` DESC;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var requests = new List<PasswordResetRequestDto>();

        while (await reader.ReadAsync(cancellationToken))
        {
            requests.Add(MapPasswordResetRequest(reader));
        }

        return new PasswordResetRequestsServiceResult(
            StatusCodes.Status200OK,
            new PasswordResetRequestsResponse
            {
                Success = true,
                Message = "Password reset notifications loaded successfully.",
                Data = requests
            });
    }

    public async Task<PasswordResetRequestActionServiceResult> ApprovePasswordResetRequestAsync(
        int requestId,
        int actingUserId,
        CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingRequest = await GetPasswordResetRequestByIdAsync(connection, requestId, cancellationToken);

        if (existingRequest is null)
        {
            return PasswordResetRequestNotFound();
        }

        if (!string.Equals(existingRequest.Status, PendingResetStatus, StringComparison.OrdinalIgnoreCase))
        {
            return PasswordResetRequestAlreadyReviewed(existingRequest.Status);
        }

        var targetUser = await GetUserByIdAsync(connection, existingRequest.UserId, cancellationToken);

        if (targetUser is null || ResolveRole(targetUser.Email) == AdminRole)
        {
            return new PasswordResetRequestActionServiceResult(
                StatusCodes.Status400BadRequest,
                new PasswordResetRequestActionResponse
                {
                    Success = false,
                    Message = "This password reset request no longer points to an eligible staff account."
                });
        }

        // Approval both marks the request reviewed and rotates the user to a known temporary password.
        var newPasswordHash = _passwordHasher.HashPassword(ApprovedTemporaryPassword);

        await using (var updatePasswordCommand = connection.CreateCommand())
        {
            updatePasswordCommand.CommandText = """
                UPDATE `ADMIN_ACCOUNTS`
                SET `password_hash` = @passwordHash
                WHERE `admin_ID` = @userId;
                """;
            updatePasswordCommand.Parameters.AddWithValue("@passwordHash", newPasswordHash);
            updatePasswordCommand.Parameters.AddWithValue("@userId", targetUser.UserId);
            await updatePasswordCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        await UpdatePasswordResetRequestStatusAsync(
            connection,
            requestId,
            ApprovedResetStatus,
            actingUserId,
            cancellationToken);

        var updatedRequest = await GetPasswordResetRequestByIdAsync(connection, requestId, cancellationToken);

        return new PasswordResetRequestActionServiceResult(
            StatusCodes.Status200OK,
            new PasswordResetRequestActionResponse
            {
                Success = true,
                Message = $"Password reset approved. {targetUser.Email} can now sign in with {ApprovedTemporaryPassword}.",
                Data = updatedRequest
            });
    }

    public async Task<PasswordResetRequestActionServiceResult> DenyPasswordResetRequestAsync(
        int requestId,
        int actingUserId,
        CancellationToken cancellationToken)
    {
        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingRequest = await GetPasswordResetRequestByIdAsync(connection, requestId, cancellationToken);

        if (existingRequest is null)
        {
            return PasswordResetRequestNotFound();
        }

        if (!string.Equals(existingRequest.Status, PendingResetStatus, StringComparison.OrdinalIgnoreCase))
        {
            return PasswordResetRequestAlreadyReviewed(existingRequest.Status);
        }

        await UpdatePasswordResetRequestStatusAsync(
            connection,
            requestId,
            DeniedResetStatus,
            actingUserId,
            cancellationToken);

        var updatedRequest = await GetPasswordResetRequestByIdAsync(connection, requestId, cancellationToken);

        return new PasswordResetRequestActionServiceResult(
            StatusCodes.Status200OK,
            new PasswordResetRequestActionResponse
            {
                Success = true,
                Message = "Password reset request denied.",
                Data = updatedRequest
            });
    }

    public async Task<AdminUserServiceResult> UpdateUserStatusAsync(
        int userId,
        int actingUserId,
        AdminUpdateUserStatusRequest request,
        CancellationToken cancellationToken)
    {
        var status = NormalizeStatus(request.Status);

        if (status is not ("active" or "inactive"))
        {
            return AdminValidationFailure(
                "Please correct the highlighted user details.",
                new Dictionary<string, string[]>
                {
                    ["status"] = ["Status must be active or inactive."]
                });
        }

        if (userId == actingUserId)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status400BadRequest,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The admin account cannot change its own status."
                });
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingUser = await GetUserByIdAsync(connection, userId, cancellationToken);

        if (existingUser is null)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status404NotFound,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The requested user could not be found."
                });
        }

        if (ResolveRole(existingUser.Email) == AdminRole)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status400BadRequest,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The admin account cannot be modified here."
                });
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE `ADMIN_ACCOUNTS`
            SET `status` = @status
            WHERE `admin_ID` = @userId;
            """;
        command.Parameters.AddWithValue("@status", status);
        command.Parameters.AddWithValue("@userId", userId);
        await command.ExecuteNonQueryAsync(cancellationToken);

        return new AdminUserServiceResult(
            StatusCodes.Status200OK,
            new AdminUserResponse
            {
                Success = true,
                Message = $"User {existingUser.Username} is now {status}.",
                Data = new AdminUserDto
                {
                    UserId = existingUser.UserId,
                    Username = existingUser.Username,
                    Email = existingUser.Email,
                    FullName = existingUser.FullName,
                    FirstName = existingUser.FirstName,
                    LastName = existingUser.LastName,
                    Status = status
                }
            });
    }

    public async Task<AdminUserServiceResult> UpdateUserAsync(
        int userId,
        int actingUserId,
        AdminUpdateUserRequest request,
        CancellationToken cancellationToken)
    {
        if (userId == actingUserId)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status400BadRequest,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The admin account cannot edit its own record here."
                });
        }

        var email = NormalizeValue(request.Email);
        var fullName = NormalizeValue(request.FullName);
        var (firstName, lastName) = SplitName(fullName);
        var errors = ValidateAdminUserUpdate(email, firstName, lastName);

        if (errors.Count > 0)
        {
            return AdminValidationFailure("Please correct the highlighted user details.", errors);
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingUser = await GetUserByIdAsync(connection, userId, cancellationToken);

        if (existingUser is null)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status404NotFound,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The requested user could not be found."
                });
        }

        if (ResolveRole(existingUser.Email) == AdminRole)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status400BadRequest,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The admin account cannot be modified here."
                });
        }

        if (await EmailExistsAsync(connection, email, userId, cancellationToken))
        {
            return AdminValidationFailure(
                "An account with that email already exists.",
                new Dictionary<string, string[]>
                {
                    ["email"] = ["That email address is already registered."]
                });
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE `ADMIN_ACCOUNTS`
            SET `email` = @email,
                `first_Name` = @firstName,
                `last_Name` = @lastName
            WHERE `admin_ID` = @userId;
            """;
        command.Parameters.AddWithValue("@email", email);
        command.Parameters.AddWithValue("@firstName", ToDbValue(firstName));
        command.Parameters.AddWithValue("@lastName", ToDbValue(lastName));
        command.Parameters.AddWithValue("@userId", userId);
        await command.ExecuteNonQueryAsync(cancellationToken);

        return new AdminUserServiceResult(
            StatusCodes.Status200OK,
            new AdminUserResponse
            {
                Success = true,
                Message = $"User {existingUser.Username} updated successfully.",
                Data = new AdminUserDto
                {
                    UserId = existingUser.UserId,
                    Username = existingUser.Username,
                    Email = email,
                    FullName = CombineName(firstName, lastName),
                    FirstName = firstName,
                    LastName = lastName,
                    Status = existingUser.Status
                }
            });
    }

    public async Task<AdminUserServiceResult> DeleteUserAsync(
        int userId,
        int actingUserId,
        CancellationToken cancellationToken)
    {
        if (userId == actingUserId)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status400BadRequest,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The admin account cannot delete its own record here."
                });
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var existingUser = await GetUserByIdAsync(connection, userId, cancellationToken);

        if (existingUser is null)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status404NotFound,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The requested user could not be found."
                });
        }

        if (ResolveRole(existingUser.Email) == AdminRole)
        {
            return new AdminUserServiceResult(
                StatusCodes.Status400BadRequest,
                new AdminUserResponse
                {
                    Success = false,
                    Message = "The admin account cannot be deleted here."
                });
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            DELETE FROM `ADMIN_ACCOUNTS`
            WHERE `admin_ID` = @userId;
            """;
        command.Parameters.AddWithValue("@userId", userId);
        await command.ExecuteNonQueryAsync(cancellationToken);

        return new AdminUserServiceResult(
            StatusCodes.Status200OK,
            new AdminUserResponse
            {
                Success = true,
                Message = $"User {existingUser.Username} deleted successfully.",
                Data = existingUser
            });
    }

    public async Task<AuthServiceResult> LoginAsync(LoginRequest request, CancellationToken cancellationToken)
    {
        var loginIdentifier = (request.LoginIdentifier ?? string.Empty).Trim();
        var password = request.Password ?? string.Empty;
        var errors = ValidateLogin(loginIdentifier, password);

        if (errors.Count > 0)
        {
            return ValidationFailure("Please enter your username/email and password.", errors);
        }

        await using var connection = _connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `admin_ID`, `username`, `email`, `status`, `password_hash`
            FROM `ADMIN_ACCOUNTS`
            WHERE `username` = @loginIdentifier OR `email` = @loginIdentifier
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@loginIdentifier", loginIdentifier);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return AuthenticationFailure("Invalid username/email or password.");
        }

        var userIdOrdinal = reader.GetOrdinal("admin_ID");
        var usernameOrdinal = reader.GetOrdinal("username");
        var emailOrdinal = reader.GetOrdinal("email");
        var statusOrdinal = reader.GetOrdinal("status");
        var passwordHashOrdinal = reader.GetOrdinal("password_hash");

        var userId = reader.GetInt32(userIdOrdinal);
        var username = reader.GetString(usernameOrdinal);
        var email = reader.GetString(emailOrdinal);
        var status = reader.GetString(statusOrdinal);
        var storedHash = reader.IsDBNull(passwordHashOrdinal) ? string.Empty : reader.GetString(passwordHashOrdinal);

        if (!status.Equals("active", StringComparison.OrdinalIgnoreCase))
        {
            return new AuthServiceResult(
                StatusCodes.Status403Forbidden,
                new AuthResponse
                {
                    Success = false,
                    Message = "This account is inactive."
                });
        }

        var verificationResult = _passwordHasher.VerifyPassword(password, storedHash);

        if (!verificationResult.IsValid)
        {
            return AuthenticationFailure("Invalid username/email or password.");
        }

        await reader.CloseAsync();

        if (verificationResult.NeedsRehash)
        {
            await UpgradePasswordHashAsync(connection, userId, password, cancellationToken);
        }

        return new AuthServiceResult(
            StatusCodes.Status200OK,
            new AuthResponse
            {
                Success = true,
                Message = $"Welcome back, {username}.",
                Data = new AuthUserDto
                {
                    UserId = userId,
                    Username = username,
                    Email = email,
                    Role = ResolveRole(email)
                }
            });
    }

    private string ResolveRole(string email)
    {
        return !string.IsNullOrWhiteSpace(_adminEmail)
            && email.Equals(_adminEmail, StringComparison.OrdinalIgnoreCase)
            ? AdminRole
            : UserRole;
    }

    private async Task<AdminUserDto?> GetUserByIdAsync(MySqlConnection connection, int userId, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `admin_ID`, `username`, `email`, `first_Name`, `last_Name`, `status`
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

        var firstName = reader.IsDBNull(reader.GetOrdinal("first_Name")) ? string.Empty : reader.GetString("first_Name").Trim();
        var lastName = reader.IsDBNull(reader.GetOrdinal("last_Name")) ? string.Empty : reader.GetString("last_Name").Trim();
        var status = reader.IsDBNull(reader.GetOrdinal("status")) ? "active" : reader.GetString("status").Trim().ToLowerInvariant();

        return new AdminUserDto
        {
            UserId = reader.GetInt32("admin_ID"),
            Username = reader.GetString("username"),
            Email = reader.GetString("email"),
            FullName = CombineName(firstName, lastName),
            FirstName = firstName,
            LastName = lastName,
            Status = status
        };
    }

    private async Task<AdminUserDto?> GetUserByEmailAsync(MySqlConnection connection, string email, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `admin_ID`, `username`, `email`, `first_Name`, `last_Name`, `status`
            FROM `ADMIN_ACCOUNTS`
            WHERE `email` = @email
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@email", email);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return MapAdminUser(reader);
    }

    private async Task<PasswordResetRequestDto?> GetPendingPasswordResetRequestForUserAsync(
        MySqlConnection connection,
        int userId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `request_ID`, `requested_user_ID`, `requested_username`, `requested_email`,
                   `requested_full_name`, `status`, `requested_at`, `reviewed_at`, `reviewed_by_user_ID`
            FROM `PASSWORD_RESET_REQUESTS`
            WHERE `requested_user_ID` = @userId AND `status` = @status
            ORDER BY `requested_at` DESC, `request_ID` DESC
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@userId", userId);
        command.Parameters.AddWithValue("@status", PendingResetStatus);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return MapPasswordResetRequest(reader);
    }

    private async Task<PasswordResetRequestDto?> GetPasswordResetRequestByIdAsync(
        MySqlConnection connection,
        int requestId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `request_ID`, `requested_user_ID`, `requested_username`, `requested_email`,
                   `requested_full_name`, `status`, `requested_at`, `reviewed_at`, `reviewed_by_user_ID`
            FROM `PASSWORD_RESET_REQUESTS`
            WHERE `request_ID` = @requestId
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@requestId", requestId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return MapPasswordResetRequest(reader);
    }

    private static AdminUserDto MapAdminUser(MySqlDataReader reader)
    {
        var firstName = reader.IsDBNull(reader.GetOrdinal("first_Name")) ? string.Empty : reader.GetString("first_Name").Trim();
        var lastName = reader.IsDBNull(reader.GetOrdinal("last_Name")) ? string.Empty : reader.GetString("last_Name").Trim();
        var status = reader.IsDBNull(reader.GetOrdinal("status")) ? "active" : reader.GetString("status").Trim().ToLowerInvariant();

        return new AdminUserDto
        {
            UserId = reader.GetInt32("admin_ID"),
            Username = reader.GetString("username"),
            Email = reader.GetString("email"),
            FullName = CombineName(firstName, lastName),
            FirstName = firstName,
            LastName = lastName,
            Status = status
        };
    }

    private static PasswordResetRequestDto MapPasswordResetRequest(MySqlDataReader reader)
    {
        var reviewedAtOrdinal = reader.GetOrdinal("reviewed_at");
        var reviewedByOrdinal = reader.GetOrdinal("reviewed_by_user_ID");

        return new PasswordResetRequestDto
        {
            RequestId = reader.GetInt32("request_ID"),
            UserId = reader.GetInt32("requested_user_ID"),
            Username = reader.GetString("requested_username"),
            Email = reader.GetString("requested_email"),
            FullName = reader.IsDBNull(reader.GetOrdinal("requested_full_name"))
                ? string.Empty
                : reader.GetString("requested_full_name").Trim(),
            Status = reader.GetString("status").Trim().ToLowerInvariant(),
            RequestedAt = reader.GetDateTime("requested_at"),
            ReviewedAt = reader.IsDBNull(reviewedAtOrdinal) ? null : reader.GetDateTime(reviewedAtOrdinal),
            ReviewedByUserId = reader.IsDBNull(reviewedByOrdinal) ? null : reader.GetInt32(reviewedByOrdinal)
        };
    }

    private async Task UpdatePasswordResetRequestStatusAsync(
        MySqlConnection connection,
        int requestId,
        string status,
        int actingUserId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE `PASSWORD_RESET_REQUESTS`
            SET `status` = @status,
                `reviewed_at` = UTC_TIMESTAMP(),
                `reviewed_by_user_ID` = @actingUserId
            WHERE `request_ID` = @requestId;
            """;
        command.Parameters.AddWithValue("@status", status);
        command.Parameters.AddWithValue("@actingUserId", actingUserId);
        command.Parameters.AddWithValue("@requestId", requestId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private Dictionary<string, string[]> ValidateAdminUserCreation(
        string email,
        string password,
        string firstName,
        string lastName,
        string status)
    {
        var errors = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        AddRegistrationErrors(errors, email, password);

        if (string.IsNullOrWhiteSpace(firstName) && string.IsNullOrWhiteSpace(lastName))
        {
            AddError(errors, "fullName", "Full name is required.");
            return ToFinalDictionary(errors);
        }

        if (firstName.Length > 45)
        {
            AddError(errors, "fullName", "The first name portion must not exceed 45 characters.");
            return ToFinalDictionary(errors);
        }

        if (lastName.Length > 45)
        {
            AddError(errors, "fullName", "The last name portion must not exceed 45 characters.");
            return ToFinalDictionary(errors);
        }

        if (status is not ("active" or "inactive"))
        {
            AddError(errors, "status", "Status must be active or inactive.");
            return ToFinalDictionary(errors);
        }

        return ToFinalDictionary(errors);
    }

    private Dictionary<string, string[]> ValidateAdminUserUpdate(
        string email,
        string firstName,
        string lastName)
    {
        var errors = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        if (string.IsNullOrWhiteSpace(email))
        {
            AddError(errors, "email", "Email is required.");
            return ToFinalDictionary(errors);
        }

        if (!_emailValidator.IsValid(email))
        {
            AddError(errors, "email", "Enter a valid email address.");
            return ToFinalDictionary(errors);
        }

        if (email.Length > 255)
        {
            AddError(errors, "email", "Email must not exceed 255 characters.");
            return ToFinalDictionary(errors);
        }

        if (string.IsNullOrWhiteSpace(firstName) && string.IsNullOrWhiteSpace(lastName))
        {
            AddError(errors, "fullName", "Full name is required.");
            return ToFinalDictionary(errors);
        }

        if (firstName.Length > 45)
        {
            AddError(errors, "fullName", "The first name portion must not exceed 45 characters.");
            return ToFinalDictionary(errors);
        }

        if (lastName.Length > 45)
        {
            AddError(errors, "fullName", "The last name portion must not exceed 45 characters.");
            return ToFinalDictionary(errors);
        }

        return ToFinalDictionary(errors);
    }

    private Dictionary<string, string[]> ValidateRegistration(string email, string password)
    {
        var errors = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        AddRegistrationErrors(errors, email, password);
        return ToFinalDictionary(errors);
    }

    private Dictionary<string, string[]> ValidatePasswordResetRequest(string email)
    {
        var errors = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        if (string.IsNullOrWhiteSpace(email))
        {
            AddError(errors, "email", "Email is required.");
            return ToFinalDictionary(errors);
        }

        if (!_emailValidator.IsValid(email))
        {
            AddError(errors, "email", "Enter a valid email address.");
            return ToFinalDictionary(errors);
        }

        if (email.Length > 255)
        {
            AddError(errors, "email", "Email must not exceed 255 characters.");
            return ToFinalDictionary(errors);
        }

        return ToFinalDictionary(errors);
    }

    private void AddRegistrationErrors(Dictionary<string, List<string>> errors, string email, string password)
    {

        if (string.IsNullOrWhiteSpace(email))
        {
            AddError(errors, "email", "Email is required.");
            return;
        }

        if (!_emailValidator.IsValid(email))
        {
            AddError(errors, "email", "Enter a valid email address.");
            return;
        }

        if (email.Length > 255)
        {
            AddError(errors, "email", "Email must not exceed 255 characters.");
            return;
        }

        if (string.IsNullOrWhiteSpace(password))
        {
            AddError(errors, "password", "Password is required.");
            return;
        }

        if (password.Length < 8)
        {
            AddError(errors, "password", "Password must be at least 8 characters long.");
            return;
        }

        if (password.Length > 128)
        {
            AddError(errors, "password", "Password must not exceed 128 characters.");
            return;
        }

        if (!password.Any(char.IsLower))
        {
            AddError(errors, "password", "Password must include at least one lowercase letter.");
            return;
        }

        if (!password.Any(char.IsUpper))
        {
            AddError(errors, "password", "Password must include at least one uppercase letter.");
            return;
        }

        if (!password.Any(char.IsDigit))
        {
            AddError(errors, "password", "Password must include at least one number.");
            return;
        }
    }

    private static Dictionary<string, string[]> ValidateLogin(string loginIdentifier, string password)
    {
        var errors = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        if (string.IsNullOrWhiteSpace(loginIdentifier))
        {
            AddError(errors, "loginIdentifier", "Username or email is required.");
            return ToFinalDictionary(errors);
        }

        if (string.IsNullOrWhiteSpace(password))
        {
            AddError(errors, "password", "Password is required.");
            return ToFinalDictionary(errors);
        }

        return ToFinalDictionary(errors);
    }

    private async Task<bool> EmailExistsAsync(MySqlConnection connection, string email, CancellationToken cancellationToken)
    {
        return await EmailExistsAsync(connection, email, excludedUserId: null, cancellationToken);
    }

    private async Task<bool> EmailExistsAsync(
        MySqlConnection connection,
        string email,
        int? excludedUserId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = excludedUserId.HasValue
            ? "SELECT 1 FROM `ADMIN_ACCOUNTS` WHERE `email` = @email AND `admin_ID` <> @excludedUserId LIMIT 1;"
            : "SELECT 1 FROM `ADMIN_ACCOUNTS` WHERE `email` = @email LIMIT 1;";
        command.Parameters.AddWithValue("@email", email);

        if (excludedUserId.HasValue)
        {
            command.Parameters.AddWithValue("@excludedUserId", excludedUserId.Value);
        }

        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is not null;
    }

    private async Task<bool> UsernameExistsAsync(MySqlConnection connection, string username, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1 FROM `ADMIN_ACCOUNTS` WHERE `username` = @username LIMIT 1;";
        command.Parameters.AddWithValue("@username", username);
        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is not null;
    }

    private async Task<string> GenerateUsernameAsync(MySqlConnection connection, string email, CancellationToken cancellationToken)
    {
        var localPart = email.Split('@', 2)[0];
        var baseUsername = BuildUsernameBase(localPart);
        var candidate = baseUsername;
        var suffix = 1;

        while (await UsernameExistsAsync(connection, candidate, cancellationToken))
        {
            suffix++;
            var suffixText = suffix.ToString();
            var trimmedBase = baseUsername.Length + suffixText.Length > 60
                ? baseUsername[..(60 - suffixText.Length)]
                : baseUsername;
            candidate = $"{trimmedBase}{suffixText}";
        }

        return candidate;
    }

    private static string BuildUsernameBase(string input)
    {
        var builder = new StringBuilder();

        foreach (var character in input.ToLowerInvariant())
        {
            if (char.IsLetterOrDigit(character))
            {
                builder.Append(character);
                continue;
            }

            if ((character == '.' || character == '_' || character == '-') && builder.Length > 0)
            {
                builder.Append(character);
            }
        }

        var username = builder.ToString().Trim('.', '_', '-');

        if (string.IsNullOrWhiteSpace(username))
        {
            username = "user";
        }

        return username.Length > 60 ? username[..60] : username;
    }

    private async Task UpgradePasswordHashAsync(MySqlConnection connection, int userId, string password, CancellationToken cancellationToken)
    {
        var newHash = _passwordHasher.HashPassword(password);

        await using var command = connection.CreateCommand();
        command.CommandText = "UPDATE `ADMIN_ACCOUNTS` SET `password_hash` = @passwordHash WHERE `admin_ID` = @userId;";
        command.Parameters.AddWithValue("@passwordHash", newHash);
        command.Parameters.AddWithValue("@userId", userId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static string NormalizeValue(string? value)
    {
        return string.IsNullOrWhiteSpace(value)
            ? string.Empty
            : value.Trim();
    }

    private static string NormalizeStatus(string? status)
    {
        return string.IsNullOrWhiteSpace(status)
            ? string.Empty
            : status.Trim().ToLowerInvariant();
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

    private static AuthServiceResult ValidationFailure(string message, Dictionary<string, string[]> errors)
    {
        return new AuthServiceResult(
            StatusCodes.Status400BadRequest,
            new AuthResponse
            {
                Success = false,
                Message = message,
                Errors = errors
            });
    }

    private static AuthServiceResult AuthenticationFailure(string message)
    {
        return new AuthServiceResult(
            StatusCodes.Status401Unauthorized,
            new AuthResponse
            {
                Success = false,
                Message = message
            });
    }

    private static AdminUserServiceResult AdminValidationFailure(string message, Dictionary<string, string[]> errors)
    {
        return new AdminUserServiceResult(
            StatusCodes.Status400BadRequest,
            new AdminUserResponse
            {
                Success = false,
                Message = message,
                Errors = errors
            });
    }

    private static PasswordResetRequestActionServiceResult PasswordResetValidationFailure(
        string message,
        Dictionary<string, string[]> errors)
    {
        return new PasswordResetRequestActionServiceResult(
            StatusCodes.Status400BadRequest,
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = message,
                Errors = errors
            });
    }

    private static PasswordResetRequestActionServiceResult PasswordResetRequestNotFound()
    {
        return new PasswordResetRequestActionServiceResult(
            StatusCodes.Status404NotFound,
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = "The requested password reset notification could not be found."
            });
    }

    private static PasswordResetRequestActionServiceResult PasswordResetRequestAlreadyReviewed(string status)
    {
        return new PasswordResetRequestActionServiceResult(
            StatusCodes.Status400BadRequest,
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = $"This password reset request has already been {status}."
            });
    }

    private static void AddError(Dictionary<string, List<string>> errors, string key, string message)
    {
        if (!errors.TryGetValue(key, out var messages))
        {
            messages = [];
            errors[key] = messages;
        }

        messages.Add(message);
    }

    private static Dictionary<string, string[]> ToFinalDictionary(Dictionary<string, List<string>> errors)
    {
        return errors.ToDictionary(pair => pair.Key, pair => pair.Value.ToArray(), StringComparer.OrdinalIgnoreCase);
    }
}

public sealed record AuthServiceResult(int StatusCode, AuthResponse Response);
public sealed record AdminUserServiceResult(int StatusCode, AdminUserResponse Response);
public sealed record AdminUsersServiceResult(int StatusCode, AdminUsersResponse Response);
public sealed record PasswordResetRequestActionServiceResult(int StatusCode, PasswordResetRequestActionResponse Response);
public sealed record PasswordResetRequestsServiceResult(int StatusCode, PasswordResetRequestsResponse Response);
