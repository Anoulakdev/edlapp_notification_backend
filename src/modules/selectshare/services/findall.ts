import { PrismaService } from '../../../prisma/prisma.service';

export async function findAllSelectshare(prisma: PrismaService) {
  return prisma.selectShare.findMany({
    orderBy: {
      id: 'asc',
    },
  });
}
