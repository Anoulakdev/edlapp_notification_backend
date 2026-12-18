import { PrismaService } from '../../../prisma/prisma.service';

export async function findAllCategoryact(prisma: PrismaService) {
  return prisma.categoryAct.findMany({
    orderBy: {
      id: 'asc',
    },
  });
}
