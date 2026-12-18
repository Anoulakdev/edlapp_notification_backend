import { PrismaService } from '../../../prisma/prisma.service';
import { HttpStatus, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

async function deleteFileIfExists(folder: string, fileName: string) {
  const filePath = path.resolve(
    process.env.UPLOAD_BASE_PATH || '',
    folder,
    fileName,
  );
  try {
    await fs.promises.unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`Error deleting ${folder} file (${fileName}):`, err);
    }
  }
}

export async function removeActivity(prisma: PrismaService, id: number) {
  const activityId = Number(id);
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    include: {
      shareContents: {
        select: {
          shareImg: true,
        },
      },
    },
  });
  if (!activity) throw new NotFoundException('activity not found');

  await prisma.$transaction(async (tx) => {
    await tx.shareContent.deleteMany({
      where: { activityId },
    });
    await tx.shareActivity.deleteMany({
      where: { activityId },
    });
    await tx.activity.delete({
      where: { id: activityId },
    });
  });

  const fileDeletes: Promise<void>[] = [];

  if (activity.actFile) {
    fileDeletes.push(deleteFileIfExists('activity', activity.actFile));
  }

  for (const sc of activity.shareContents) {
    if (sc.shareImg) {
      fileDeletes.push(deleteFileIfExists('share', sc.shareImg));
    }
  }

  if (fileDeletes.length > 0) {
    await Promise.all(fileDeletes);
  }

  return {
    statusCode: HttpStatus.OK,
    message: 'activity deleted successfully',
  };
}
