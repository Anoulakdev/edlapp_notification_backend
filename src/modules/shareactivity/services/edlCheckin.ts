import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

export class FindEdlCheckinActivityOptions {
  page?: number;
  limit?: number;
  search?: string;
  startDate?: string;
  endDate?: string;
  categoryActId?: number;
  userId?: number;
}

export async function findEdlCheckinActivities(
  prisma: PrismaService,
  options: FindEdlCheckinActivityOptions = {},
) {
  const where: Prisma.ActivityWhereInput = {
    shareActivities: {
      some: {
        selectShareId: 2,
      },
    },
  };
  const andFilters: Prisma.ActivityWhereInput[] = [];

  if (options.startDate) {
    where.startDate = {
      gte: moment
        .tz(options.startDate, 'Asia/Vientiane')
        .startOf('day')
        .toDate(),
    };
  }

  if (options.endDate) {
    where.endDate = {
      lte: moment.tz(options.endDate, 'Asia/Vientiane').endOf('day').toDate(),
    };
  }

  if (options.categoryActId) {
    const categoryId = Number(options.categoryActId);
    if (!Number.isNaN(categoryId)) {
      where.categoryActId = categoryId;
    }
  }

  if (options.userId !== undefined && String(options.userId).trim() !== '') {
    const userCheckinId = Number(options.userId);
    if (!Number.isNaN(userCheckinId)) {
      where.shareContents = {
        none: {
          userCheckinId,
        },
      };
    }
  }

  if (options.search) {
    const searchLower = options.search.trim();
    if (searchLower) {
      const searchOr: Prisma.ActivityWhereInput[] = [
        { title: { contains: searchLower, mode: 'insensitive' } },
        { content: { contains: searchLower, mode: 'insensitive' } },
        { location: { contains: searchLower, mode: 'insensitive' } },
        {
          categoryAct: {
            name: { contains: searchLower, mode: 'insensitive' },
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
    categoryAct: {
      select: {
        id: true,
        name: true,
        actived: true,
      },
    },
    shareActivities: {
      where: {
        selectShareId: 2,
      },
      include: {
        selectShare: {
          select: {
            id: true,
            name: true,
          },
        },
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
  };

  const orderBy: Prisma.ActivityOrderByWithRelationInput[] = [
    { startDate: { sort: 'desc', nulls: 'last' } },
    { createdAt: 'desc' },
  ];

  const mapActivityItem = <
    T extends {
      startDate: Date | null;
      endDate: Date | null;
      createdAt: Date;
      updatedAt: Date;
    },
  >(
    activity: T,
  ) => ({
    ...activity,
    startDate: activity.startDate
      ? moment(activity.startDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
    endDate: activity.endDate
      ? moment(activity.endDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
    createdAt: moment(activity.createdAt).tz('Asia/Vientiane').format(),
    updatedAt: moment(activity.updatedAt).tz('Asia/Vientiane').format(),
  });

  if (page !== undefined && limit !== undefined) {
    const skip = (page - 1) * limit;
    const take = limit;

    const [data, total] = await Promise.all([
      prisma.activity.findMany({
        where,
        orderBy,
        include,
        skip,
        take,
      }),
      prisma.activity.count({ where }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
      data: data.map(mapActivityItem),
      total,
      page,
      limit,
      totalPages,
    };
  }

  const activities = await prisma.activity.findMany({
    where,
    orderBy,
    include,
  });

  return activities.map(mapActivityItem);
}
