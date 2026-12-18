import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import moment from 'moment-timezone';

export async function findOneSharecontent(prisma: PrismaService, id: number) {
  const shareContent = await prisma.shareContent.findUnique({
    where: { id },
    include: {
      userCheckin: true,
      activity: {
        select: {
          id: true,
          title: true,
          startDate: true,
          endDate: true,
          location: true,
          actFile: true,
          categoryActId: true,
          categoryAct: {
            select: {
              id: true,
              name: true,
              actived: true,
            },
          },
        },
      },
    },
  });

  if (!shareContent) {
    throw new NotFoundException('sharecontent not found');
  }

  return {
    ...shareContent,
    activity: {
      ...shareContent.activity,
      startDate: shareContent.activity.startDate
        ? moment(shareContent.activity.startDate)
            .tz('Asia/Vientiane')
            .format('YYYY-MM-DD')
        : null,
      endDate: shareContent.activity.endDate
        ? moment(shareContent.activity.endDate)
            .tz('Asia/Vientiane')
            .format('YYYY-MM-DD')
        : null,
    },
    createdAt: moment(shareContent.createdAt).tz('Asia/Vientiane').format(),
    updatedAt: moment(shareContent.updatedAt).tz('Asia/Vientiane').format(),
  };
}
