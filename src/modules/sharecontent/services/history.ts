import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

export class FindSharecontentHistoryOptions {
  activityId?: number;
  page?: number;
  limit?: number;
  search?: string;
}

export async function findSharecontentHistory(
  prisma: PrismaService,
  options: FindSharecontentHistoryOptions = {},
) {
  const activityId = Number(options.activityId);
  if (!options.activityId || Number.isNaN(activityId)) {
    throw new BadRequestException('activityId is required');
  }

  const where: Prisma.ShareContentWhereInput = {
    activityId,
  };

  if (options.search) {
    const searchLower = options.search.trim();
    if (searchLower) {
      where.OR = [
        { content: { contains: searchLower, mode: 'insensitive' } },
        {
          userCheckin: {
            fullName: { contains: searchLower, mode: 'insensitive' },
          },
        },
        {
          userCheckin: {
            empCode: { contains: searchLower, mode: 'insensitive' },
          },
        },
        {
          userCheckin: {
            position: { contains: searchLower, mode: 'insensitive' },
          },
        },
        {
          userCheckin: {
            department: { contains: searchLower, mode: 'insensitive' },
          },
        },
      ];
    }
  }

  const rawPage = options.page !== undefined ? Number(options.page) : undefined;
  const rawLimit =
    options.limit !== undefined ? Number(options.limit) : undefined;
  const hasPagination =
    rawPage !== undefined &&
    rawLimit !== undefined &&
    Number.isFinite(rawPage) &&
    Number.isFinite(rawLimit);
  const page = hasPagination ? Math.max(1, Math.trunc(rawPage)) : undefined;
  const limit = hasPagination
    ? Math.min(100, Math.max(1, Math.trunc(rawLimit)))
    : undefined;

  const include = {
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
  };

  const mapItem = <
    T extends {
      createdAt: Date;
      updatedAt: Date;
      activity: {
        startDate: Date | null;
        endDate: Date | null;
      };
    },
  >(
    item: T,
  ) => ({
    ...item,
    activity: {
      ...item.activity,
      startDate: item.activity.startDate
        ? moment(item.activity.startDate)
            .tz('Asia/Vientiane')
            .format('YYYY-MM-DD')
        : null,
      endDate: item.activity.endDate
        ? moment(item.activity.endDate)
            .tz('Asia/Vientiane')
            .format('YYYY-MM-DD')
        : null,
    },
    createdAt: moment(item.createdAt).tz('Asia/Vientiane').format(),
    updatedAt: moment(item.updatedAt).tz('Asia/Vientiane').format(),
  });

  if (page !== undefined && limit !== undefined) {
    const skip = (page - 1) * limit;
    const take = limit;

    const [data, total] = await Promise.all([
      prisma.shareContent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include,
        skip,
        take,
      }),
      prisma.shareContent.count({ where }),
    ]);

    return {
      data: data.map(mapItem),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  const items = await prisma.shareContent.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include,
  });

  return items.map(mapItem);
}
