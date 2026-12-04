using System.Data.Common;
using Microsoft.Data.Sqlite;
using MySqlConnector;

namespace RootStock.Api.Database;

public class MySqlConnectionFactory
{
    private readonly string _connectionString;

    public MySqlConnectionFactory(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("RootStock")
            ?? "Data Source=../rootstock.db";
    }

    public MySqlConnection CreateConnection()
    {
        return new MySqlConnection(_connectionString);
    }

    public async Task EnsureDatabaseAsync(CancellationToken cancellationToken = default)
    {
        await using var connection = CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await ExecuteAsync(connection, """
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS `CUSTOMER` (
              `customer_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `customer_Fname` TEXT NULL,
              `customer_Lname` TEXT NULL,
              `customer_contactNo` TEXT NULL,
              `customer_address` TEXT NULL,
              `customer_created_at` TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `ADMIN_ACCOUNTS` (
              `admin_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `username` TEXT NOT NULL UNIQUE,
              `password_hash` TEXT NOT NULL,
              `first_Name` TEXT NULL,
              `last_Name` TEXT NULL,
              `email` TEXT NOT NULL UNIQUE,
              `status` TEXT NOT NULL DEFAULT 'active',
              `address` TEXT NULL,
              `phone_number` TEXT NULL,
              `created_at` TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `PASSWORD_RESET_REQUESTS` (
              `request_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `requested_user_ID` INTEGER NOT NULL,
              `requested_username` TEXT NOT NULL,
              `requested_email` TEXT NOT NULL,
              `requested_full_name` TEXT NOT NULL,
              `status` TEXT NOT NULL DEFAULT 'pending',
              `requested_at` TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              `reviewed_at` TEXT NULL,
              `reviewed_by_user_ID` INTEGER NULL,
              FOREIGN KEY (`requested_user_ID`) REFERENCES `ADMIN_ACCOUNTS` (`admin_ID`) ON DELETE CASCADE
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `CLASSIFICATION` (
              `class_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `class_Name` TEXT UNIQUE
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `PLANT` (
              `plant_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `class_ID` INTEGER NOT NULL,
              `plant_Name` TEXT NOT NULL,
              `plant_Price` NUMERIC NOT NULL,
              `plant_StockQuantity` INTEGER NOT NULL DEFAULT 40,
              `plant_last_restocked_at` TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              FOREIGN KEY (`class_ID`) REFERENCES `CLASSIFICATION` (`class_ID`) ON DELETE RESTRICT ON UPDATE CASCADE
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `PLANT_ORDER` (
              `order_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `customer_ID` INTEGER NOT NULL,
              `date_Ordered` TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              `order_status` TEXT NOT NULL DEFAULT 'pending',
              FOREIGN KEY (`customer_ID`) REFERENCES `CUSTOMER` (`customer_ID`) ON DELETE RESTRICT ON UPDATE CASCADE
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `ORDER_INCLUSION` (
              `inclusion_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `order_ID` INTEGER NOT NULL,
              `plant_ID` INTEGER NOT NULL,
              `quantity` INTEGER NOT NULL DEFAULT 1,
              FOREIGN KEY (`order_ID`) REFERENCES `PLANT_ORDER` (`order_ID`) ON DELETE CASCADE ON UPDATE CASCADE,
              FOREIGN KEY (`plant_ID`) REFERENCES `PLANT` (`plant_ID`) ON DELETE RESTRICT ON UPDATE CASCADE
            );
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `EXPORT_HISTORY` (
              `export_ID` INTEGER PRIMARY KEY AUTOINCREMENT,
              `file_name` TEXT NOT NULL,
              `report_type` TEXT NOT NULL,
              `file_data` BLOB NOT NULL,
              `exported_by_admin_ID` INTEGER NOT NULL,
              `exported_at` TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              FOREIGN KEY (`exported_by_admin_ID`) REFERENCES `ADMIN_ACCOUNTS` (`admin_ID`) ON DELETE CASCADE
            );
            """, cancellationToken);
    }

    private static async Task ExecuteAsync(MySqlConnection connection, string sql, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
