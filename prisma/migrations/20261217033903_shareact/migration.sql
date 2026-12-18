-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "categoryActId" INTEGER,
ALTER COLUMN "startDate" DROP NOT NULL,
ALTER COLUMN "endDate" DROP NOT NULL,
ALTER COLUMN "location" DROP NOT NULL;

-- CreateTable
CREATE TABLE "SelectShare" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,

    CONSTRAINT "SelectShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareActivity" (
    "id" SERIAL NOT NULL,
    "selectShareId" INTEGER NOT NULL,
    "activityId" INTEGER NOT NULL,

    CONSTRAINT "ShareActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryAct" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "actived" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "CategoryAct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserCheckin" (
    "id" INTEGER NOT NULL,
    "fullName" VARCHAR(255) NOT NULL,
    "empCode" VARCHAR(255) NOT NULL,
    "position" VARCHAR(255) NOT NULL,
    "department" VARCHAR(255) NOT NULL,

    CONSTRAINT "UserCheckin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareContent" (
    "id" SERIAL NOT NULL,
    "content" TEXT NOT NULL,
    "shareImg" VARCHAR(255) NOT NULL,
    "activityId" INTEGER NOT NULL,
    "userCheckinId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "ShareContent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShareActivity_selectShareId_idx" ON "ShareActivity"("selectShareId");

-- CreateIndex
CREATE INDEX "ShareActivity_activityId_idx" ON "ShareActivity"("activityId");

-- CreateIndex
CREATE INDEX "CategoryAct_actived_idx" ON "CategoryAct"("actived");

-- CreateIndex
CREATE INDEX "CutpowerAssign_userAppId_docview_idx" ON "CutpowerAssign"("userAppId", "docview");

-- CreateIndex
CREATE INDEX "EmergencyAssign_userAppId_docview_idx" ON "EmergencyAssign"("userAppId", "docview");

-- CreateIndex
CREATE INDEX "TurnoffAssign_userAppId_docview_idx" ON "TurnoffAssign"("userAppId", "docview");

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_categoryActId_fkey" FOREIGN KEY ("categoryActId") REFERENCES "CategoryAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareActivity" ADD CONSTRAINT "ShareActivity_selectShareId_fkey" FOREIGN KEY ("selectShareId") REFERENCES "SelectShare"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareActivity" ADD CONSTRAINT "ShareActivity_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareContent" ADD CONSTRAINT "ShareContent_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareContent" ADD CONSTRAINT "ShareContent_userCheckinId_fkey" FOREIGN KEY ("userCheckinId") REFERENCES "UserCheckin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
