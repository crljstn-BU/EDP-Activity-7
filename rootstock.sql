CREATE DATABASE IF NOT EXISTS `rootstock` DEFAULT CHARACTER SET utf8mb4;
USE `rootstock`;

CREATE TABLE IF NOT EXISTS `CUSTOMER` (
  `customer_ID` INT NOT NULL AUTO_INCREMENT,
  `customer_Fname` VARCHAR(45) NULL,
  `customer_Lname` VARCHAR(45) NULL,
  `customer_contactNo` VARCHAR(30) NULL,
  `customer_address` VARCHAR(160) NULL,
  `customer_created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`customer_ID`)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS `PLANT_ORDER` (
  `order_ID` INT NOT NULL AUTO_INCREMENT,
  `customer_ID` INT NOT NULL,
  `date_Ordered` DATETIME NULL,
  `order_status` VARCHAR(30) NOT NULL DEFAULT 'pending',
  PRIMARY KEY (`order_ID`),
  INDEX `fk_ORDER_CUSTOMER_idx` (`customer_ID`),
  CONSTRAINT `fk_ORDER_CUSTOMER`
    FOREIGN KEY (`customer_ID`)
    REFERENCES `CUSTOMER` (`customer_ID`)
    ON DELETE NO ACTION
    ON UPDATE NO ACTION
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS `CLASSIFICATION` (
  `class_ID` INT NOT NULL AUTO_INCREMENT,
  `class_Name` VARCHAR(45) NULL,
  PRIMARY KEY (`class_ID`)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS `PLANT` (
  `plant_ID` INT NOT NULL AUTO_INCREMENT,
  `class_ID` INT NOT NULL,
  `plant_Name` VARCHAR(45) NULL,
  `plant_Price` DECIMAL(10,2) NULL,
  `plant_StockQuantity` INT NULL,
  `plant_last_restocked_at` DATETIME NULL,
  PRIMARY KEY (`plant_ID`),
  INDEX `fk_PLANT_CLASSIFICATION1_idx` (`class_ID`),
  CONSTRAINT `fk_PLANT_CLASSIFICATION1`
    FOREIGN KEY (`class_ID`)
    REFERENCES `CLASSIFICATION` (`class_ID`)
    ON DELETE NO ACTION
    ON UPDATE NO ACTION
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS `ORDER_INCLUSION` (
  `inclusion_ID` INT NOT NULL AUTO_INCREMENT,
  `order_ID` INT NOT NULL,
  `plant_ID` INT NOT NULL,
  `quantity` INT NULL,
  PRIMARY KEY (`inclusion_ID`),
  INDEX `fk_ORDER_INCLUSION_ORDER1_idx` (`order_ID`),
  INDEX `fk_ORDER_INCLUSION_PLANT1_idx` (`plant_ID`),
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
) ENGINE = InnoDB;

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
  UNIQUE INDEX `ux_admin_username` (`username`),
  UNIQUE INDEX `ux_admin_email` (`email`)
) ENGINE = InnoDB;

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
  INDEX `ix_password_reset_requests_user` (`requested_user_ID`),
  INDEX `ix_password_reset_requests_status` (`status`),
  INDEX `ix_password_reset_requests_requested_at` (`requested_at`)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS `EXPORT_HISTORY` (
  `export_ID` INT NOT NULL AUTO_INCREMENT,
  `file_name` VARCHAR(255) NOT NULL,
  `report_type` VARCHAR(100) NOT NULL,
  `file_data` LONGBLOB NOT NULL,
  `exported_by_admin_ID` INT NOT NULL,
  `exported_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`export_ID`),
  INDEX `fk_EXPORT_ADMIN_idx` (`exported_by_admin_ID`),
  CONSTRAINT `fk_EXPORT_ADMIN`
    FOREIGN KEY (`exported_by_admin_ID`)
    REFERENCES `ADMIN_ACCOUNTS` (`admin_ID`)
    ON DELETE CASCADE
    ON UPDATE NO ACTION
) ENGINE = InnoDB;
