import { PrismaService } from '../../../prisma/prisma.service';

export async function selectCategoryact(prisma: PrismaService) {
  return prisma.categoryAct.findMany({
    where: {
      actived: true,
    },
    orderBy: {
      id: 'asc',
    },
    select: {
      id: true,
      name: true,
    },
  });
}
