import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

export async function selectActivity(
  prisma: PrismaService,
  selectShareId?: number,
) {
  const where: Prisma.ActivityWhereInput = {};

  if (selectShareId !== undefined && String(selectShareId).trim() !== '') {
    const shareId = Number(selectShareId);
    if (Number.isInteger(shareId) && shareId > 0) {
      where.shareActivities = {
        some: {
          selectShareId: shareId,
        },
      };
    }
  }

  const activities = await prisma.activity.findMany({
    where,
    orderBy: [
      { startDate: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'desc' },
    ],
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
        },
      },
    },
  });

  return activities.map((activity) => ({
    ...activity,
    startDate: activity.startDate
      ? moment(activity.startDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
    endDate: activity.endDate
      ? moment(activity.endDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
  }));
}
