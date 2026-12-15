ALTER TABLE "PaymentOrder" ADD COLUMN "readingPackageSize" INTEGER;
ALTER TABLE "PaymentOrder" ADD CONSTRAINT "PaymentOrder_readingPackageSize_check" CHECK ("readingPackageSize" IN (3, 6));

CREATE INDEX "PaymentOrder_userId_status_paidAt_idx" ON "PaymentOrder"("userId", "status", "paidAt");

CREATE TABLE "ReadingPackageUse" (
    "userId" TEXT NOT NULL,
    "chartId" TEXT NOT NULL,
    "paymentOrderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReadingPackageUse_pkey" PRIMARY KEY ("userId", "chartId")
);

CREATE INDEX "ReadingPackageUse_paymentOrderId_idx" ON "ReadingPackageUse"("paymentOrderId");

ALTER TABLE "ReadingPackageUse" ADD CONSTRAINT "ReadingPackageUse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReadingPackageUse" ADD CONSTRAINT "ReadingPackageUse_paymentOrderId_fkey" FOREIGN KEY ("paymentOrderId") REFERENCES "PaymentOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
