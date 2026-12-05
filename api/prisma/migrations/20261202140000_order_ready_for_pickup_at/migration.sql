-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "readyForPickupAt" TIMESTAMP(3);

-- Orders already waiting for pickup were last changed when they became ready.
UPDATE "Order" SET "readyForPickupAt" = "updatedAt" WHERE "status" = 'ReadyForPickup';
