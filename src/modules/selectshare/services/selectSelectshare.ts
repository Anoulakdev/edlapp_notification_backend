import { PrismaService } from '../../../prisma/prisma.service';

export async function selectSelectshare(prisma: PrismaService) {
  return prisma.selectShare.findMany({
    orderBy: {
      id: 'asc',
    },
  });
}
