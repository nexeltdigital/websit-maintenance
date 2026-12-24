CREATE TABLE `WhatsAppDelivery` (
  `id` VARCHAR(191) NOT NULL,
  `eventKey` VARCHAR(191) NOT NULL,
  `recipient` VARCHAR(16) NOT NULL,
  `kind` VARCHAR(16) NOT NULL,
  `parameters` JSON NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `nextAttempt` DATETIME(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
  `messageId` VARCHAR(191) NULL,
  `errorCode` VARCHAR(48) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `WhatsAppDelivery_messageId_key` (`messageId`),
  UNIQUE INDEX `WhatsAppDelivery_eventKey_recipient_key` (`eventKey`, `recipient`),
  INDEX `WhatsAppDelivery_status_nextAttempt_idx` (`status`, `nextAttempt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
