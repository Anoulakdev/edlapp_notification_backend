import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { UpdateSharecontentDto } from '../dto/update-sharecontent.dto';
import * as fs from 'fs';
import * as path from 'path';
import moment from 'moment-timezone';

async function deleteFileIfExists(filename?: string) {
  if (!filename) return;
  const filePath = path.resolve(
    process.env.UPLOAD_BASE_PATH || '',
    'share',
    filename,
  );
  try {
    await fs.promises.access(filePath, fs.constants.F_OK);
    await fs.promises.unlink(filePath);
  } catch {
    // File may not exist on disk, ignore
  }
}

export async function updateSharecontent(
  prisma: PrismaService,
  id: number,
  updateSharecontentDto: UpdateSharecontentDto,
) {
  const existing = await prisma.shareContent.findUnique({
    where: { id },
    include: { userCheckin: true },
  });

  if (!existing) {
    await deleteFileIfExists(updateSharecontentDto.shareImg);
    throw new NotFoundException('sharecontent not found');
  }

  const oldFile = existing.shareImg || '';
  const isNewFile = Boolean(
    updateSharecontentDto.shareImg &&
    updateSharecontentDto.shareImg !== oldFile,
  );
  const nextFile = isNewFile ? updateSharecontentDto.shareImg! : oldFile;

  try {
    if (updateSharecontentDto.activityId !== undefined) {
      const activity = await prisma.activity.findUnique({
        where: { id: updateSharecontentDto.activityId },
        select: { id: true },
      });
      if (!activity) {
        throw new NotFoundException('activity not found');
      }
    }

    const targetUserCheckinId =
      updateSharecontentDto.userCheckinId ?? existing.userCheckinId;

    const hasUserCheckinChanges =
      updateSharecontentDto.userCheckinId !== undefined ||
      updateSharecontentDto.fullName !== undefined ||
      updateSharecontentDto.empCode !== undefined ||
      updateSharecontentDto.position !== undefined ||
      updateSharecontentDto.department !== undefined;

    const updated = await prisma.$transaction(async (tx) => {
      if (hasUserCheckinChanges) {
        const currentUser = await tx.userCheckin.findUnique({
          where: { id: targetUserCheckinId },
        });

        await tx.userCheckin.upsert({
          where: { id: targetUserCheckinId },
          update: {
            fullName:
              updateSharecontentDto.fullName ?? currentUser?.fullName ?? '',
            empCode:
              updateSharecontentDto.empCode ?? currentUser?.empCode ?? '',
            position:
              updateSharecontentDto.position ?? currentUser?.position ?? '',
            department:
              updateSharecontentDto.department ?? currentUser?.department ?? '',
          },
          create: {
            id: targetUserCheckinId,
            fullName: updateSharecontentDto.fullName ?? '',
            empCode: updateSharecontentDto.empCode ?? '',
            position: updateSharecontentDto.position ?? '',
            department: updateSharecontentDto.department ?? '',
          },
        });
      }

      return tx.shareContent.update({
        where: { id },
        data: {
          content:
            updateSharecontentDto.content !== undefined
              ? updateSharecontentDto.content
              : undefined,
          shareImg: nextFile,
          activityId:
            updateSharecontentDto.activityId !== undefined
              ? updateSharecontentDto.activityId
              : undefined,
          userCheckinId:
            updateSharecontentDto.userCheckinId !== undefined
              ? updateSharecontentDto.userCheckinId
              : undefined,
        },
        include: {
          userCheckin: true,
          activity: {
            select: {
              id: true,
              title: true,
            },
          },
        },
      });
    });

    if (isNewFile && oldFile) {
      await deleteFileIfExists(oldFile);
    }

    return {
      ...updated,
      createdAt: moment(updated.createdAt).tz('Asia/Vientiane').format(),
      updatedAt: moment(updated.updatedAt).tz('Asia/Vientiane').format(),
    };
  } catch (error) {
    if (isNewFile && updateSharecontentDto.shareImg) {
      await deleteFileIfExists(updateSharecontentDto.shareImg);
    }
    throw error;
  }
}
