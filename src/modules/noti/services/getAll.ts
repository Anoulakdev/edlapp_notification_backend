import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import moment from 'moment-timezone';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

const parsePositiveInt = (val?: number | string): number | undefined => {
  if (val === undefined || val === null || String(val).trim() === '') {
    return undefined;
  }
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0) {
    return undefined;
  }
  return num;
};

const turnoffInclude = {
  province: true,
  district: true,
  voltage: true,
  turnoffStatus: true,
} satisfies Prisma.TurnoffDocInclude;

const emergencyInclude = {
  province: true,
  district: true,
  voltage: true,
  emergencyStatus: true,
} satisfies Prisma.EmergencyDocInclude;

const cutpowerInclude = {
  province: true,
  district: true,
  voltage: true,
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
  ...item,
  startDate: item.startDate
    ? moment(item.startDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
    : null,
  endDate: item.endDate
    ? moment(item.endDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
    : null,
  createdAt: moment(item.createdAt).tz('Asia/Vientiane').format(),
  updatedAt: moment(item.updatedAt).tz('Asia/Vientiane').format(),
});

const mapEmergencyDoc = (item: EmergencyDocItem) => ({
  ...item,
  emergencyDate: item.emergencyDate
    ? moment(item.emergencyDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
    : null,
  createdAt: moment(item.createdAt).tz('Asia/Vientiane').format(),
  updatedAt: moment(item.updatedAt).tz('Asia/Vientiane').format(),
});

const mapCutpowerDoc = (item: CutpowerDocItem) => ({
  ...item,
  cutpowerDate: item.cutpowerDate
    ? moment(item.cutpowerDate).tz('Asia/Vientiane').format('YYYY-MM-DD')
    : null,
  createdAt: moment(item.createdAt).tz('Asia/Vientiane').format(),
  updatedAt: moment(item.updatedAt).tz('Asia/Vientiane').format(),
});

const buildTurnoffWhere = (
  pId?: number,
  dId?: number,
  vId?: number,
): Prisma.TurnoffDocWhereInput => {
  const where: Prisma.TurnoffDocWhereInput = {};
  if (pId) where.provinceId = pId;
  if (dId) {
    where.OR = [
      { districtId: dId },
      { turnoffAddresses: { some: { districtId: dId } } },
    ];
  }
  if (vId) where.turnoffAddresses = { some: { villageId: vId } };
  return where;
};

const buildEmergencyWhere = (
  pId?: number,
  dId?: number,
  vId?: number,
): Prisma.EmergencyDocWhereInput => {
  const where: Prisma.EmergencyDocWhereInput = {};
  if (pId) where.provinceId = pId;
  if (dId) {
    where.OR = [
      { districtId: dId },
      { emergencyAddresses: { some: { districtId: dId } } },
    ];
  }
  if (vId) where.emergencyAddresses = { some: { villageId: vId } };
  return where;
};

const buildCutpowerWhere = (
  pId?: number,
  dId?: number,
  vId?: number,
): Prisma.CutpowerDocWhereInput => {
  const where: Prisma.CutpowerDocWhereInput = {};
  if (pId) where.provinceId = pId;
  if (dId) {
    where.OR = [
      { districtId: dId },
      { cutpowerAddresses: { some: { village: { district: { id: dId } } } } },
    ];
  }
  if (vId) where.cutpowerAddresses = { some: { villageId: vId } };
  return where;
};

export async function FindDocumentAll(
  prisma: PrismaService,
  provinceId?: number,
  districtId?: number,
  villageId?: number,
  typeNoti?: number,
  page?: number,
  limit?: number,
) {
  const notiType = parsePositiveInt(typeNoti);
  const hasPagination = page !== undefined || limit !== undefined;
  const pageNum = parsePositiveInt(page) ?? DEFAULT_PAGE;
  const limitNum = Math.min(
    MAX_LIMIT,
    parsePositiveInt(limit) ?? DEFAULT_LIMIT,
  );
  const skip = (pageNum - 1) * limitNum;
  const take = limitNum;

  const pId = parsePositiveInt(provinceId);
  const dId = parsePositiveInt(districtId);
  const vId = parsePositiveInt(villageId);

  // typeNoti = 1: TurnoffDoc (1 record per document)
  if (notiType === 1) {
    const where = buildTurnoffWhere(pId, dId, vId);
    const orderBy: Prisma.TurnoffDocOrderByWithRelationInput[] = [
      { startDate: 'desc' },
      { startTime: 'desc' },
      { id: 'desc' },
    ];

    if (hasPagination) {
      const [data, total] = await Promise.all([
        prisma.turnoffDoc.findMany({
          where,
          orderBy,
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
      orderBy,
      include: turnoffInclude,
      take: MAX_LIMIT,
    });

    return {
      data: data.map(mapTurnoffDoc),
    };
  }

  // typeNoti = 2: EmergencyDoc (1 record per document)
  if (notiType === 2) {
    const where = buildEmergencyWhere(pId, dId, vId);
    const orderBy: Prisma.EmergencyDocOrderByWithRelationInput[] = [
      { emergencyDate: 'desc' },
      { startTime: 'desc' },
      { id: 'desc' },
    ];

    if (hasPagination) {
      const [data, total] = await Promise.all([
        prisma.emergencyDoc.findMany({
          where,
          orderBy,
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
      orderBy,
      include: emergencyInclude,
      take: MAX_LIMIT,
    });

    return {
      data: data.map(mapEmergencyDoc),
    };
  }

  // typeNoti = 3: CutpowerDoc (1 record per document)
  if (notiType === 3) {
    const where = buildCutpowerWhere(pId, dId, vId);
    const orderBy: Prisma.CutpowerDocOrderByWithRelationInput[] = [
      { cutpowerDate: 'desc' },
      { id: 'desc' },
    ];

    if (hasPagination) {
      const [data, total] = await Promise.all([
        prisma.cutpowerDoc.findMany({
          where,
          orderBy,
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
      orderBy,
      include: cutpowerInclude,
      take: MAX_LIMIT,
    });

    return {
      data: data.map(mapCutpowerDoc),
    };
  }

  // Fallback: If typeNoti is not specified (return all 3 document lists, 1 record per doc)
  const whereTurnoff = buildTurnoffWhere(pId, dId, vId);
  const whereEmergency = buildEmergencyWhere(pId, dId, vId);
  const whereCutpower = buildCutpowerWhere(pId, dId, vId);
  const fallbackSkip = hasPagination ? skip : 0;
  const fallbackTake = hasPagination ? take : MAX_LIMIT;

  const [turnoffDocs, emergencyDocs, cutpowerDocs] = await Promise.all([
    prisma.turnoffDoc.findMany({
      where: whereTurnoff,
      orderBy: [{ startDate: 'desc' }, { startTime: 'desc' }, { id: 'desc' }],
      include: turnoffInclude,
      skip: fallbackSkip,
      take: fallbackTake,
    }),
    prisma.emergencyDoc.findMany({
      where: whereEmergency,
      orderBy: [
        { emergencyDate: 'desc' },
        { startTime: 'desc' },
        { id: 'desc' },
      ],
      include: emergencyInclude,
      skip: fallbackSkip,
      take: fallbackTake,
    }),
    prisma.cutpowerDoc.findMany({
      where: whereCutpower,
      orderBy: [{ cutpowerDate: 'desc' }, { id: 'desc' }],
      include: cutpowerInclude,
      skip: fallbackSkip,
      take: fallbackTake,
    }),
  ]);

  return {
    turnoffDocs: turnoffDocs.map(mapTurnoffDoc),
    emergencyDocs: emergencyDocs.map(mapEmergencyDoc),
    cutpowerDocs: cutpowerDocs.map(mapCutpowerDoc),
  };
}
