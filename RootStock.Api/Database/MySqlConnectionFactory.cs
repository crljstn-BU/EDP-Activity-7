using MySqlConnector;

namespace RootStock.Api.Database;

public class MySqlConnectionFactory
{
    private readonly string _connectionString;
    private readonly string _databaseName;

    public MySqlConnectionFactory(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("RootStock")
            ?? throw new InvalidOperationException("Missing connection string: ConnectionStrings:RootStock");

        var builder = new MySqlConnectionStringBuilder(_connectionString);
        _databaseName = builder.Database;

        if (string.IsNullOrWhiteSpace(_databaseName))
        {
            throw new InvalidOperationException("The RootStock connection string must include a database name.");
        }
    }

    public MySqlConnection CreateConnection()
    {
        return new MySqlConnection(_connectionString);
    }

    public async Task EnsureDatabaseAsync(CancellationToken cancellationToken = default)
    {
        var serverBuilder = new MySqlConnectionStringBuilder(_connectionString)
        {
            Database = string.Empty
        };

        await using (var serverConnection = new MySqlConnection(serverBuilder.ConnectionString))
        {
            await serverConnection.OpenAsync(cancellationToken);

            await using var createDatabaseCommand = serverConnection.CreateCommand();
            createDatabaseCommand.CommandText =
                $"CREATE DATABASE IF NOT EXISTS `{_databaseName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;";
            await createDatabaseCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        await using var connection = CreateConnection();
        await connection.OpenAsync(cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `CUSTOMER` (
              `customer_ID` INT NOT NULL AUTO_INCREMENT,
              `customer_Fname` VARCHAR(45) NULL,
              `customer_Lname` VARCHAR(45) NULL,
              `customer_contactNo` VARCHAR(30) NULL,
              `customer_address` VARCHAR(160) NULL,
              `customer_created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`customer_ID`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `ADMIN_ACCOUNTS` (
              `admin_ID` INT NOT NULL AUTO_INCREMENT,
              `username` VARCHAR(60) NOT NULL,
              `password_hash` VARCHAR(255) NOT NULL,
              `first_Name` VARCHAR(45) NULL,
              `last_Name` VARCHAR(45) NULL,
              `email` VARCHAR(255) NOT NULL,
              `status` ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
              `address` VARCHAR(120) NULL,
              `phone_number` VARCHAR(30) NULL,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`admin_ID`),
              UNIQUE KEY `ux_admin_username` (`username`),
              UNIQUE KEY `ux_admin_email` (`email`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `PASSWORD_RESET_REQUESTS` (
              `request_ID` INT NOT NULL AUTO_INCREMENT,
              `requested_user_ID` INT NOT NULL,
              `requested_username` VARCHAR(60) NOT NULL,
              `requested_email` VARCHAR(255) NOT NULL,
              `requested_full_name` VARCHAR(91) NOT NULL,
              `status` ENUM('pending', 'approved', 'denied') NOT NULL DEFAULT 'pending',
              `requested_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              `reviewed_at` DATETIME NULL,
              `reviewed_by_user_ID` INT NULL,
              PRIMARY KEY (`request_ID`),
              KEY `ix_password_reset_requests_user` (`requested_user_ID`),
              KEY `ix_password_reset_requests_status` (`status`),
              KEY `ix_password_reset_requests_requested_at` (`requested_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `CLASSIFICATION` (
              `class_ID` INT NOT NULL AUTO_INCREMENT,
              `class_Name` VARCHAR(45) NULL,
              PRIMARY KEY (`class_ID`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `PLANT` (
              `plant_ID` INT NOT NULL AUTO_INCREMENT,
              `class_ID` INT NOT NULL,
              `plant_Name` VARCHAR(45) NULL,
              `plant_Price` DECIMAL(10,2) NULL,
              `plant_StockQuantity` INT NULL,
              `plant_last_restocked_at` DATETIME NULL,
              PRIMARY KEY (`plant_ID`),
              KEY `fk_PLANT_CLASSIFICATION1_idx` (`class_ID`),
              CONSTRAINT `fk_PLANT_CLASSIFICATION1`
                FOREIGN KEY (`class_ID`)
                REFERENCES `CLASSIFICATION` (`class_ID`)
                ON DELETE NO ACTION
                ON UPDATE NO ACTION
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `PLANT_ORDER` (
              `order_ID` INT NOT NULL AUTO_INCREMENT,
              `customer_ID` INT NOT NULL,
              `date_Ordered` DATETIME NULL,
              `order_status` VARCHAR(30) NOT NULL DEFAULT 'pending',
              PRIMARY KEY (`order_ID`),
              KEY `fk_ORDER_CUSTOMER_idx` (`customer_ID`),
              CONSTRAINT `fk_ORDER_CUSTOMER`
                FOREIGN KEY (`customer_ID`)
                REFERENCES `CUSTOMER` (`customer_ID`)
                ON DELETE NO ACTION
                ON UPDATE NO ACTION
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `ORDER_INCLUSION` (
              `inclusion_ID` INT NOT NULL AUTO_INCREMENT,
              `order_ID` INT NOT NULL,
              `plant_ID` INT NOT NULL,
              `quantity` INT NULL,
              PRIMARY KEY (`inclusion_ID`),
              KEY `fk_ORDER_INCLUSION_ORDER1_idx` (`order_ID`),
              KEY `fk_ORDER_INCLUSION_PLANT1_idx` (`plant_ID`),
              CONSTRAINT `fk_ORDER_INCLUSION_ORDER1`
                FOREIGN KEY (`order_ID`)
                REFERENCES `PLANT_ORDER` (`order_ID`)
                ON DELETE NO ACTION
                ON UPDATE NO ACTION,
              CONSTRAINT `fk_ORDER_INCLUSION_PLANT1`
                FOREIGN KEY (`plant_ID`)
                REFERENCES `PLANT` (`plant_ID`)
                ON DELETE NO ACTION
                ON UPDATE NO ACTION
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        await ExecuteAsync(connection, """
            CREATE TABLE IF NOT EXISTS `EXPORT_HISTORY` (
              `export_ID` INT NOT NULL AUTO_INCREMENT,
              `file_name` VARCHAR(255) NOT NULL,
              `report_type` VARCHAR(100) NOT NULL,
              `file_data` LONGBLOB NOT NULL,
              `exported_by_admin_ID` INT NOT NULL,
              `exported_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`export_ID`),
              KEY `fk_EXPORT_ADMIN_idx` (`exported_by_admin_ID`),
              CONSTRAINT `fk_EXPORT_ADMIN`
                FOREIGN KEY (`exported_by_admin_ID`)
                REFERENCES `ADMIN_ACCOUNTS` (`admin_ID`)
                ON DELETE CASCADE
                ON UPDATE NO ACTION
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """, cancellationToken);

        if (!await ColumnExistsAsync(connection, "ADMIN_ACCOUNTS", "password_hash", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `ADMIN_ACCOUNTS` ADD COLUMN `password_hash` VARCHAR(255) NULL AFTER `username`;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(connection, "ADMIN_ACCOUNTS", "phone_number", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `ADMIN_ACCOUNTS` ADD COLUMN `phone_number` VARCHAR(30) NULL AFTER `address`;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(connection, "ADMIN_ACCOUNTS", "created_at", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `ADMIN_ACCOUNTS` ADD COLUMN `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER `phone_number`;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(connection, "CUSTOMER", "customer_contactNo", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `CUSTOMER` ADD COLUMN `customer_contactNo` VARCHAR(30) NULL AFTER `customer_Lname`;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(connection, "CUSTOMER", "customer_created_at", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `CUSTOMER` ADD COLUMN `customer_created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER `customer_address`;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(connection, "PLANT", "plant_last_restocked_at", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `PLANT` ADD COLUMN `plant_last_restocked_at` DATETIME NULL AFTER `plant_StockQuantity`;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(connection, "PLANT_ORDER", "order_status", cancellationToken))
        {
            await ExecuteAsync(connection,
                "ALTER TABLE `PLANT_ORDER` ADD COLUMN `order_status` VARCHAR(30) NOT NULL DEFAULT 'pending' AFTER `date_Ordered`;",
                cancellationToken);
        }

        if (await ColumnExistsAsync(connection, "ADMIN_ACCOUNTS", "password", cancellationToken))
        {
            await ExecuteAsync(connection,
                """
                UPDATE `ADMIN_ACCOUNTS`
                SET `password_hash` = `password`
                WHERE (`password_hash` IS NULL OR `password_hash` = '')
                  AND `password` IS NOT NULL
                  AND `password` <> '';
                """,
                cancellationToken);
        }

        await ExecuteAsync(connection,
            """
            UPDATE `ADMIN_ACCOUNTS`
            SET `password_hash` = '!reset-required!'
            WHERE `password_hash` IS NULL OR `password_hash` = '';
            """,
            cancellationToken);

        await ExecuteAsync(connection,
            """
            UPDATE `ADMIN_ACCOUNTS`
            SET `status` = 'active'
            WHERE `status` IS NULL OR `status` = '';
            """,
            cancellationToken);

        await ExecuteAsync(connection,
            """
            UPDATE `ADMIN_ACCOUNTS`
            SET `username` = CONCAT('admin', `admin_ID`)
            WHERE `username` IS NULL OR TRIM(`username`) = '';
            """,
            cancellationToken);

        await ExecuteAsync(connection,
            """
            UPDATE `ADMIN_ACCOUNTS`
            SET `email` = CONCAT(`username`, '@rootstock.local')
            WHERE `email` IS NULL OR TRIM(`email`) = '';
            """,
            cancellationToken);

        await ExecuteAsync(connection,
            "ALTER TABLE `ADMIN_ACCOUNTS` MODIFY COLUMN `admin_ID` INT NOT NULL AUTO_INCREMENT;",
            cancellationToken);
        await ExecuteAsync(connection,
            "ALTER TABLE `ADMIN_ACCOUNTS` MODIFY COLUMN `username` VARCHAR(60) NOT NULL;",
            cancellationToken);
        await ExecuteAsync(connection,
            "ALTER TABLE `ADMIN_ACCOUNTS` MODIFY COLUMN `email` VARCHAR(255) NOT NULL;",
            cancellationToken);
        await ExecuteAsync(connection,
            "ALTER TABLE `ADMIN_ACCOUNTS` MODIFY COLUMN `password_hash` VARCHAR(255) NOT NULL;",
            cancellationToken);
        await ExecuteAsync(connection,
            "ALTER TABLE `ADMIN_ACCOUNTS` MODIFY COLUMN `status` ENUM('active', 'inactive') NOT NULL DEFAULT 'active';",
            cancellationToken);
        await ExecuteAsync(connection,
            "ALTER TABLE `ADMIN_ACCOUNTS` MODIFY COLUMN `address` VARCHAR(120) NULL;",
            cancellationToken);

        await ExecuteAsync(connection,
            "ALTER TABLE `CUSTOMER` MODIFY COLUMN `customer_address` VARCHAR(160) NULL;",
            cancellationToken);

        await ExecuteAsync(connection,
            """
            UPDATE `PLANT`
            SET `plant_last_restocked_at` = CURRENT_TIMESTAMP
            WHERE COALESCE(`plant_StockQuantity`, 0) > 0
              AND `plant_last_restocked_at` IS NULL;
            """,
            cancellationToken);

        await ExecuteAsync(connection,
            """
            UPDATE `PLANT_ORDER`
            SET `order_status` = 'pending'
            WHERE `order_status` IS NULL OR TRIM(`order_status`) = '';
            """,
            cancellationToken);

        await ExecuteAsync(connection,
            "ALTER TABLE `PLANT_ORDER` MODIFY COLUMN `order_status` VARCHAR(30) NOT NULL DEFAULT 'pending';",
            cancellationToken);

        await SeedCustomersAsync(connection, cancellationToken);
        await SeedOrdersAsync(connection, cancellationToken);
    }

    private async Task<bool> ColumnExistsAsync(
        MySqlConnection connection,
        string tableName,
        string columnName,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT 1
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = @schema
              AND TABLE_NAME = @tableName
              AND COLUMN_NAME = @columnName
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("@schema", _databaseName);
        command.Parameters.AddWithValue("@tableName", tableName);
        command.Parameters.AddWithValue("@columnName", columnName);

        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is not null;
    }

    private static async Task SeedCustomersAsync(MySqlConnection connection, CancellationToken cancellationToken)
    {
        await using var countCommand = connection.CreateCommand();
        countCommand.CommandText = "SELECT COUNT(*) FROM `CUSTOMER`;";
        var existingCount = Convert.ToInt32(await countCommand.ExecuteScalarAsync(cancellationToken) ?? 0);

        if (existingCount > 0)
        {
            return;
        }

        var seedCustomers = new[]
        {
            new SeedCustomer("Milo", "Merrymoss", "0917-234-5601", "23 Rizal St., Brgy. Sagpon, Daraga, Albay", new DateTime(2026, 4, 1, 9, 0, 0)),
            new SeedCustomer("Pippa", "Pebblewink", "0917-234-5602", "105 Mabini Ave., Brgy. Oro Site, Legazpi City, Albay", new DateTime(2026, 4, 3, 10, 0, 0)),
            new SeedCustomer("Toby", "Tumbleleaf", "0917-234-5603", "56 Purok 3, Brgy. Quirangay, Camalig, Albay", new DateTime(2026, 4, 5, 11, 0, 0)),
            new SeedCustomer("Nella", "Nibblenose", "0917-234-5604", "12 Mayon St., Brgy. Ilawod, Guinobatan, Albay", new DateTime(2026, 4, 8, 9, 30, 0)),
            new SeedCustomer("Jasper", "Jellyfin", "0917-234-5605", "89 San Roque St., Brgy. Cabangan, Ligao City, Albay", new DateTime(2026, 4, 12, 14, 10, 0)),
            new SeedCustomer("Kiko", "Kettlespark", "0917-234-5606", "17 Burgos St., Brgy. Poblacion, Polangui, Albay", new DateTime(2026, 4, 18, 15, 20, 0)),
            new SeedCustomer("Luna", "Lollyhop", "0917-234-5607", "34 Katipunan Rd., Brgy. Cotmon, Sto. Domingo, Albay", new DateTime(2026, 4, 24, 8, 50, 0)),
            new SeedCustomer("Otis", "Oaktail", "0917-234-5608", "76 Dapdap St., Brgy. Taysan, Legazpi City, Albay", new DateTime(2026, 4, 28, 16, 40, 0))
        };

        await using var insertCommand = connection.CreateCommand();
        insertCommand.CommandText = """
            INSERT INTO `CUSTOMER`
              (`customer_Fname`, `customer_Lname`, `customer_contactNo`, `customer_address`, `customer_created_at`)
            VALUES
              (@firstName, @lastName, @contactNumber, @address, @createdAt);
            """;

        var firstNameParameter = insertCommand.Parameters.Add("@firstName", MySqlDbType.VarChar);
        var lastNameParameter = insertCommand.Parameters.Add("@lastName", MySqlDbType.VarChar);
        var contactNumberParameter = insertCommand.Parameters.Add("@contactNumber", MySqlDbType.VarChar);
        var addressParameter = insertCommand.Parameters.Add("@address", MySqlDbType.VarChar);
        var createdAtParameter = insertCommand.Parameters.Add("@createdAt", MySqlDbType.DateTime);

        foreach (var customer in seedCustomers)
        {
            firstNameParameter.Value = customer.FirstName;
            lastNameParameter.Value = customer.LastName;
            contactNumberParameter.Value = customer.ContactNumber;
            addressParameter.Value = customer.Address;
            createdAtParameter.Value = customer.CreatedAt;
            await insertCommand.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    private static async Task SeedOrdersAsync(MySqlConnection connection, CancellationToken cancellationToken)
    {
        var customerIds = new List<int>();
        await using (var customersCommand = connection.CreateCommand())
        {
            customersCommand.CommandText = """
                SELECT `customer_ID`
                FROM `CUSTOMER`
                ORDER BY `customer_ID`;
                """;

            await using var customersReader = await customersCommand.ExecuteReaderAsync(cancellationToken);

            while (await customersReader.ReadAsync(cancellationToken))
            {
                customerIds.Add(customersReader.GetInt32(0));
            }
        }

        var plantIds = new List<int>();
        await using (var plantsCommand = connection.CreateCommand())
        {
            plantsCommand.CommandText = """
                SELECT `plant_ID`
                FROM `PLANT`
                ORDER BY `plant_ID`;
                """;

            await using var plantsReader = await plantsCommand.ExecuteReaderAsync(cancellationToken);

            while (await plantsReader.ReadAsync(cancellationToken))
            {
                plantIds.Add(plantsReader.GetInt32(0));
            }
        }

        if (customerIds.Count == 0 || plantIds.Count == 0)
        {
            return;
        }

        var templates = new[]
        {
            new SeedOrderTemplate("pending", new DateTime(2026, 4, 2, 9, 15, 0), new[] { new SeedOrderItemTemplate(0, 2), new SeedOrderItemTemplate(6, 1) }),
            new SeedOrderTemplate("to_be_delivered", new DateTime(2026, 4, 6, 10, 30, 0), new[] { new SeedOrderItemTemplate(1, 1), new SeedOrderItemTemplate(9, 3) }),
            new SeedOrderTemplate("delivered", new DateTime(2026, 4, 10, 13, 45, 0), new[] { new SeedOrderItemTemplate(7, 1), new SeedOrderItemTemplate(12, 10) }),
            new SeedOrderTemplate("pending", new DateTime(2026, 4, 13, 8, 20, 0), new[] { new SeedOrderItemTemplate(15, 2), new SeedOrderItemTemplate(11, 1) }),
            new SeedOrderTemplate("delivered", new DateTime(2026, 4, 17, 16, 5, 0), new[] { new SeedOrderItemTemplate(5, 2), new SeedOrderItemTemplate(14, 6) })
        };

        var seedCount = Math.Min(customerIds.Count, templates.Length);

        await using var countCommand = connection.CreateCommand();
        countCommand.CommandText = "SELECT COUNT(*) FROM `PLANT_ORDER`;";
        var existingCount = Convert.ToInt32(await countCommand.ExecuteScalarAsync(cancellationToken) ?? 0);

        if (existingCount == 0)
        {
            for (var index = 0; index < seedCount; index += 1)
            {
                var template = templates[index];
                var customerId = customerIds[index % customerIds.Count];

                await using var insertOrderCommand = connection.CreateCommand();
                insertOrderCommand.CommandText = """
                    INSERT INTO `PLANT_ORDER` (`customer_ID`, `date_Ordered`, `order_status`)
                    VALUES (@customerId, @dateOrdered, @orderStatus);
                    """;
                insertOrderCommand.Parameters.AddWithValue("@customerId", customerId);
                insertOrderCommand.Parameters.AddWithValue("@dateOrdered", template.DateOrdered);
                insertOrderCommand.Parameters.AddWithValue("@orderStatus", template.Status);
                await insertOrderCommand.ExecuteNonQueryAsync(cancellationToken);

                var orderId = Convert.ToInt32(insertOrderCommand.LastInsertedId);
                await SeedOrderItemsAsync(connection, orderId, template, plantIds, cancellationToken);
            }

            return;
        }

        for (var index = 0; index < seedCount; index += 1)
        {
            var template = templates[index];
            var customerId = customerIds[index % customerIds.Count];

            await using var orderLookupCommand = connection.CreateCommand();
            orderLookupCommand.CommandText = """
                SELECT
                    o.`order_ID`,
                    COUNT(oi.`inclusion_ID`) AS `item_count`
                FROM `PLANT_ORDER` o
                LEFT JOIN `ORDER_INCLUSION` oi ON oi.`order_ID` = o.`order_ID`
                WHERE o.`customer_ID` = @customerId
                  AND o.`date_Ordered` = @dateOrdered
                  AND o.`order_status` = @orderStatus
                GROUP BY o.`order_ID`
                ORDER BY o.`order_ID`
                LIMIT 1;
                """;
            orderLookupCommand.Parameters.AddWithValue("@customerId", customerId);
            orderLookupCommand.Parameters.AddWithValue("@dateOrdered", template.DateOrdered);
            orderLookupCommand.Parameters.AddWithValue("@orderStatus", template.Status);

            await using var orderLookupReader = await orderLookupCommand.ExecuteReaderAsync(cancellationToken);

            if (!await orderLookupReader.ReadAsync(cancellationToken))
            {
                continue;
            }

            var orderId = orderLookupReader.GetInt32("order_ID");
            var itemCount = orderLookupReader.IsDBNull(orderLookupReader.GetOrdinal("item_count"))
                ? 0
                : orderLookupReader.GetInt32("item_count");

            if (itemCount > 0)
            {
                continue;
            }

            await orderLookupReader.CloseAsync();
            await SeedOrderItemsAsync(connection, orderId, template, plantIds, cancellationToken);
        }
    }

    private static async Task SeedOrderItemsAsync(
        MySqlConnection connection,
        int orderId,
        SeedOrderTemplate template,
        IReadOnlyList<int> plantIds,
        CancellationToken cancellationToken)
    {
        foreach (var item in template.Items)
        {
            var plantId = plantIds[item.PlantIndex % plantIds.Count];

            await using var insertInclusionCommand = connection.CreateCommand();
            insertInclusionCommand.CommandText = """
                INSERT INTO `ORDER_INCLUSION` (`order_ID`, `plant_ID`, `quantity`)
                VALUES (@orderId, @plantId, @quantity);
                """;
            insertInclusionCommand.Parameters.AddWithValue("@orderId", orderId);
            insertInclusionCommand.Parameters.AddWithValue("@plantId", plantId);
            insertInclusionCommand.Parameters.AddWithValue("@quantity", item.Quantity);
            await insertInclusionCommand.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    private static async Task ExecuteAsync(MySqlConnection connection, string sql, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private sealed record SeedCustomer(
        string FirstName,
        string LastName,
        string ContactNumber,
        string Address,
        DateTime CreatedAt);

    private sealed record SeedOrderTemplate(
        string Status,
        DateTime DateOrdered,
        SeedOrderItemTemplate[] Items);

    private sealed record SeedOrderItemTemplate(
        int PlantIndex,
        int Quantity);
}
