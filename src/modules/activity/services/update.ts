import { PrismaService } from '../../../prisma/prisma.service';
import { UpdateActivityDto } from '../dto/update-activity.dto';
import { NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { broadcastActivityFCM } from './create';

export async function updateActivity(
  prisma: PrismaService,
  id: number,
  updateActivityDto: UpdateActivityDto,
) {
  const activity = await prisma.activity.findUnique({
    where: { id },
    include: {
      shareActivities: {
        select: {
          selectShareId: true,
        },
      },
    },
  });
  if (!activity) {
    if (updateActivityDto.actFile) {
      const uploadedPath = path.resolve(
        process.env.UPLOAD_BASE_PATH || '',
        'activity',
        updateActivityDto.actFile,
      );
      try {
        await fs.promises.access(uploadedPath, fs.constants.F_OK);
        await fs.promises.unlink(uploadedPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw new NotFoundException('activity not found');
  }

  const hadShare1 = activity.shareActivities.some(
    (sa) => sa.selectShareId === 1,
  );

  const oldFile = activity.actFile || '';
  const isNewFile = Boolean(
    updateActivityDto.actFile && updateActivityDto.actFile !== oldFile,
  );

  if (!isNewFile) {
    updateActivityDto.actFile = oldFile;
  }

  const uniqueShareIds =
    updateActivityDto.selectShareIds !== undefined
      ? [...new Set(updateActivityDto.selectShareIds)]
      : undefined;

  try {
    const updated = await prisma.activity.update({
      where: { id },
      data: {
        title:
          updateActivityDto.title !== undefined
            ? updateActivityDto.title
            : undefined,
        content:
          updateActivityDto.content !== undefined
            ? updateActivityDto.content
            : undefined,
        location:
          updateActivityDto.location !== undefined
            ? updateActivityDto.location || null
            : undefined,
        startDate:
          updateActivityDto.startDate !== undefined
            ? updateActivityDto.startDate
              ? new Date(updateActivityDto.startDate)
              : null
            : undefined,
        endDate:
          updateActivityDto.endDate !== undefined
            ? updateActivityDto.endDate
              ? new Date(updateActivityDto.endDate)
              : null
            : undefined,
        actFile: updateActivityDto.actFile,
        facebookLink:
          updateActivityDto.facebookLink !== undefined
            ? updateActivityDto.facebookLink || null
            : undefined,
        categoryActId:
          updateActivityDto.categoryActId !== undefined
            ? updateActivityDto.categoryActId
            : undefined,
        ...(uniqueShareIds !== undefined
          ? {
              shareActivities: {
                deleteMany: {},
                create: uniqueShareIds.map((selectShareId) => ({
                  selectShareId,
                })),
              },
            }
          : {}),
      },
      include: {
        categoryAct: {
          select: {
            id: true,
            name: true,
            actived: true,
          },
        },
        shareActivities: {
          include: {
            selectShare: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    // Delete old file only after database update succeeds
    if (isNewFile && oldFile) {
      const oldFilePath = path.resolve(
        process.env.UPLOAD_BASE_PATH || '',
        'activity',
        oldFile,
      );
      try {
        await fs.promises.access(oldFilePath, fs.constants.F_OK);
        await fs.promises.unlink(oldFilePath);
      } catch {
        // Old file might not exist on disk, ignore
      }
    }

    const hasShare1 = updated.shareActivities.some(
      (sa) => sa.selectShare.id === 1,
    );

    if (!hadShare1 && hasShare1) {
      setImmediate(() => {
        broadcastActivityFCM(updated.id, updated.title, updated.content).catch(
          (err) => {
            console.error('[Activity FCM] Unhandled background error:', err);
          },
        );
      });
    }

    return updated;
  } catch (error) {
    // If update failed and a new file was uploaded, remove the new file to prevent disk leak
    if (isNewFile && updateActivityDto.actFile) {
      const newFilePath = path.resolve(
        process.env.UPLOAD_BASE_PATH || '',
        'activity',
        updateActivityDto.actFile,
      );
      try {
        await fs.promises.access(newFilePath, fs.constants.F_OK);
        await fs.promises.unlink(newFilePath);
      } catch (fsErr) {
        console.error('Error cleaning up newly uploaded file on error:', fsErr);
      }
    }
    throw error;
  }
}
