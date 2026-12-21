import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

const turnoffInclude = {
  province: true,
  district: true,
  voltage: true,
  turnoffStatus: true,
  // turnoffAddresses: {
  //   select: {
  //     id: true,
  //     districtId: true,
  //     villageId: true,
  //     userCount: true,
  //     village: {
  //       select: {
  //         id: true,
  //         village_name: true,
  //       },
  //     },
  //   },
  // },
} satisfies Prisma.TurnoffDocInclude;

const emergencyInclude = {
  province: true,
  district: true,
  voltage: true,
  emergencyStatus: true,
  // emergencyAddresses: {
  //   select: {
  //     id: true,
  //     districtId: true,
  //     villageId: true,
  //     userCount: true,
  //     village: {
  //       select: {
  //         id: true,
  //         village_name: true,
  //       },
  //     },
  //   },
  // },
} satisfies Prisma.EmergencyDocInclude;

const cutpowerInclude = {
  province: true,
  district: true,
  voltage: true,
  // cutpowerAddresses: {
  //   select: {
  //     id: true,
  //     villageId: true,
  //     userCount: true,
  //     village: {
  //       select: {
  //         id: true,
  //         village_name: true,
  //       },
  //     },
  //   },
  // },
} satisfies Prisma.CutpowerDocInclude;

type TurnoffDocItem = Prisma.TurnoffDocGetPayload<{
  include: typeof turnoffInclude;
}>;
type EmergencyDocItem = Prisma.EmergencyDocGetPayload<{
  include: typeof emergencyInclude;
}>;
type CutpowerDocItem = Prisma.CutpowerDocGetPayload<{
  include: typeof cutpowerInclude;
}>;

const mapTurnoffDoc = (item: TurnoffDocItem) => ({
  turnoff: {
    ...item,
    startDate: item.startDate
      ? moment(item.startDate).format('YYYY-MM-DD')
      : null,
    endDate: item.endDate ? moment(item.endDate).format('YYYY-MM-DD') : null,
  },
});

const mapEmergencyDoc = (item: EmergencyDocItem) => ({
  emergency: {
    ...item,
    emergencyDate: item.emergencyDate
      ? moment(item.emergencyDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
  },
});

const mapCutpowerDoc = (item: CutpowerDocItem) => ({
  cutpower: {
    ...item,
    cutpowerDate: item.cutpowerDate
      ? moment(item.cutpowerDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
      : null,
  },
});

export async function FindDocumentAll(
  prisma: PrismaService,
  provinceId?: number,
  districtId?: number,
  villageId?: number,
  typeNoti?: number,
  page?: number,
  limit?: number,
) {
  const notiType = typeNoti !== undefined ? Number(typeNoti) : undefined;
  const hasPagination = page !== undefined && limit !== undefined;
  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 10));
  const skip = (pageNum - 1) * limitNum;
  const take = limitNum;

  const pId = provinceId ? Number(provinceId) : undefined;
  const dId = districtId ? Number(districtId) : undefined;
  const vId = villageId ? Number(villageId) : undefined;

  // typeNoti = 1: TurnoffDoc (1 record per document)
  if (notiType === 1) {
    const where: Prisma.TurnoffDocWhereInput = {};
    if (pId) where.provinceId = pId;
    if (dId) where.districtId = dId;
    if (vId) where.turnoffAddresses = { some: { villageId: vId } };

    if (hasPagination) {
      const [data, total] = await Promise.all([
        prisma.turnoffDoc.findMany({
          where,
          orderBy: [{ startDate: 'desc' }, { startTime: 'desc' }],
          include: turnoffInclude,
          skip,
          take,
        }),
        prisma.turnoffDoc.count({ where }),
      ]);

      return {
        data: data.map(mapTurnoffDoc),
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      };
    }

    const data = await prisma.turnoffDoc.findMany({
      where,
      orderBy: [{ startDate: 'desc' }, { startTime: 'desc' }],
      include: turnoffInclude,
    });

    return {
      data: data.map(mapTurnoffDoc),
    };
  }

  // typeNoti = 2: EmergencyDoc (1 record per document)
  if (notiType === 2) {
    const where: Prisma.EmergencyDocWhereInput = {};
    if (pId) where.provinceId = pId;
    if (dId) where.districtId = dId;
    if (vId) where.emergencyAddresses = { some: { villageId: vId } };

    if (hasPagination) {
      const [data, total] = await Promise.all([
        prisma.emergencyDoc.findMany({
          where,
          orderBy: [{ emergencyDate: 'desc' }, { startTime: 'desc' }],
          include: emergencyInclude,
          skip,
          take,
        }),
        prisma.emergencyDoc.count({ where }),
      ]);

      return {
        data: data.map(mapEmergencyDoc),
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      };
    }

    const data = await prisma.emergencyDoc.findMany({
      where,
      orderBy: [{ emergencyDate: 'desc' }, { startTime: 'desc' }],
      include: emergencyInclude,
    });

    return {
      data: data.map(mapEmergencyDoc),
    };
  }

  // typeNoti = 3: CutpowerDoc (1 record per document)
  if (notiType === 3) {
    const where: Prisma.CutpowerDocWhereInput = {};
    if (pId) where.provinceId = pId;
    if (dId) where.districtId = dId;
    if (vId) where.cutpowerAddresses = { some: { villageId: vId } };

    if (hasPagination) {
      const [data, total] = await Promise.all([
        prisma.cutpowerDoc.findMany({
          where,
          orderBy: { cutpowerDate: 'desc' },
          include: cutpowerInclude,
          skip,
          take,
        }),
        prisma.cutpowerDoc.count({ where }),
      ]);

      return {
        data: data.map(mapCutpowerDoc),
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      };
    }

    const data = await prisma.cutpowerDoc.findMany({
      where,
      orderBy: { cutpowerDate: 'desc' },
      include: cutpowerInclude,
    });

    return {
      data: data.map(mapCutpowerDoc),
    };
  }

  // Fallback: If typeNoti is not specified (return all 3 document lists, 1 record per doc)
  const whereTurnoff: Prisma.TurnoffDocWhereInput = {};
  const whereEmergency: Prisma.EmergencyDocWhereInput = {};
  const whereCutpower: Prisma.CutpowerDocWhereInput = {};

  if (pId) {
    whereTurnoff.provinceId = pId;
    whereEmergency.provinceId = pId;
    whereCutpower.provinceId = pId;
  }
  if (dId) {
    whereTurnoff.districtId = dId;
    whereEmergency.districtId = dId;
    whereCutpower.districtId = dId;
  }
  if (vId) {
    whereTurnoff.turnoffAddresses = { some: { villageId: vId } };
    whereEmergency.emergencyAddresses = { some: { villageId: vId } };
    whereCutpower.cutpowerAddresses = { some: { villageId: vId } };
  }

  const [turnoffDocs, emergencyDocs, cutpowerDocs] = await Promise.all([
    prisma.turnoffDoc.findMany({
      where: whereTurnoff,
      orderBy: [{ startDate: 'desc' }, { startTime: 'desc' }],
      include: turnoffInclude,
      ...(hasPagination ? { skip, take } : {}),
    }),
    prisma.emergencyDoc.findMany({
      where: whereEmergency,
      orderBy: [{ emergencyDate: 'desc' }, { startTime: 'desc' }],
      include: emergencyInclude,
      ...(hasPagination ? { skip, take } : {}),
    }),
    prisma.cutpowerDoc.findMany({
      where: whereCutpower,
      orderBy: { cutpowerDate: 'desc' },
      include: cutpowerInclude,
      ...(hasPagination ? { skip, take } : {}),
    }),
  ]);

  return {
    turnoffDocs: turnoffDocs.map(mapTurnoffDoc),
    emergencyDocs: emergencyDocs.map(mapEmergencyDoc),
    cutpowerDocs: cutpowerDocs.map(mapCutpowerDoc),
  };
}
