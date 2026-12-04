using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using RootStock.Api.Database;
using RootStock.Api.Models;
using RootStock.Api.Security;
using RootStock.Api.Services;
using Microsoft.AspNetCore.StaticFiles;


var builder = WebApplication.CreateBuilder(args);
var frontendRoot = Path.GetFullPath(Path.Combine(builder.Environment.ContentRootPath, ".."));
var frontendAssetsRoot = Path.Combine(frontendRoot, "assets");
var contentTypeProvider = new FileExtensionContentTypeProvider();
contentTypeProvider.Mappings[".ttf"] = "font/ttf";

builder.Services.AddCors(options =>
{
    options.AddPolicy("RootStockFrontend", policy =>
    {
        policy
            // Allow the frontend to run from local dev servers without hard-coding a port.
            .SetIsOriginAllowed(origin =>
            {
                if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri))
                {
                    return false;
                }

                return uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
                    || uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase);
            })
            .AllowCredentials()
            .AllowAnyHeader()
            .AllowAnyMethod();
    });
});

builder.Services
    .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "RootStock.Auth";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Lax;
        options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
        options.LoginPath = "/index.html";
        options.AccessDeniedPath = "/profile.html";
    });

builder.Services.AddAuthorization();
builder.Services.AddSingleton<MySqlConnectionFactory>();
builder.Services.AddSingleton<PasswordHasher>();
builder.Services.AddScoped<AuthService>();
builder.Services.AddScoped<ProfileService>();

var app = builder.Build();

app.UseCors("RootStockFrontend");
app.UseAuthentication();
app.UseAuthorization();

using (var scope = app.Services.CreateScope())
{
    var connectionFactory = scope.ServiceProvider.GetRequiredService<MySqlConnectionFactory>();
    // Keep startup resilient by creating the schema before any request handlers run.
    await connectionFactory.EnsureDatabaseAsync();
}

var publicFrontendFiles = new[]
{
    "register.html",
    "forgot-password.html",
    "styles.css",
    "auth.js",
    "customers.js",
    "inventory.js",
    "orders.js",
    "reports.js",
    "logo.png"
};

app.MapGet("/", (HttpContext httpContext) => ServeHomePage(httpContext));
app.MapGet("/index.html", (HttpContext httpContext) => ServeHomePage(httpContext));
app.MapGet("/profile.html", (HttpContext httpContext) => ServeProtectedFrontendFile(httpContext, "profile.html"));
app.MapGet("/users.html", (HttpContext httpContext) => ServeProtectedFrontendFile(httpContext, "users.html", requiresAdmin: true));
app.MapGet("/inventory.html", (HttpContext httpContext) => ServeProtectedFrontendFile(httpContext, "inventory.html"));
app.MapGet("/customers.html", (HttpContext httpContext) => ServeProtectedFrontendFile(httpContext, "customers.html"));
app.MapGet("/orders.html", (HttpContext httpContext) => ServeProtectedFrontendFile(httpContext, "orders.html"));
app.MapGet("/reports.html", (HttpContext httpContext) => ServeProtectedFrontendFile(httpContext, "reports.html"));

foreach (var frontendFile in publicFrontendFiles)
{
    // These files stay public so the browser can load shared assets before auth checks happen.
    app.MapGet($"/{frontendFile}", () => ServeFrontendFile(frontendFile));
}

app.MapGet("/assets/{**assetPath}", (string assetPath) => ServeAssetFile(assetPath));

app.MapGet("/api/health", () => Results.Ok(new { success = true, message = "RootStock API is running." }));

app.MapPost("/api/auth/register", async (RegisterRequest request, AuthService authService, CancellationToken cancellationToken) =>
{
    var result = await authService.RegisterAsync(request, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
});

app.MapPost("/api/auth/password-reset-requests", async (PasswordResetRequestCreateRequest request, AuthService authService, CancellationToken cancellationToken) =>
{
    var result = await authService.CreatePasswordResetRequestAsync(request, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
});

app.MapPost("/api/admin/users", async (AdminCreateUserRequest request, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "Only admins can create users."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    var result = await authService.CreateUserAsync(request, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapGet("/api/admin/users", async (AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new AdminUsersResponse
            {
                Success = false,
                Message = "Only admins can view users."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    var result = await authService.GetUsersAsync(cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPut("/api/admin/users/{userId:int}/status", async (int userId, AdminUpdateUserStatusRequest request, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "Only admins can update user status."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    if (!TryGetAuthenticatedUserId(httpContext.User, out var actingUserId))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "You must be signed in to update user status."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await authService.UpdateUserStatusAsync(userId, actingUserId, request, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPut("/api/admin/users/{userId:int}", async (int userId, AdminUpdateUserRequest request, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "Only admins can update users."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    if (!TryGetAuthenticatedUserId(httpContext.User, out var actingUserId))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "You must be signed in to update users."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await authService.UpdateUserAsync(userId, actingUserId, request, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapDelete("/api/admin/users/{userId:int}", async (int userId, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "Only admins can delete users."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    if (!TryGetAuthenticatedUserId(httpContext.User, out var actingUserId))
    {
        return Results.Json(
            new AdminUserResponse
            {
                Success = false,
                Message = "You must be signed in to delete users."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await authService.DeleteUserAsync(userId, actingUserId, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapGet("/api/admin/password-reset-requests", async (AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new PasswordResetRequestsResponse
            {
                Success = false,
                Message = "Only admins can view password reset notifications."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    var result = await authService.GetPasswordResetRequestsAsync(cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPost("/api/admin/password-reset-requests/{requestId:int}/approve", async (int requestId, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = "Only admins can approve password reset notifications."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    if (!TryGetAuthenticatedUserId(httpContext.User, out var actingUserId))
    {
        return Results.Json(
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = "You must be signed in to approve password reset notifications."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await authService.ApprovePasswordResetRequestAsync(requestId, actingUserId, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPost("/api/admin/password-reset-requests/{requestId:int}/deny", async (int requestId, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true || !httpContext.User.IsInRole("admin"))
    {
        return Results.Json(
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = "Only admins can deny password reset notifications."
            },
            statusCode: StatusCodes.Status403Forbidden);
    }

    if (!TryGetAuthenticatedUserId(httpContext.User, out var actingUserId))
    {
        return Results.Json(
            new PasswordResetRequestActionResponse
            {
                Success = false,
                Message = "You must be signed in to deny password reset notifications."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await authService.DenyPasswordResetRequestAsync(requestId, actingUserId, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPost("/api/auth/login", async (LoginRequest request, AuthService authService, HttpContext httpContext, CancellationToken cancellationToken) =>
{
    var result = await authService.LoginAsync(request, cancellationToken);

    if (result.Response.Success && result.Response.Data is { } user)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.UserId.ToString()),
            new(ClaimTypes.Name, user.Username),
            new(ClaimTypes.Email, user.Email),
            new(ClaimTypes.Role, user.Role)
        };

        var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
        var principal = new ClaimsPrincipal(identity);

        await httpContext.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            principal,
            new AuthenticationProperties
            {
                AllowRefresh = true,
                IsPersistent = false,
                ExpiresUtc = DateTimeOffset.UtcNow.AddHours(8)
            });
    }

    return Results.Json(result.Response, statusCode: result.StatusCode);
});

app.MapPost("/api/auth/logout", async (HttpContext httpContext) =>
{
    await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.Ok(new { success = true, message = "Logged out successfully." });
});

app.MapGet("/api/profile/me", async (HttpContext httpContext, ProfileService profileService, CancellationToken cancellationToken) =>
{
    if (!TryGetAuthenticatedUserId(httpContext.User, out var userId))
    {
        return Results.Json(
            new ProfileResponse
            {
                Success = false,
                Message = "You must be signed in to view this profile."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await profileService.GetProfileAsync(userId, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPut("/api/profile/me", async (UpdateProfileRequest request, HttpContext httpContext, ProfileService profileService, CancellationToken cancellationToken) =>
{
    if (!TryGetAuthenticatedUserId(httpContext.User, out var userId))
    {
        return Results.Json(
            new ProfileResponse
            {
                Success = false,
                Message = "You must be signed in to update this profile."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await profileService.UpdateProfileAsync(userId, request, cancellationToken);
    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapPost("/api/profile/me/deactivate", async (HttpContext httpContext, ProfileService profileService, CancellationToken cancellationToken) =>
{
    if (!TryGetAuthenticatedUserId(httpContext.User, out var userId))
    {
        return Results.Json(
            new ProfileResponse
            {
                Success = false,
                Message = "You must be signed in to deactivate this profile."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await profileService.DeactivateProfileAsync(userId, cancellationToken);

    if (result.StatusCode == StatusCodes.Status200OK)
    {
        await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    }

    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapDelete("/api/profile/me", async (HttpContext httpContext, ProfileService profileService, CancellationToken cancellationToken) =>
{
    if (!TryGetAuthenticatedUserId(httpContext.User, out var userId))
    {
        return Results.Json(
            new ProfileResponse
            {
                Success = false,
                Message = "You must be signed in to delete this profile."
            },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var result = await profileService.DeleteProfileAsync(userId, cancellationToken);

    if (result.StatusCode == StatusCodes.Status200OK)
    {
        await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    }

    return Results.Json(result.Response, statusCode: result.StatusCode);
}).RequireAuthorization();

app.MapGet("/api/customers", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new CustomerListResponse { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        var customers = new List<CustomerItemDto>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `customer_ID`, `customer_Fname`, `customer_Lname`, `customer_contactNo`, `customer_address`
            FROM `CUSTOMER`
            ORDER BY `customer_created_at` DESC, `customer_ID` DESC;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            var firstName = reader.IsDBNull(1) ? string.Empty : reader.GetString(1).Trim();
            var lastName = reader.IsDBNull(2) ? string.Empty : reader.GetString(2).Trim();

            customers.Add(new CustomerItemDto
            {
                CustomerId = reader.GetInt32(0),
                FirstName = firstName,
                LastName = lastName,
                FullName = CombineCustomerName(firstName, lastName),
                ContactNumber = reader.IsDBNull(3) ? string.Empty : reader.GetString(3).Trim(),
                Address = reader.IsDBNull(4) ? string.Empty : reader.GetString(4).Trim()
            });
        }

        return Results.Json(
            new CustomerListResponse
            {
                Success = true,
                Message = "Customers loaded successfully.",
                Data = customers
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new CustomerListResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPost("/api/customers", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CreateCustomerRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "You must be signed in to add customers." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var firstName = request?.FirstName?.Trim() ?? string.Empty;
    var lastName = request?.LastName?.Trim() ?? string.Empty;
    var contactNumber = request?.ContactNumber?.Trim() ?? string.Empty;
    var address = request?.Address?.Trim() ?? string.Empty;

    if (firstName.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "First name is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (lastName.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Last name is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (firstName.Length > 45 || lastName.Length > 45)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Customer names must be 45 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (contactNumber.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Contact number is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (contactNumber.Length > 30)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Contact number must be 30 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (address.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Customer address is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (address.Length > 160)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Customer address must be 160 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var normFullName = NormalizeCustomerFullName(firstName, lastName);
        if (!string.IsNullOrEmpty(normFullName))
        {
            await using (var duplicateCheck = connection.CreateCommand())
            {
                duplicateCheck.CommandText = "SELECT `customer_Fname`, `customer_Lname` FROM `CUSTOMER`;";
                bool duplicateExists = false;
                await using var reader = await duplicateCheck.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    var existingFirst = reader.IsDBNull(0) ? string.Empty : reader.GetString(0);
                    var existingLast = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
                    if (NormalizeCustomerFullName(existingFirst, existingLast) == normFullName)
                    {
                        duplicateExists = true;
                        break;
                    }
                }

                if (duplicateExists)
                {
                    return Results.Json(
                        new CustomerItemResponse { Success = false, Message = "That customer already exists." },
                        statusCode: StatusCodes.Status409Conflict);
                }
            }
        }

        await using var insertCustomer = connection.CreateCommand();
        insertCustomer.CommandText = """
            INSERT INTO `CUSTOMER`
              (`customer_Fname`, `customer_Lname`, `customer_contactNo`, `customer_address`)
            VALUES
              (@firstName, @lastName, @contactNumber, @address);
            """;
        insertCustomer.Parameters.AddWithValue("@firstName", firstName);
        insertCustomer.Parameters.AddWithValue("@lastName", lastName);
        insertCustomer.Parameters.AddWithValue("@contactNumber", contactNumber);
        insertCustomer.Parameters.AddWithValue("@address", address);
        await insertCustomer.ExecuteNonQueryAsync(cancellationToken);

        return Results.Json(
            new CustomerItemResponse
            {
                Success = true,
                Message = "Customer added successfully.",
                Data = new CustomerItemDto
                {
                    CustomerId = Convert.ToInt32(insertCustomer.LastInsertedId),
                    FirstName = firstName,
                    LastName = lastName,
                    FullName = CombineCustomerName(firstName, lastName),
                    ContactNumber = contactNumber,
                    Address = address
                }
            },
            statusCode: StatusCodes.Status201Created);
    }
    catch (Exception ex)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPost("/api/customers/batch", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, BatchCreateCustomerRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new BatchCustomerResponse { Success = false, Message = "You must be signed in to add customers." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var customers = request?.Customers;
    if (customers is null || customers.Count == 0)
    {
        return Results.Json(
            new BatchCustomerResponse { Success = false, Message = "Please provide at least one customer to add." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        var createdList = new List<CustomerItemDto>();
        var skipped = new List<string>();
        var seenBatchNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var c in customers)
        {
            var firstName = c?.FirstName?.Trim() ?? string.Empty;
            var lastName = c?.LastName?.Trim() ?? string.Empty;
            var contactNumber = c?.ContactNumber?.Trim() ?? string.Empty;
            var address = c?.Address?.Trim() ?? string.Empty;

            if (firstName.Length == 0 && lastName.Length == 0 && contactNumber.Length == 0 && address.Length == 0)
            {
                continue;
            }

            if (firstName.Length == 0 && lastName.Length == 0)
            {
                skipped.Add("Row skipped: customer name is required.");
                continue;
            }

            if (firstName.Length == 0) firstName = "N/A";
            if (lastName.Length == 0) lastName = "N/A";
            if (contactNumber.Length == 0) contactNumber = "N/A";
            if (address.Length == 0) address = "N/A";

            if (firstName.Length > 45 || lastName.Length > 45)
            {
                skipped.Add($"Customer '{firstName} {lastName}': name exceeds 45 characters.");
                continue;
            }
            if (contactNumber.Length > 30)
            {
                skipped.Add($"Customer '{firstName} {lastName}': contact number exceeds 30 characters.");
                continue;
            }
            if (address.Length > 160)
            {
                skipped.Add($"Customer '{firstName} {lastName}': address exceeds 160 characters.");
                continue;
            }

            var normFullName = NormalizeCustomerFullName(firstName, lastName);
            if (!string.IsNullOrEmpty(normFullName) && !seenBatchNames.Add(normFullName))
            {
                skipped.Add($"Customer '{firstName} {lastName}' appears multiple times in batch.");
                continue;
            }

            await using (var duplicateCheck = connection.CreateCommand())
            {
                duplicateCheck.CommandText = "SELECT `customer_Fname`, `customer_Lname` FROM `CUSTOMER`;";
                bool duplicateExists = false;
                await using var reader = await duplicateCheck.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    var existingFirst = reader.IsDBNull(0) ? string.Empty : reader.GetString(0);
                    var existingLast = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
                    if (NormalizeCustomerFullName(existingFirst, existingLast) == normFullName)
                    {
                        duplicateExists = true;
                        break;
                    }
                }

                if (duplicateExists)
                {
                    skipped.Add($"Customer '{firstName} {lastName}' already exists in database.");
                    continue;
                }
            }

            await using var insertCustomer = connection.CreateCommand();
            insertCustomer.CommandText = """
                INSERT INTO `CUSTOMER`
                  (`customer_Fname`, `customer_Lname`, `customer_contactNo`, `customer_address`)
                VALUES
                  (@firstName, @lastName, @contactNumber, @address);
                """;
            insertCustomer.Parameters.AddWithValue("@firstName", firstName);
            insertCustomer.Parameters.AddWithValue("@lastName", lastName);
            insertCustomer.Parameters.AddWithValue("@contactNumber", contactNumber);
            insertCustomer.Parameters.AddWithValue("@address", address);
            await insertCustomer.ExecuteNonQueryAsync(cancellationToken);

            createdList.Add(new CustomerItemDto
            {
                CustomerId = Convert.ToInt32(insertCustomer.LastInsertedId),
                FirstName = firstName,
                LastName = lastName,
                FullName = CombineCustomerName(firstName, lastName),
                ContactNumber = contactNumber,
                Address = address
            });
        }

        if (createdList.Count == 0)
        {
            return Results.Json(
                new BatchCustomerResponse
                {
                    Success = false,
                    Message = skipped.Count > 0 ? string.Join(" ", skipped) : "No valid customers to add.",
                    Errors = skipped
                },
                statusCode: StatusCodes.Status400BadRequest);
        }

        return Results.Json(
            new BatchCustomerResponse
            {
                Success = true,
                Message = $"Successfully added {createdList.Count} customer(s).{(skipped.Count > 0 ? $" ({skipped.Count} skipped)" : "")}",
                AddedCount = createdList.Count,
                SkippedCount = skipped.Count,
                Data = createdList,
                Errors = skipped
            },
            statusCode: StatusCodes.Status201Created);
    }
    catch (Exception ex)
    {
        return Results.Json(
            new BatchCustomerResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPut("/api/customers/{customerId:int}", async (int customerId, HttpContext httpContext, MySqlConnectionFactory connectionFactory, UpdateCustomerRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "You must be signed in to edit customers." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var firstName = request?.FirstName?.Trim() ?? string.Empty;
    var lastName = request?.LastName?.Trim() ?? string.Empty;
    var contactNumber = request?.ContactNumber?.Trim() ?? string.Empty;
    var address = request?.Address?.Trim() ?? string.Empty;

    if (firstName.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "First name is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (lastName.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Last name is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (firstName.Length > 45 || lastName.Length > 45)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Customer names must be 45 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (contactNumber.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Contact number is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (contactNumber.Length > 30)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Contact number must be 30 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (address.Length == 0)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Customer address is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (address.Length > 160)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = "Customer address must be 160 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using (var existingCustomerCommand = connection.CreateCommand())
        {
            existingCustomerCommand.CommandText = """
                SELECT 1
                FROM `CUSTOMER`
                WHERE `customer_ID` = @customerId
                LIMIT 1;
                """;
            existingCustomerCommand.Parameters.AddWithValue("@customerId", customerId);

            var existingCustomer = await existingCustomerCommand.ExecuteScalarAsync(cancellationToken);

            if (existingCustomer is null)
            {
                return Results.Json(
                    new CustomerItemResponse { Success = false, Message = "The requested customer could not be found." },
                    statusCode: StatusCodes.Status404NotFound);
            }
        }

        var normFullName = NormalizeCustomerFullName(firstName, lastName);
        if (!string.IsNullOrEmpty(normFullName))
        {
            await using (var duplicateCheck = connection.CreateCommand())
            {
                duplicateCheck.CommandText = "SELECT `customer_ID`, `customer_Fname`, `customer_Lname` FROM `CUSTOMER` WHERE `customer_ID` <> @customerId;";
                duplicateCheck.Parameters.AddWithValue("@customerId", customerId);
                bool duplicateExists = false;
                await using var reader = await duplicateCheck.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    var existingFirst = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
                    var existingLast = reader.IsDBNull(2) ? string.Empty : reader.GetString(2);
                    if (NormalizeCustomerFullName(existingFirst, existingLast) == normFullName)
                    {
                        duplicateExists = true;
                        break;
                    }
                }

                if (duplicateExists)
                {
                    return Results.Json(
                        new CustomerItemResponse { Success = false, Message = "That customer already exists." },
                        statusCode: StatusCodes.Status409Conflict);
                }
            }
        }

        await using var updateCustomer = connection.CreateCommand();
        updateCustomer.CommandText = """
            UPDATE `CUSTOMER`
            SET `customer_Fname` = @firstName,
                `customer_Lname` = @lastName,
                `customer_contactNo` = @contactNumber,
                `customer_address` = @address
            WHERE `customer_ID` = @customerId;
            """;
        updateCustomer.Parameters.AddWithValue("@firstName", firstName);
        updateCustomer.Parameters.AddWithValue("@lastName", lastName);
        updateCustomer.Parameters.AddWithValue("@contactNumber", contactNumber);
        updateCustomer.Parameters.AddWithValue("@address", address);
        updateCustomer.Parameters.AddWithValue("@customerId", customerId);
        await updateCustomer.ExecuteNonQueryAsync(cancellationToken);

        return Results.Json(
            new CustomerItemResponse
            {
                Success = true,
                Message = "Customer updated successfully.",
                Data = new CustomerItemDto
                {
                    CustomerId = customerId,
                    FirstName = firstName,
                    LastName = lastName,
                    FullName = CombineCustomerName(firstName, lastName),
                    ContactNumber = contactNumber,
                    Address = address
                }
            },
            statusCode: StatusCodes.Status200OK);
    }
    catch (Exception ex)
    {
        return Results.Json(
            new CustomerItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/orders", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new OrderListResponse { Success = false, Message = "You must be signed in to view orders." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        var orders = new List<OrderListItemDto>();

        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT
                o.`order_ID`,
                o.`customer_ID`,
                o.`date_Ordered`,
                o.`order_status`,
                c.`customer_Fname`,
                c.`customer_Lname`,
                c.`customer_contactNo`,
                c.`customer_address`,
                COALESCE(SUM(oi.`quantity` * p.`plant_Price`), 0.00) AS `amount`
            FROM `PLANT_ORDER` o
            JOIN `CUSTOMER` c ON c.`customer_ID` = o.`customer_ID`
            LEFT JOIN `ORDER_INCLUSION` oi ON oi.`order_ID` = o.`order_ID`
            LEFT JOIN `PLANT` p ON p.`plant_ID` = oi.`plant_ID`
            GROUP BY
                o.`order_ID`,
                o.`customer_ID`,
                o.`date_Ordered`,
                o.`order_status`,
                c.`customer_Fname`,
                c.`customer_Lname`,
                c.`customer_contactNo`,
                c.`customer_address`
            ORDER BY o.`date_Ordered` DESC, o.`order_ID` DESC;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            var firstNameOrdinal = reader.GetOrdinal("customer_Fname");
            var lastNameOrdinal = reader.GetOrdinal("customer_Lname");
            var contactOrdinal = reader.GetOrdinal("customer_contactNo");
            var addressOrdinal = reader.GetOrdinal("customer_address");
            var dateOrderedOrdinal = reader.GetOrdinal("date_Ordered");
            var statusOrdinal = reader.GetOrdinal("order_status");
            var amountOrdinal = reader.GetOrdinal("amount");

            var firstName = reader.IsDBNull(firstNameOrdinal) ? string.Empty : reader.GetString("customer_Fname");
            var lastName = reader.IsDBNull(lastNameOrdinal) ? string.Empty : reader.GetString("customer_Lname");
            var dateOrdered = reader.IsDBNull(dateOrderedOrdinal) ? DateTime.Today : reader.GetDateTime("date_Ordered");

            orders.Add(new OrderListItemDto
            {
                OrderId = reader.GetInt32("order_ID"),
                CustomerId = reader.GetInt32("customer_ID"),
                CustomerName = CombineCustomerName(firstName, lastName),
                Address = reader.IsDBNull(addressOrdinal) ? string.Empty : reader.GetString("customer_address"),
                ContactNumber = reader.IsDBNull(contactOrdinal) ? string.Empty : reader.GetString("customer_contactNo"),
                DateOrdered = dateOrdered,
                Status = NormalizeOrderStatus(reader.IsDBNull(statusOrdinal) ? null : reader.GetString("order_status")),
                Amount = reader.IsDBNull(amountOrdinal) ? 0m : reader.GetDecimal("amount")
            });
        }

        return Results.Json(
            new OrderListResponse
            {
                Success = true,
                Message = "Orders loaded successfully.",
                Data = orders
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new OrderListResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/orders/{orderId:int}", async (int orderId, HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "You must be signed in to view orders." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        string customerName;
        string contactNumber;
        int customerId;
        DateTime dateOrdered;
        string status;

        await using (var orderCommand = connection.CreateCommand())
        {
            orderCommand.CommandText = """
                SELECT
                    o.`order_ID`,
                    o.`customer_ID`,
                    o.`date_Ordered`,
                    o.`order_status`,
                    c.`customer_Fname`,
                    c.`customer_Lname`,
                    c.`customer_contactNo`,
                    c.`customer_address`
                FROM `PLANT_ORDER` o
                JOIN `CUSTOMER` c ON c.`customer_ID` = o.`customer_ID`
                WHERE o.`order_ID` = @orderId
                LIMIT 1;
                """;
            orderCommand.Parameters.AddWithValue("@orderId", orderId);

            await using var orderReader = await orderCommand.ExecuteReaderAsync(cancellationToken);

            if (!await orderReader.ReadAsync(cancellationToken))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "The requested order could not be found." },
                    statusCode: StatusCodes.Status404NotFound);
            }

            var firstNameOrdinal = orderReader.GetOrdinal("customer_Fname");
            var lastNameOrdinal = orderReader.GetOrdinal("customer_Lname");
            var contactOrdinal = orderReader.GetOrdinal("customer_contactNo");
            var addressOrdinal = orderReader.GetOrdinal("customer_address");
            var dateOrderedOrdinal = orderReader.GetOrdinal("date_Ordered");
            var statusOrdinal = orderReader.GetOrdinal("order_status");

            customerId = orderReader.GetInt32("customer_ID");
            customerName = CombineCustomerName(
                orderReader.IsDBNull(firstNameOrdinal) ? string.Empty : orderReader.GetString("customer_Fname"),
                orderReader.IsDBNull(lastNameOrdinal) ? string.Empty : orderReader.GetString("customer_Lname"));
            contactNumber = orderReader.IsDBNull(contactOrdinal) ? string.Empty : orderReader.GetString("customer_contactNo");
            var customerAddress = orderReader.IsDBNull(addressOrdinal) ? string.Empty : orderReader.GetString("customer_address");
            dateOrdered = orderReader.IsDBNull(dateOrderedOrdinal) ? DateTime.Today : orderReader.GetDateTime("date_Ordered");
            status = NormalizeOrderStatus(orderReader.IsDBNull(statusOrdinal) ? null : orderReader.GetString("order_status"));
        }

        var items = new List<OrderLineItemDto>();

        await using (var itemsCommand = connection.CreateCommand())
        {
            itemsCommand.CommandText = """
                SELECT
                    oi.`plant_ID`,
                    oi.`quantity`,
                    p.`plant_Name`,
                    p.`plant_Price`
                FROM `ORDER_INCLUSION` oi
                JOIN `PLANT` p ON p.`plant_ID` = oi.`plant_ID`
                WHERE oi.`order_ID` = @orderId
                ORDER BY oi.`inclusion_ID`;
                """;
            itemsCommand.Parameters.AddWithValue("@orderId", orderId);

            await using var itemsReader = await itemsCommand.ExecuteReaderAsync(cancellationToken);

            while (await itemsReader.ReadAsync(cancellationToken))
            {
                var priceOrdinal = itemsReader.GetOrdinal("plant_Price");
                var quantityOrdinal = itemsReader.GetOrdinal("quantity");
                var nameOrdinal = itemsReader.GetOrdinal("plant_Name");
                var unitPrice = itemsReader.IsDBNull(priceOrdinal) ? 0m : itemsReader.GetDecimal("plant_Price");
                var quantity = itemsReader.IsDBNull(quantityOrdinal) ? 0 : itemsReader.GetInt32("quantity");

                items.Add(new OrderLineItemDto
                {
                    PlantId = itemsReader.GetInt32("plant_ID"),
                    PlantName = itemsReader.IsDBNull(nameOrdinal) ? string.Empty : itemsReader.GetString("plant_Name"),
                    UnitPrice = unitPrice,
                    Quantity = quantity,
                    LineTotal = unitPrice * quantity
                });
            }
        }

        return Results.Json(
            new OrderItemResponse
            {
                Success = true,
                Message = "Order loaded successfully.",
                Data = new OrderDetailDto
                {
                    OrderId = orderId,
                    CustomerId = customerId,
                    CustomerName = customerName,
                    Address = customerAddress,
                    ContactNumber = contactNumber,
                    DateOrdered = dateOrdered,
                    Status = status,
                    Amount = items.Sum(static item => item.LineTotal),
                    Items = items
                }
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPut("/api/orders/{orderId:int}/status", async (int orderId, HttpContext httpContext, MySqlConnectionFactory connectionFactory, UpdateOrderStatusRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "You must be signed in to edit orders." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var normalizedStatus = NormalizeOrderStatus(request?.Status);

    if (normalizedStatus.Length == 0)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Select a valid order status." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var checkCommand = connection.CreateCommand();
        checkCommand.CommandText = "SELECT `order_status` FROM `PLANT_ORDER` WHERE `order_ID` = @orderId LIMIT 1;";
        checkCommand.Parameters.AddWithValue("@orderId", orderId);
        var currentStatusObj = await checkCommand.ExecuteScalarAsync(cancellationToken);
        if (currentStatusObj is null)
        {
            return Results.Json(
                new OrderItemResponse { Success = false, Message = "The requested order could not be found." },
                statusCode: StatusCodes.Status404NotFound);
        }
        if (string.Equals(currentStatusObj.ToString()?.Trim(), "delivered", StringComparison.OrdinalIgnoreCase))
        {
            return Results.Json(
                new OrderItemResponse { Success = false, Message = "Delivered orders cannot have their status changed." },
                statusCode: StatusCodes.Status400BadRequest);
        }

        await using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE `PLANT_ORDER`
            SET `order_status` = @orderStatus
            WHERE `order_ID` = @orderId;
            """;
        command.Parameters.AddWithValue("@orderStatus", normalizedStatus);
        command.Parameters.AddWithValue("@orderId", orderId);

        var affectedRows = await command.ExecuteNonQueryAsync(cancellationToken);

        if (affectedRows == 0)
        {
            return Results.Json(
                new OrderItemResponse { Success = false, Message = "The requested order could not be found." },
                statusCode: StatusCodes.Status404NotFound);
        }

        return Results.Json(
            new OrderItemResponse
            {
                Success = true,
                Message = "Order status updated successfully."
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPost("/api/orders", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, SaveOrderRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "You must be signed in to create orders." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var customerId = request?.CustomerId ?? 0;
    var normalizedStatus = NormalizeOrderStatus(request?.Status);
    var orderDate = request?.DateOrdered?.Date ?? DateTime.MinValue;
    var requestItems = request?.Items ?? new List<SaveOrderLineItemRequest>();

    if (customerId <= 0)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Select a customer for this order." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (string.IsNullOrWhiteSpace(normalizedStatus))
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Select a valid order status." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (orderDate == DateTime.MinValue)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Choose a valid order date." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (requestItems.Count == 0)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Add at least one product to the order." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        string customerName;
        string contactNumber;

        await using (var customerLookup = connection.CreateCommand())
        {
            customerLookup.Transaction = transaction;
            customerLookup.CommandText = """
                SELECT `customer_Fname`, `customer_Lname`, `customer_contactNo`
                FROM `CUSTOMER`
                WHERE `customer_ID` = @customerId
                LIMIT 1;
                """;
            customerLookup.Parameters.AddWithValue("@customerId", customerId);

            await using var customerReader = await customerLookup.ExecuteReaderAsync(cancellationToken);

            if (!await customerReader.ReadAsync(cancellationToken))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "The selected customer could not be found." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var firstNameOrdinal = customerReader.GetOrdinal("customer_Fname");
            var lastNameOrdinal = customerReader.GetOrdinal("customer_Lname");
            var contactOrdinal = customerReader.GetOrdinal("customer_contactNo");

            customerName = CombineCustomerName(
                customerReader.IsDBNull(firstNameOrdinal) ? string.Empty : customerReader.GetString("customer_Fname"),
                customerReader.IsDBNull(lastNameOrdinal) ? string.Empty : customerReader.GetString("customer_Lname"));
            contactNumber = customerReader.IsDBNull(contactOrdinal) ? string.Empty : customerReader.GetString("customer_contactNo");
        }

        var lineItems = new List<OrderLineItemDto>();
        var plantIds = new HashSet<int>();

        foreach (var requestItem in requestItems)
        {
            var plantId = requestItem?.PlantId ?? 0;
            var quantity = requestItem?.Quantity ?? 0;

            if (plantId <= 0)
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "Each order line needs a selected product." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            if (!plantIds.Add(plantId))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "Each product can only appear once per order." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            if (quantity <= 0)
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "Each order line needs a quantity greater than zero." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            await using var plantLookup = connection.CreateCommand();
            plantLookup.Transaction = transaction;
            plantLookup.CommandText = """
                SELECT `plant_Name`, `plant_Price`, `plant_StockQuantity`
                FROM `PLANT`
                WHERE `plant_ID` = @plantId
                LIMIT 1;
                """;
            plantLookup.Parameters.AddWithValue("@plantId", plantId);

            await using var plantReader = await plantLookup.ExecuteReaderAsync(cancellationToken);

            if (!await plantReader.ReadAsync(cancellationToken))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "One of the selected products could not be found." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var nameOrdinal = plantReader.GetOrdinal("plant_Name");
            var priceOrdinal = plantReader.GetOrdinal("plant_Price");
            var stockOrdinal = plantReader.GetOrdinal("plant_StockQuantity");
            var stockQuantity = plantReader.IsDBNull(stockOrdinal) ? 0 : plantReader.GetInt32("plant_StockQuantity");

            if (quantity > stockQuantity)
            {
                return Results.Json(
                    new OrderItemResponse
                    {
                        Success = false,
                        Message = $"The quantity for {plantReader.GetString("plant_Name")} exceeds the available stock."
                    },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var unitPrice = plantReader.IsDBNull(priceOrdinal) ? 0m : plantReader.GetDecimal("plant_Price");

            lineItems.Add(new OrderLineItemDto
            {
                PlantId = plantId,
                PlantName = plantReader.IsDBNull(nameOrdinal) ? string.Empty : plantReader.GetString("plant_Name"),
                UnitPrice = unitPrice,
                Quantity = quantity,
                LineTotal = unitPrice * quantity
            });
        }

        await using var insertOrder = connection.CreateCommand();
        insertOrder.Transaction = transaction;
        insertOrder.CommandText = """
            INSERT INTO `PLANT_ORDER` (`customer_ID`, `date_Ordered`, `order_status`)
            VALUES (@customerId, @dateOrdered, @orderStatus);
            """;
        insertOrder.Parameters.AddWithValue("@customerId", customerId);
        insertOrder.Parameters.AddWithValue("@dateOrdered", orderDate);
        insertOrder.Parameters.AddWithValue("@orderStatus", normalizedStatus);
        await insertOrder.ExecuteNonQueryAsync(cancellationToken);

        var orderId = Convert.ToInt32(insertOrder.LastInsertedId);

        foreach (var lineItem in lineItems)
        {
            await using var insertInclusion = connection.CreateCommand();
            insertInclusion.Transaction = transaction;
            insertInclusion.CommandText = """
                INSERT INTO `ORDER_INCLUSION` (`order_ID`, `plant_ID`, `quantity`)
                VALUES (@orderId, @plantId, @quantity);
                """;
            insertInclusion.Parameters.AddWithValue("@orderId", orderId);
            insertInclusion.Parameters.AddWithValue("@plantId", lineItem.PlantId);
            insertInclusion.Parameters.AddWithValue("@quantity", lineItem.Quantity);
            await insertInclusion.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);

        return Results.Json(
            new OrderItemResponse
            {
                Success = true,
                Message = "Order created successfully.",
                Data = new OrderDetailDto
                {
                    OrderId = orderId,
                    CustomerId = customerId,
                    CustomerName = customerName,
                    ContactNumber = contactNumber,
                    DateOrdered = orderDate,
                    Status = normalizedStatus,
                    Amount = lineItems.Sum(static item => item.LineTotal),
                    Items = lineItems
                }
            },
            statusCode: StatusCodes.Status201Created);
    }
    catch (Exception ex)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPut("/api/orders/{orderId:int}", async (int orderId, HttpContext httpContext, MySqlConnectionFactory connectionFactory, SaveOrderRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "You must be signed in to edit orders." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var customerId = request?.CustomerId ?? 0;
    var normalizedStatus = NormalizeOrderStatus(request?.Status);
    var orderDate = request?.DateOrdered?.Date ?? DateTime.MinValue;
    var requestItems = request?.Items ?? new List<SaveOrderLineItemRequest>();

    if (customerId <= 0)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Select a customer for this order." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (string.IsNullOrWhiteSpace(normalizedStatus))
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Select a valid order status." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (orderDate == DateTime.MinValue)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Choose a valid order date." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (requestItems.Count == 0)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = "Add at least one product to the order." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        await using (var existingOrderLookup = connection.CreateCommand())
        {
            existingOrderLookup.Transaction = transaction;
            existingOrderLookup.CommandText = """
                SELECT `order_status`
                FROM `PLANT_ORDER`
                WHERE `order_ID` = @orderId
                LIMIT 1;
                """;
            existingOrderLookup.Parameters.AddWithValue("@orderId", orderId);

            var existingOrderStatusObj = await existingOrderLookup.ExecuteScalarAsync(cancellationToken);

            if (existingOrderStatusObj is null)
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "The requested order could not be found." },
                    statusCode: StatusCodes.Status404NotFound);
            }
            var isCurrentlyDelivered = string.Equals(existingOrderStatusObj.ToString()?.Trim(), "delivered", StringComparison.OrdinalIgnoreCase);
            if (isCurrentlyDelivered)
            {
                if (!string.IsNullOrEmpty(request.Status) && !string.Equals(NormalizeOrderStatus(request.Status), "delivered", StringComparison.OrdinalIgnoreCase))
                {
                    return Results.Json(
                        new OrderItemResponse { Success = false, Message = "Delivered orders cannot have their status changed." },
                        statusCode: StatusCodes.Status400BadRequest);
                }
            }
        }

        string customerName;
        string contactNumber;

        await using (var customerLookup = connection.CreateCommand())
        {
            customerLookup.Transaction = transaction;
            customerLookup.CommandText = """
                SELECT `customer_Fname`, `customer_Lname`, `customer_contactNo`
                FROM `CUSTOMER`
                WHERE `customer_ID` = @customerId
                LIMIT 1;
                """;
            customerLookup.Parameters.AddWithValue("@customerId", customerId);

            await using var customerReader = await customerLookup.ExecuteReaderAsync(cancellationToken);

            if (!await customerReader.ReadAsync(cancellationToken))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "The selected customer could not be found." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var firstNameOrdinal = customerReader.GetOrdinal("customer_Fname");
            var lastNameOrdinal = customerReader.GetOrdinal("customer_Lname");
            var contactOrdinal = customerReader.GetOrdinal("customer_contactNo");

            customerName = CombineCustomerName(
                customerReader.IsDBNull(firstNameOrdinal) ? string.Empty : customerReader.GetString("customer_Fname"),
                customerReader.IsDBNull(lastNameOrdinal) ? string.Empty : customerReader.GetString("customer_Lname"));
            contactNumber = customerReader.IsDBNull(contactOrdinal) ? string.Empty : customerReader.GetString("customer_contactNo");
        }

        var lineItems = new List<OrderLineItemDto>();
        var plantIds = new HashSet<int>();

        foreach (var requestItem in requestItems)
        {
            var plantId = requestItem?.PlantId ?? 0;
            var quantity = requestItem?.Quantity ?? 0;

            if (plantId <= 0)
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "Each order line needs a selected product." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            if (!plantIds.Add(plantId))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "Each product can only appear once per order." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            if (quantity <= 0)
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "Each order line needs a quantity greater than zero." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            await using var plantLookup = connection.CreateCommand();
            plantLookup.Transaction = transaction;
            plantLookup.CommandText = """
                SELECT `plant_Name`, `plant_Price`, `plant_StockQuantity`
                FROM `PLANT`
                WHERE `plant_ID` = @plantId
                LIMIT 1;
                """;
            plantLookup.Parameters.AddWithValue("@plantId", plantId);

            await using var plantReader = await plantLookup.ExecuteReaderAsync(cancellationToken);

            if (!await plantReader.ReadAsync(cancellationToken))
            {
                return Results.Json(
                    new OrderItemResponse { Success = false, Message = "One of the selected products could not be found." },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var nameOrdinal = plantReader.GetOrdinal("plant_Name");
            var priceOrdinal = plantReader.GetOrdinal("plant_Price");
            var stockOrdinal = plantReader.GetOrdinal("plant_StockQuantity");
            var stockQuantity = plantReader.IsDBNull(stockOrdinal) ? 0 : plantReader.GetInt32("plant_StockQuantity");

            if (quantity > stockQuantity)
            {
                return Results.Json(
                    new OrderItemResponse
                    {
                        Success = false,
                        Message = $"The quantity for {plantReader.GetString("plant_Name")} exceeds the available stock."
                    },
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var unitPrice = plantReader.IsDBNull(priceOrdinal) ? 0m : plantReader.GetDecimal("plant_Price");

            lineItems.Add(new OrderLineItemDto
            {
                PlantId = plantId,
                PlantName = plantReader.IsDBNull(nameOrdinal) ? string.Empty : plantReader.GetString("plant_Name"),
                UnitPrice = unitPrice,
                Quantity = quantity,
                LineTotal = unitPrice * quantity
            });
        }

        await using (var updateOrder = connection.CreateCommand())
        {
            updateOrder.Transaction = transaction;
            if (!isCurrentlyDelivered)
            {
                updateOrder.CommandText = """
                    UPDATE `PLANT_ORDER`
                    SET `customer_ID` = @customerId,
                        `date_Ordered` = @dateOrdered,
                        `order_status` = @orderStatus
                    WHERE `order_ID` = @orderId;
                    """;
                updateOrder.Parameters.AddWithValue("@orderStatus", normalizedStatus);
            }
            else
            {
                updateOrder.CommandText = """
                    UPDATE `PLANT_ORDER`
                    SET `customer_ID` = @customerId,
                        `date_Ordered` = @dateOrdered
                    WHERE `order_ID` = @orderId;
                    """;
            }
            updateOrder.Parameters.AddWithValue("@customerId", customerId);
            updateOrder.Parameters.AddWithValue("@dateOrdered", orderDate);
            updateOrder.Parameters.AddWithValue("@orderId", orderId);
            await updateOrder.ExecuteNonQueryAsync(cancellationToken);
        }

        await using (var deleteInclusions = connection.CreateCommand())
        {
            deleteInclusions.Transaction = transaction;
            deleteInclusions.CommandText = """
                DELETE FROM `ORDER_INCLUSION`
                WHERE `order_ID` = @orderId;
                """;
            deleteInclusions.Parameters.AddWithValue("@orderId", orderId);
            await deleteInclusions.ExecuteNonQueryAsync(cancellationToken);
        }

        foreach (var lineItem in lineItems)
        {
            await using var insertInclusion = connection.CreateCommand();
            insertInclusion.Transaction = transaction;
            insertInclusion.CommandText = """
                INSERT INTO `ORDER_INCLUSION` (`order_ID`, `plant_ID`, `quantity`)
                VALUES (@orderId, @plantId, @quantity);
                """;
            insertInclusion.Parameters.AddWithValue("@orderId", orderId);
            insertInclusion.Parameters.AddWithValue("@plantId", lineItem.PlantId);
            insertInclusion.Parameters.AddWithValue("@quantity", lineItem.Quantity);
            await insertInclusion.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);

        return Results.Json(
            new OrderItemResponse
            {
                Success = true,
                Message = "Order updated successfully.",
                Data = new OrderDetailDto
                {
                    OrderId = orderId,
                    CustomerId = customerId,
                    CustomerName = customerName,
                    ContactNumber = contactNumber,
                    DateOrdered = orderDate,
                    Status = normalizedStatus,
                    Amount = lineItems.Sum(static item => item.LineTotal),
                    Items = lineItems
                }
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new OrderItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/inventory", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(new PlantInventoryResponse { Success = false, Message = "Unauthorized" }, statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        var plants = new List<PlantItem>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);
        
        await using var command = connection.CreateCommand();
        command.CommandText = @"
            SELECT p.plant_ID, p.plant_Name, p.plant_Price, p.plant_StockQuantity, c.class_Name
            FROM PLANT p
            JOIN CLASSIFICATION c ON p.class_ID = c.class_ID
            ORDER BY COALESCE(p.plant_last_restocked_at, '1900-01-01') DESC, p.plant_ID DESC";
            
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            plants.Add(new PlantItem
            {
                PlantId = reader.GetInt32(0),
                PlantName = reader.IsDBNull(1) ? string.Empty : reader.GetString(1),
                Price = reader.IsDBNull(2) ? 0 : reader.GetDecimal(2),
                StockQuantity = reader.IsDBNull(3) ? 0 : reader.GetInt32(3),
                ClassificationName = reader.IsDBNull(4) ? string.Empty : reader.GetString(4)
            });
        }
        
        return Results.Json(new PlantInventoryResponse { Success = true, Data = plants });
    }
    catch (Exception ex)
    {
        return Results.Json(new PlantInventoryResponse { Success = false, Message = ex.Message }, statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPost("/api/inventory", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CreatePlantRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "You must be signed in to add products." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var plantName = request?.PlantName?.Trim() ?? string.Empty;
    var classificationName = request?.ClassificationName?.Trim() ?? string.Empty;

    if (plantName.Length == 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Product name is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (plantName.Length > 45)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Product name must be 45 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (classificationName.Length == 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Classification is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (classificationName.Length > 45)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Classification must be 45 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (request?.Price is null || request.Price < 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Price must be 0 or greater." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (request?.StockQuantity is null || request.StockQuantity < 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Available quantity must be 0 or greater." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        var classId = 0;

        await using (var classificationLookup = connection.CreateCommand())
        {
            classificationLookup.Transaction = transaction;
            classificationLookup.CommandText = """
                SELECT class_ID
                FROM CLASSIFICATION
                WHERE LOWER(TRIM(class_Name)) = LOWER(@classificationName)
                LIMIT 1;
                """;
            classificationLookup.Parameters.AddWithValue("@classificationName", classificationName);
            var existingClassId = await classificationLookup.ExecuteScalarAsync(cancellationToken);

            if (existingClassId is int intClassId)
            {
                classId = intClassId;
            }
            else if (existingClassId is long longClassId)
            {
                classId = Convert.ToInt32(longClassId);
            }
        }

        if (classId == 0)
        {
            await using var insertClassification = connection.CreateCommand();
            insertClassification.Transaction = transaction;
            insertClassification.CommandText = """
                INSERT INTO CLASSIFICATION (class_Name)
                VALUES (@classificationName);
                """;
            insertClassification.Parameters.AddWithValue("@classificationName", classificationName);
            await insertClassification.ExecuteNonQueryAsync(cancellationToken);
            classId = Convert.ToInt32(insertClassification.LastInsertedId);
        }

        await using (var duplicateCheck = connection.CreateCommand())
        {
            duplicateCheck.Transaction = transaction;
            duplicateCheck.CommandText = """
                SELECT 1
                FROM PLANT
                WHERE class_ID = @classId
                  AND LOWER(TRIM(plant_Name)) = LOWER(@plantName)
                LIMIT 1;
                """;
            duplicateCheck.Parameters.AddWithValue("@classId", classId);
            duplicateCheck.Parameters.AddWithValue("@plantName", plantName);

            var duplicateExists = await duplicateCheck.ExecuteScalarAsync(cancellationToken);

            if (duplicateExists is not null)
            {
                return Results.Json(
                    new PlantItemResponse { Success = false, Message = "That product already exists in this classification." },
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        await using var insertPlant = connection.CreateCommand();
        insertPlant.Transaction = transaction;
        var lastRestockedAt = request.StockQuantity.Value > 0
            ? DateTime.Now
            : (DateTime?)null;
        insertPlant.CommandText = """
            INSERT INTO PLANT (class_ID, plant_Name, plant_Price, plant_StockQuantity, plant_last_restocked_at)
            VALUES (@classId, @plantName, @price, @stockQuantity, @lastRestockedAt);
            """;
        insertPlant.Parameters.AddWithValue("@classId", classId);
        insertPlant.Parameters.AddWithValue("@plantName", plantName);
        insertPlant.Parameters.AddWithValue("@price", decimal.Round(request.Price.Value, 2));
        insertPlant.Parameters.AddWithValue("@stockQuantity", request.StockQuantity.Value);
        insertPlant.Parameters.AddWithValue("@lastRestockedAt", lastRestockedAt.HasValue ? (object)lastRestockedAt.Value : DBNull.Value);
        await insertPlant.ExecuteNonQueryAsync(cancellationToken);

        var createdPlant = new PlantItem
        {
            PlantId = Convert.ToInt32(insertPlant.LastInsertedId),
            PlantName = plantName,
            ClassificationName = classificationName,
            Price = decimal.Round(request.Price.Value, 2),
            StockQuantity = request.StockQuantity.Value
        };

        await transaction.CommitAsync(cancellationToken);

        return Results.Json(
            new PlantItemResponse
            {
                Success = true,
                Message = "Product added successfully.",
                Data = createdPlant
            },
            statusCode: StatusCodes.Status201Created);
    }
    catch (Exception ex)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPut("/api/inventory/{plantId:int}", async (int plantId, HttpContext httpContext, MySqlConnectionFactory connectionFactory, CreatePlantRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "You must be signed in to edit products." },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var plantName = request?.PlantName?.Trim() ?? string.Empty;
    var classificationName = request?.ClassificationName?.Trim() ?? string.Empty;

    if (plantName.Length == 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Product name is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (plantName.Length > 45)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Product name must be 45 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (classificationName.Length == 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Classification is required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (classificationName.Length > 45)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Classification must be 45 characters or fewer." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (request?.Price is null || request.Price < 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Price must be 0 or greater." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    if (request?.StockQuantity is null || request.StockQuantity < 0)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = "Available quantity must be 0 or greater." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var existingStockQuantity = 0;

        await using (var existingPlantCommand = connection.CreateCommand())
        {
            existingPlantCommand.Transaction = transaction;
            existingPlantCommand.CommandText = """
                SELECT plant_StockQuantity
                FROM PLANT
                WHERE plant_ID = @plantId
                LIMIT 1;
                """;
            existingPlantCommand.Parameters.AddWithValue("@plantId", plantId);

            var existingPlant = await existingPlantCommand.ExecuteScalarAsync(cancellationToken);

            if (existingPlant is null)
            {
                return Results.Json(
                    new PlantItemResponse { Success = false, Message = "The requested product could not be found." },
                    statusCode: StatusCodes.Status404NotFound);
            }

            if (existingPlant != DBNull.Value)
            {
                existingStockQuantity = Convert.ToInt32(existingPlant);
            }
        }

        var classId = 0;

        await using (var classificationLookup = connection.CreateCommand())
        {
            classificationLookup.Transaction = transaction;
            classificationLookup.CommandText = """
                SELECT class_ID
                FROM CLASSIFICATION
                WHERE LOWER(TRIM(class_Name)) = LOWER(@classificationName)
                LIMIT 1;
                """;
            classificationLookup.Parameters.AddWithValue("@classificationName", classificationName);
            var existingClassId = await classificationLookup.ExecuteScalarAsync(cancellationToken);

            if (existingClassId is int intClassId)
            {
                classId = intClassId;
            }
            else if (existingClassId is long longClassId)
            {
                classId = Convert.ToInt32(longClassId);
            }
        }

        if (classId == 0)
        {
            await using var insertClassification = connection.CreateCommand();
            insertClassification.Transaction = transaction;
            insertClassification.CommandText = """
                INSERT INTO CLASSIFICATION (class_Name)
                VALUES (@classificationName);
                """;
            insertClassification.Parameters.AddWithValue("@classificationName", classificationName);
            await insertClassification.ExecuteNonQueryAsync(cancellationToken);
            classId = Convert.ToInt32(insertClassification.LastInsertedId);
        }

        await using (var duplicateCheck = connection.CreateCommand())
        {
            duplicateCheck.Transaction = transaction;
            duplicateCheck.CommandText = """
                SELECT 1
                FROM PLANT
                WHERE class_ID = @classId
                  AND LOWER(TRIM(plant_Name)) = LOWER(@plantName)
                  AND plant_ID <> @plantId
                LIMIT 1;
                """;
            duplicateCheck.Parameters.AddWithValue("@classId", classId);
            duplicateCheck.Parameters.AddWithValue("@plantName", plantName);
            duplicateCheck.Parameters.AddWithValue("@plantId", plantId);

            var duplicateExists = await duplicateCheck.ExecuteScalarAsync(cancellationToken);

            if (duplicateExists is not null)
            {
                return Results.Json(
                    new PlantItemResponse { Success = false, Message = "That product already exists in this classification." },
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        await using var updatePlant = connection.CreateCommand();
        updatePlant.Transaction = transaction;
        var lastRestockedAt = request.StockQuantity.Value > existingStockQuantity
            ? DateTime.Now
            : (DateTime?)null;
        updatePlant.CommandText = """
            UPDATE PLANT
            SET class_ID = @classId,
                plant_Name = @plantName,
                plant_Price = @price,
                plant_StockQuantity = @stockQuantity,
                plant_last_restocked_at = CASE
                    WHEN @lastRestockedAt IS NULL THEN plant_last_restocked_at
                    ELSE @lastRestockedAt
                END
            WHERE plant_ID = @plantId;
            """;
        updatePlant.Parameters.AddWithValue("@classId", classId);
        updatePlant.Parameters.AddWithValue("@plantName", plantName);
        updatePlant.Parameters.AddWithValue("@price", decimal.Round(request.Price.Value, 2));
        updatePlant.Parameters.AddWithValue("@stockQuantity", request.StockQuantity.Value);
        updatePlant.Parameters.AddWithValue("@lastRestockedAt", lastRestockedAt.HasValue ? (object)lastRestockedAt.Value : DBNull.Value);
        updatePlant.Parameters.AddWithValue("@plantId", plantId);
        await updatePlant.ExecuteNonQueryAsync(cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        return Results.Json(
            new PlantItemResponse
            {
                Success = true,
                Message = "Product updated successfully.",
                Data = new PlantItem
                {
                    PlantId = plantId,
                    PlantName = plantName,
                    ClassificationName = classificationName,
                    Price = decimal.Round(request.Price.Value, 2),
                    StockQuantity = request.StockQuantity.Value
                }
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new PlantItemResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();


app.MapGet("/api/reports/sales", async (DateTime? startDate, DateTime? endDate, HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new ReportDataResponse<SalesReportRowDto> { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    if (startDate is null || endDate is null)
    {
        return Results.Json(
            new ReportDataResponse<SalesReportRowDto> { Success = false, Message = "Start date and end date are required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    var start = startDate.Value.Date;
    var endExclusive = endDate.Value.Date.AddDays(1);

    if (endExclusive <= start)
    {
        return Results.Json(
            new ReportDataResponse<SalesReportRowDto> { Success = false, Message = "End date must be on or after start date." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        var rows = new List<SalesReportRowDto>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT
                o.`order_ID`,
                o.`date_Ordered`,
                o.`order_status`,
                c.`customer_Fname`,
                c.`customer_Lname`,
                c.`customer_contactNo`,
                p.`plant_Name`,
                COALESCE(oi.`quantity`, 0) AS `quantity`,
                COALESCE(p.`plant_Price`, 0.00) AS `unit_price`,
                COALESCE(oi.`quantity` * p.`plant_Price`, 0.00) AS `line_total`,
                COALESCE(t.`order_total`, 0.00) AS `order_total`
            FROM `PLANT_ORDER` o
            JOIN `CUSTOMER` c ON c.`customer_ID` = o.`customer_ID`
            LEFT JOIN `ORDER_INCLUSION` oi ON oi.`order_ID` = o.`order_ID`
            LEFT JOIN `PLANT` p ON p.`plant_ID` = oi.`plant_ID`
            LEFT JOIN (
                SELECT oi2.`order_ID`, SUM(oi2.`quantity` * p2.`plant_Price`) AS `order_total`
                FROM `ORDER_INCLUSION` oi2
                JOIN `PLANT` p2 ON p2.`plant_ID` = oi2.`plant_ID`
                GROUP BY oi2.`order_ID`
            ) t ON t.`order_ID` = o.`order_ID`
            WHERE o.`date_Ordered` >= @startDate
              AND o.`date_Ordered` < @endDate
            ORDER BY o.`date_Ordered` ASC, o.`order_ID` ASC, oi.`inclusion_ID` ASC;
            """;
        command.Parameters.AddWithValue("@startDate", start);
        command.Parameters.AddWithValue("@endDate", endExclusive);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            var firstNameOrdinal = reader.GetOrdinal("customer_Fname");
            var lastNameOrdinal = reader.GetOrdinal("customer_Lname");
            var contactOrdinal = reader.GetOrdinal("customer_contactNo");
            var plantOrdinal = reader.GetOrdinal("plant_Name");

            var firstName = reader.IsDBNull(firstNameOrdinal) ? string.Empty : reader.GetString("customer_Fname");
            var lastName = reader.IsDBNull(lastNameOrdinal) ? string.Empty : reader.GetString("customer_Lname");

            rows.Add(new SalesReportRowDto
            {
                OrderId = reader.GetInt32("order_ID"),
                DateOrdered = reader.IsDBNull(reader.GetOrdinal("date_Ordered")) ? DateTime.MinValue : reader.GetDateTime("date_Ordered"),
                Status = NormalizeOrderStatus(reader.IsDBNull(reader.GetOrdinal("order_status")) ? null : reader.GetString("order_status")),
                CustomerName = CombineCustomerName(firstName, lastName),
                ContactNumber = reader.IsDBNull(contactOrdinal) ? string.Empty : reader.GetString("customer_contactNo"),
                PlantName = reader.IsDBNull(plantOrdinal) ? string.Empty : reader.GetString("plant_Name"),
                Quantity = reader.GetInt32("quantity"),
                UnitPrice = reader.GetDecimal("unit_price"),
                LineTotal = reader.GetDecimal("line_total"),
                OrderTotal = reader.GetDecimal("order_total")
            });
        }

        return Results.Json(
            new ReportDataResponse<SalesReportRowDto>
            {
                Success = true,
                Message = "Sales report loaded successfully.",
                Data = rows
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new ReportDataResponse<SalesReportRowDto> { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/reports/inventory", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new ReportDataResponse<InventoryReportRowDto> { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        var rows = new List<InventoryReportRowDto>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT
                p.`plant_ID`,
                p.`plant_Name`,
                c.`class_Name`,
                p.`plant_Price`,
                p.`plant_StockQuantity`,
                p.`plant_last_restocked_at`
            FROM `PLANT` p
            JOIN `CLASSIFICATION` c ON c.`class_ID` = p.`class_ID`
            WHERE COALESCE(p.`plant_StockQuantity`, 0) > 0
            ORDER BY c.`class_Name` ASC, p.`plant_Name` ASC;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            rows.Add(new InventoryReportRowDto
            {
                PlantId = reader.GetInt32("plant_ID"),
                PlantName = reader.IsDBNull(reader.GetOrdinal("plant_Name")) ? string.Empty : reader.GetString("plant_Name"),
                ClassificationName = reader.IsDBNull(reader.GetOrdinal("class_Name")) ? string.Empty : reader.GetString("class_Name"),
                Price = reader.IsDBNull(reader.GetOrdinal("plant_Price")) ? 0m : reader.GetDecimal("plant_Price"),
                StockQuantity = reader.IsDBNull(reader.GetOrdinal("plant_StockQuantity")) ? 0 : reader.GetInt32("plant_StockQuantity"),
                LastRestockedAt = reader.IsDBNull(reader.GetOrdinal("plant_last_restocked_at")) ? null : reader.GetDateTime("plant_last_restocked_at")
            });
        }

        return Results.Json(
            new ReportDataResponse<InventoryReportRowDto>
            {
                Success = true,
                Message = "Inventory report loaded successfully.",
                Data = rows
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new ReportDataResponse<InventoryReportRowDto> { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/reports/customers", async (DateTime? startDate, DateTime? endDate, HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new ReportDataResponse<CustomerReportRowDto> { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    if (startDate is null || endDate is null)
    {
        return Results.Json(
            new ReportDataResponse<CustomerReportRowDto> { Success = false, Message = "Start date and end date are required." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    var start = startDate.Value.Date;
    var endExclusive = endDate.Value.Date.AddDays(1);

    if (endExclusive <= start)
    {
        return Results.Json(
            new ReportDataResponse<CustomerReportRowDto> { Success = false, Message = "End date must be on or after start date." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    try
    {
        var rows = new List<CustomerReportRowDto>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT
                `customer_ID`,
                `customer_Fname`,
                `customer_Lname`,
                `customer_contactNo`,
                `customer_address`,
                `customer_created_at`
            FROM `CUSTOMER`
            WHERE `customer_created_at` >= @startDate
              AND `customer_created_at` < @endDate
            ORDER BY `customer_created_at` ASC, `customer_ID` ASC;
            """;
        command.Parameters.AddWithValue("@startDate", start);
        command.Parameters.AddWithValue("@endDate", endExclusive);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            var firstName = reader.IsDBNull(reader.GetOrdinal("customer_Fname")) ? string.Empty : reader.GetString("customer_Fname");
            var lastName = reader.IsDBNull(reader.GetOrdinal("customer_Lname")) ? string.Empty : reader.GetString("customer_Lname");

            rows.Add(new CustomerReportRowDto
            {
                CustomerId = reader.GetInt32("customer_ID"),
                FullName = CombineCustomerName(firstName, lastName),
                ContactNumber = reader.IsDBNull(reader.GetOrdinal("customer_contactNo")) ? string.Empty : reader.GetString("customer_contactNo"),
                Address = reader.IsDBNull(reader.GetOrdinal("customer_address")) ? string.Empty : reader.GetString("customer_address"),
                CreatedAt = reader.GetDateTime("customer_created_at")
            });
        }

        return Results.Json(
            new ReportDataResponse<CustomerReportRowDto>
            {
                Success = true,
                Message = "Customer report loaded successfully.",
                Data = rows
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new ReportDataResponse<CustomerReportRowDto> { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/reports/restock", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new ReportDataResponse<RestockReportRowDto> { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        var rows = new List<RestockReportRowDto>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT
                p.`plant_ID`,
                p.`plant_Name`,
                c.`class_Name`,
                p.`plant_Price`,
                p.`plant_StockQuantity`,
                p.`plant_last_restocked_at`
            FROM `PLANT` p
            JOIN `CLASSIFICATION` c ON c.`class_ID` = p.`class_ID`
            WHERE p.`plant_last_restocked_at` IS NOT NULL
            ORDER BY p.`plant_last_restocked_at` DESC, p.`plant_ID` DESC
            LIMIT 15;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            rows.Add(new RestockReportRowDto
            {
                PlantId = reader.GetInt32("plant_ID"),
                PlantName = reader.IsDBNull(reader.GetOrdinal("plant_Name")) ? string.Empty : reader.GetString("plant_Name"),
                ClassificationName = reader.IsDBNull(reader.GetOrdinal("class_Name")) ? string.Empty : reader.GetString("class_Name"),
                Price = reader.IsDBNull(reader.GetOrdinal("plant_Price")) ? 0m : reader.GetDecimal("plant_Price"),
                StockQuantity = reader.IsDBNull(reader.GetOrdinal("plant_StockQuantity")) ? 0 : reader.GetInt32("plant_StockQuantity"),
                LastRestockedAt = reader.IsDBNull(reader.GetOrdinal("plant_last_restocked_at")) ? null : reader.GetDateTime("plant_last_restocked_at")
            });
        }

        return Results.Json(
            new ReportDataResponse<RestockReportRowDto>
            {
                Success = true,
                Message = "Restock report loaded successfully.",
                Data = rows
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new ReportDataResponse<RestockReportRowDto> { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/reports/history", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new ExportHistoryListResponse { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    try
    {
        var history = new List<ExportHistoryItemDto>();
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT e.`export_ID`, e.`file_name`, e.`report_type`, e.`exported_at`, a.`username`
            FROM `EXPORT_HISTORY` e
            JOIN `ADMIN_ACCOUNTS` a ON a.`admin_ID` = e.`exported_by_admin_ID`
            ORDER BY e.`exported_at` DESC;
            """;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            history.Add(new ExportHistoryItemDto
            {
                ExportId = reader.GetInt32(0),
                FileName = reader.GetString(1),
                ReportType = reader.GetString(2),
                ExportedAt = reader.GetDateTime(3),
                ExportedBy = reader.GetString(4)
            });
        }

        return Results.Json(
            new ExportHistoryListResponse
            {
                Success = true,
                Message = "History loaded successfully.",
                Data = history
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new ExportHistoryListResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapPost("/api/reports/history", async (HttpContext httpContext, MySqlConnectionFactory connectionFactory, CreateExportHistoryRequest? request, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Json(
            new CreateExportHistoryResponse { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    if (!TryGetAuthenticatedUserId(httpContext.User, out var actingUserId))
    {
        return Results.Json(
            new CreateExportHistoryResponse { Success = false, Message = "Unauthorized" },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    var fileName = request?.FileName?.Trim() ?? string.Empty;
    var reportType = request?.ReportType?.Trim() ?? string.Empty;
    var fileData = request?.FileData?.Trim() ?? string.Empty;

    if (string.IsNullOrEmpty(fileName) || string.IsNullOrEmpty(reportType) || string.IsNullOrEmpty(fileData))
    {
        return Results.Json(
            new CreateExportHistoryResponse { Success = false, Message = "Invalid request." },
            statusCode: StatusCodes.Status400BadRequest);
    }

    // Convert base64 from data URI if present
    if (fileData.Contains(","))
    {
        fileData = fileData.Split(",")[1];
    }

    try
    {
        var fileBytes = Convert.FromBase64String(fileData);
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO `EXPORT_HISTORY`
              (`file_name`, `report_type`, `file_data`, `exported_by_admin_ID`, `exported_at`)
            VALUES
              (@fileName, @reportType, @fileData, @adminId, @exportedAt);
            """;
        command.Parameters.AddWithValue("@fileName", fileName);
        command.Parameters.AddWithValue("@reportType", reportType);
        command.Parameters.AddWithValue("@fileData", fileBytes);
        command.Parameters.AddWithValue("@adminId", actingUserId);
        command.Parameters.AddWithValue("@exportedAt", DateTime.Now);

        await command.ExecuteNonQueryAsync(cancellationToken);

        return Results.Json(
            new CreateExportHistoryResponse
            {
                Success = true,
                Message = "History saved."
            });
    }
    catch (Exception ex)
    {
        return Results.Json(
            new CreateExportHistoryResponse { Success = false, Message = ex.Message },
            statusCode: StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.MapGet("/api/reports/history/{id:int}/download", async (int id, HttpContext httpContext, MySqlConnectionFactory connectionFactory, CancellationToken cancellationToken) =>
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Unauthorized();
    }

    try
    {
        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT `file_name`, `file_data`
            FROM `EXPORT_HISTORY`
            WHERE `export_ID` = @id
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@id", id);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (await reader.ReadAsync(cancellationToken))
        {
            var fileName = reader.GetString(0);
            var fileData = (byte[])reader["file_data"];

            return Results.File(fileData, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
        }

        return Results.NotFound();
    }
    catch
    {
        return Results.StatusCode(StatusCodes.Status500InternalServerError);
    }
}).RequireAuthorization();

app.Run();


IResult ServeHomePage(HttpContext httpContext)
{
    if (httpContext.User.Identity?.IsAuthenticated == true)
    {
        return Results.Redirect("/inventory.html");
    }

    return ServeFrontendFile("index.html");
}

IResult ServeFrontendFile(string relativePath)
{
    var fullPath = Path.GetFullPath(Path.Combine(frontendRoot, relativePath));

    if (!IsWithinRoot(fullPath, frontendRoot) || !File.Exists(fullPath))
    {
        return Results.NotFound();
    }

    return Results.File(fullPath, GetContentType(fullPath));
}

IResult ServeProtectedFrontendFile(HttpContext httpContext, string relativePath, bool requiresAdmin = false)
{
    if (httpContext.User.Identity?.IsAuthenticated != true)
    {
        return Results.Redirect("/index.html");
    }

    if (requiresAdmin && !httpContext.User.IsInRole("admin"))
    {
        return Results.Redirect("/profile.html");
    }

    return ServeFrontendFile(relativePath);
}

IResult ServeAssetFile(string assetPath)
{
    var sanitizedAssetPath = assetPath?.Replace('/', Path.DirectorySeparatorChar) ?? string.Empty;
    var fullPath = Path.GetFullPath(Path.Combine(frontendAssetsRoot, sanitizedAssetPath));

    if (!IsWithinRoot(fullPath, frontendAssetsRoot) || !File.Exists(fullPath))
    {
        return Results.NotFound();
    }

    return Results.File(fullPath, GetContentType(fullPath));
}

string GetContentType(string path)
{
    return contentTypeProvider.TryGetContentType(path, out var contentType)
        ? contentType
        : "application/octet-stream";
}

static bool IsWithinRoot(string path, string root)
{
    var relativePath = Path.GetRelativePath(root, path);
    return !relativePath.StartsWith("..", StringComparison.OrdinalIgnoreCase)
        && !Path.IsPathRooted(relativePath);
}

static bool TryGetAuthenticatedUserId(ClaimsPrincipal user, out int userId)
{
    userId = 0;

    var userIdClaim = user.FindFirstValue(ClaimTypes.NameIdentifier);
    return int.TryParse(userIdClaim, out userId);
}

static string CombineCustomerName(string firstName, string lastName)
{
    return string.Join(' ', new[] { firstName, lastName }.Where(static value => !string.IsNullOrWhiteSpace(value)));
}

static string NormalizeCustomerFullName(string? firstName, string? lastName)
{
    var f = (firstName ?? string.Empty).Trim();
    var l = (lastName ?? string.Empty).Trim();
    if (f.Equals("N/A", StringComparison.OrdinalIgnoreCase)) f = string.Empty;
    if (l.Equals("N/A", StringComparison.OrdinalIgnoreCase)) l = string.Empty;
    var combined = $"{f} {l}".Trim().ToLowerInvariant();
    return System.Text.RegularExpressions.Regex.Replace(combined, @"\s+", " ");
}

static string NormalizeOrderStatus(string? value)
{
    var normalized = (value ?? string.Empty)
        .Trim()
        .ToLowerInvariant()
        .Replace(' ', '_');

    return normalized switch
    {
        "pending" => "no_reply",
        "no_reply" => "no_reply",
        "noreply" => "no_reply",
        "will_order" => "will_order",
        "willorder" => "will_order",
        "for_meetup" => "for_meetup",
        "formeetup" => "for_meetup",
        "will_pickup" => "will_pickup",
        "willpickup" => "will_pickup",
        "to_be_delivered" => "waiting_delivery",
        "tobedelivered" => "waiting_delivery",
        "waiting_delivery" => "waiting_delivery",
        "waitingdelivery" => "waiting_delivery",
        "delivered" => "delivered",
        _ => string.Empty
    };
}
