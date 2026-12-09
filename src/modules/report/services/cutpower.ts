import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../interfaces/auth-user.interface';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

export class CutpowerDocOptions {
  page?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
  provinceId?: number;
  districtId?: number;
  voltageId?: number;
}

export async function cutpowerReport(
  prisma: PrismaService,
  user: AuthUser,
  options: CutpowerDocOptions = {},
) {
  const where: Prisma.CutpowerDocWhereInput = {};
  const andFilters: Prisma.CutpowerDocWhereInput[] = [];

  if (options.startDate || options.endDate) {
    const dateFilter: Prisma.DateTimeFilter = {};
    if (options.startDate) {
      dateFilter.gte = moment
        .tz(options.startDate, 'Asia/Vientiane')
        .startOf('day')
        .toDate();
    }
    if (options.endDate) {
      dateFilter.lte = moment
        .tz(options.endDate, 'Asia/Vientiane')
        .endOf('day')
        .toDate();
    }
    where.cutpowerDate = dateFilter;
  }

  if (user.roleId === 5) {
    const provinceFilter: Prisma.CutpowerDocWhereInput = {
      provinceId: user.provinceId ? Number(user.provinceId) : undefined,
    };
    if (user.provinceId === 1 && user.employee?.divisionId === 185) {
      if (options.districtId) {
        const targetDistrictId = Number(options.districtId);
        if ([1, 2, 3, 4].includes(targetDistrictId)) {
          provinceFilter.districtId = targetDistrictId;
        } else {
          provinceFilter.districtId = { in: [] };
        }
      } else {
        provinceFilter.districtId = { in: [1, 2, 3, 4] };
      }
    } else if (user.provinceId === 1 && user.employee?.divisionId === 188) {
      if (options.districtId) {
        const targetDistrictId = Number(options.districtId);
        if ([5, 6, 7, 8, 9].includes(targetDistrictId)) {
          provinceFilter.districtId = targetDistrictId;
        } else {
          provinceFilter.districtId = { in: [] };
        }
      } else {
        provinceFilter.districtId = { in: [5, 6, 7, 8, 9] };
      }
    } else {
      if (options.districtId) {
        provinceFilter.districtId = Number(options.districtId);
      }
    }
    andFilters.push({
      OR: [{ createdById: user.id }, provinceFilter],
    });
  } else if (user.roleId === 6) {
    andFilters.push({
      OR: [
        { createdById: user.id },
        {
          provinceId: user.provinceId ? Number(user.provinceId) : undefined,
          districtId: options.districtId
            ? Number(options.districtId)
            : user.districtId
              ? Number(user.districtId)
              : undefined,
        },
      ],
    });
  } else {
    if (options.provinceId) {
      where.provinceId = Number(options.provinceId);
    }
    if (options.districtId) {
      where.districtId = Number(options.districtId);
    }
  }

  if (options.voltageId) {
    where.voltageId = Number(options.voltageId);
  }

  if (andFilters.length > 0) {
    where.AND = andFilters;
  }

  const page = options.page ? Number(options.page) : undefined;
  const limit = options.limit ? Number(options.limit) : undefined;

  const include = {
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
    province: true,
    district: true,
    voltage: true,
    cutpowerAddresses: {
      select: {
        id: true,
        villageId: true,
        userCount: true,
        village: {
          select: {
            id: true,
            village_name: true,
          },
        },
      },
    },
  };

  if (page !== undefined && limit !== undefined) {
    const skip = (page - 1) * limit;
    const take = limit;

    const [data, total, addressAgg] = await Promise.all([
      prisma.cutpowerDoc.findMany({
        where,
        orderBy: {
          id: 'asc',
        },
        include,
        skip,
        take,
      }),
      prisma.cutpowerDoc.count({ where }),
      prisma.cutpowerAddress.aggregate({
        where: { cutpower: where },
        _count: { _all: true },
        _sum: { userCount: true },
      }),
    ]);

    const totalPages = Math.ceil(total / limit);
    const summary = {
      totalDocs: total,
      totalVillages: addressAgg._count._all,
      totalUsers: addressAgg._sum.userCount ?? 0,
    };

    const mappedData = data.map((cutpower) => {
      return {
        ...cutpower,
        cutpowerDate: moment(cutpower.cutpowerDate)
          .tz('Asia/Vientiane')
          .format('YYYY-MM-DD'),
        createdAt: moment(cutpower.createdAt).tz('Asia/Vientiane').format(),
        updatedAt: moment(cutpower.updatedAt).tz('Asia/Vientiane').format(),
      };
    });

    return {
      data: mappedData,
      total,
      page,
      limit,
      totalPages,
      summary,
    };
  }

  const cutpowerDocs = await prisma.cutpowerDoc.findMany({
    where,
    orderBy: {
      id: 'asc',
    },
    include,
  });

  return cutpowerDocs.map((cutpowerDoc) => {
    return {
      ...cutpowerDoc,
      cutpowerDate: moment(cutpowerDoc.cutpowerDate)
        .tz('Asia/Vientiane')
        .format('YYYY-MM-DD'),
      createdAt: moment(cutpowerDoc.createdAt).tz('Asia/Vientiane').format(),
      updatedAt: moment(cutpowerDoc.updatedAt).tz('Asia/Vientiane').format(),
    };
  });
}
