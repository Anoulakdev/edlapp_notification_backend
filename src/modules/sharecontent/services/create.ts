import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CreateSharecontentDto } from '../dto/create-sharecontent.dto';
import * as fs from 'fs';
import * as path from 'path';
import moment from 'moment-timezone';

async function deleteUploadedFile(filename?: string) {
  if (!filename) return;

  const filePath = path.resolve(
    process.env.UPLOAD_BASE_PATH || '',
    'share',
    filename,
  );

  try {
    await fs.promises.access(filePath, fs.constants.F_OK);
    await fs.promises.unlink(filePath);
  } catch (err) {
    console.error(`Error deleting uploaded file at ${filePath}:`, err);
  }
}

export async function createSharecontent(
  prisma: PrismaService,
  createSharecontentDto: CreateSharecontentDto,
  shareImgFilename?: string,
) {
  const {
    content,
    activityId,
    userCheckinId,
    fullName,
    empCode,
    position,
    department,
  } = createSharecontentDto;

  try {
    const activity = await prisma.activity.findUnique({
      where: { id: activityId },
      select: { id: true },
    });

    if (!activity) {
      throw new NotFoundException('activity not found');
    }

    const result = await prisma.$transaction(async (tx) => {
      await tx.userCheckin.upsert({
        where: { id: userCheckinId },
        update: {
          fullName,
          empCode,
          position,
          department,
        },
        create: {
          id: userCheckinId,
          fullName,
          empCode,
          position,
          department,
        },
      });

      return tx.shareContent.create({
        data: {
          content: content ?? null,
          shareImg: shareImgFilename ?? null,
          activityId,
          userCheckinId,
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

    return {
      ...result,
      createdAt: moment(result.createdAt).tz('Asia/Vientiane').format(),
      updatedAt: moment(result.updatedAt).tz('Asia/Vientiane').format(),
    };
  } catch (error) {
    await deleteUploadedFile(shareImgFilename);
    throw error;
  }
}
