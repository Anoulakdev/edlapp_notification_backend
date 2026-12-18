import { PrismaService } from '../../../prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';

export async function findOneSelectshare(prisma: PrismaService, id: number) {
  const selectShare = await prisma.selectShare.findUnique({ where: { id } });
  if (!selectShare) throw new NotFoundException('selectshare not found');
  return selectShare;
}
