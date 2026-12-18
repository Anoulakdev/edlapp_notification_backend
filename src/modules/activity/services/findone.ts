import { PrismaService } from '../../../prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';
import moment from 'moment-timezone';

export async function findOneActivity(prisma: PrismaService, id: number) {
  const activity = await prisma.activity.findUnique({
    where: { id },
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
      shareContents: {
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          userCheckin: {
            select: {
              id: true,
              fullName: true,
              empCode: true,
              position: true,
              department: true,
            },
          },
        },
      },
      _count: {
        select: {
          shareContents: true,
        },
      },
      createdBy: {
        select: {
          id: true,
          employee: {
            select: {
              id: true,
              first_name: true,
              last_name: true,
              gender: true,
              emp_code: true,
            },
          },
        },
      },
    },
  });

  if (!activity) throw new NotFoundException('activity not found');

  return {
    ...activity,
    startDate: activity.startDate
      ? moment(activity.startDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
    endDate: activity.endDate
      ? moment(activity.endDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
    createdAt: moment(activity.createdAt).tz('Asia/Vientiane').format(),
    updatedAt: moment(activity.updatedAt).tz('Asia/Vientiane').format(),
    shareContents: activity.shareContents.map((sc) => ({
      ...sc,
      createdAt: moment(sc.createdAt).tz('Asia/Vientiane').format(),
      updatedAt: moment(sc.updatedAt).tz('Asia/Vientiane').format(),
    })),
  };
}
