-- CreateIndex
CREATE INDEX "Activity_categoryActId_idx" ON "Activity"("categoryActId");

-- CreateIndex
CREATE INDEX "Activity_createdAt_idx" ON "Activity"("createdAt");

-- CreateIndex
CREATE INDEX "ShareContent_activityId_userCheckinId_idx" ON "ShareContent"("activityId", "userCheckinId");

-- CreateIndex
CREATE INDEX "ShareContent_activityId_createdAt_idx" ON "ShareContent"("activityId", "createdAt");

-- CreateIndex
CREATE INDEX "ShareContent_userCheckinId_idx" ON "ShareContent"("userCheckinId");
