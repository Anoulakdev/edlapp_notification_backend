import { PrismaService } from '../../../prisma/prisma.service';
import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

export async function removeActivity(prisma: PrismaService, id: number) {
  const activity = await prisma.activity.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          shareContents: true,
        },
      },
    },
  });
  if (!activity) throw new NotFoundException('activity not found');

  if (activity._count.shareContents > 0) {
    throw new BadRequestException(
      'Cannot delete activity because it already has share records',
    );
  }

  await prisma.$transaction([
    prisma.shareActivity.deleteMany({
      where: { activityId: id },
    }),
    prisma.activity.delete({
      where: { id },
    }),
  ]);

  if (activity.actFile) {
    const filePath = path.resolve(
      process.env.UPLOAD_BASE_PATH || '',
      'activity',
      activity.actFile,
    );

    try {
      await fs.promises.access(filePath, fs.constants.F_OK);
      await fs.promises.unlink(filePath);
    } catch (err) {
      console.error('Error deleting image:', err);
    }
  }

  return {
    statusCode: HttpStatus.OK,
    message: 'activity deleted successfully',
  };
}
