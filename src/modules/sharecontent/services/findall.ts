import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

export class FindAllSharecontentOptions {
  page?: number;
  limit?: number;
  search?: string;
  activityId?: number;
  userCheckinId: number;
}

export async function findAllSharecontent(
  prisma: PrismaService,
  options: FindAllSharecontentOptions,
) {
  const userId = Number(options.userCheckinId);
  if (!options.userCheckinId || Number.isNaN(userId)) {
    throw new BadRequestException('userCheckinId is required');
  }

  const where: Prisma.ShareContentWhereInput = {
    userCheckinId: userId,
  };
  const andFilters: Prisma.ShareContentWhereInput[] = [];

  if (options.activityId) {
    const actId = Number(options.activityId);
    if (!Number.isNaN(actId)) {
      where.activityId = actId;
    }
  }

  if (options.search) {
    const searchLower = options.search.trim();
    if (searchLower) {
      const searchOr: Prisma.ShareContentWhereInput[] = [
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
            department: { contains: searchLower, mode: 'insensitive' },
          },
        },
        {
          activity: {
            title: { contains: searchLower, mode: 'insensitive' },
          },
        },
      ];
      const searchNum = Number(searchLower);
      if (
        Number.isInteger(searchNum) &&
        searchNum > 0 &&
        searchNum <= 2147483647
      ) {
        searchOr.push({ id: searchNum });
      }
      andFilters.push({ OR: searchOr });
    }
  }

  if (andFilters.length > 0) {
    where.AND = andFilters;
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
